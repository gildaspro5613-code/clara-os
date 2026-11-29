/** No database or provider access: installed SDK + explicitly modelled SQL CAS.
 * This proves adapter refusals, not PostgreSQL trigger/durability execution.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import OpenAI from 'openai';
import type {RegistryQuery} from '@/lib/canonical/registry';
import {budgetDigest,openAIReceptionOptions,withOpenAIReceptionScope,type ReceptionScope} from '@/lib/recette/openai-reception-budget';
import {initializePostgresReceptionBudget,loadPostgresReceptionBudget,nativeOSReceptionScope,RECEPTION_CEILINGS,type CommonReceptionPolicy} from '@/lib/recette/openai-reception-budget-postgres';
import {DELIVERY_DEMONSTRATION,DEMONSTRATION_MAXIMUM_MICRO_USD,DEMONSTRATION_SQL_GUARD_SHA256} from '@/lib/recette/openai-delivery-demonstration';

// The SDK preserves transport refusals as APIConnectionError.cause.
function refused(attempt:Promise<unknown>,pattern?:RegExp){
 return assert.rejects(attempt,(error:unknown)=>{
  const cause=(error as {cause?:unknown}).cause??error;
  if(pattern)assert.match(String(cause),pattern);
  return true;
 });
}

function policy():CommonReceptionPolicy{return {
 runId:'offline-common-budget',scopeDigest:budgetDigest('synthetic-live-scope'),
 messageDigests:Array.from({length:6},(_,i)=>budgetDigest('live-'+i)),authorized:true,
 authorizationRef:'OFFLINE-FIXTURE-NOT-A-SPEND-APPROVAL',tariffVerified:true,
 tariffEvidenceDigest:budgetDigest('OFFLINE-PRICE-FIXTURE'),expiresAt:new Date(Date.now()+3600000).toISOString(),
 model:'gpt-5.5',inputMicroUsd:5,outputMicroUsd:30,countMicroUsd:0,markupBps:11000,maxInputTokens:12000,ceilingMicroUsd:3000000,
 os:{scopeDigest:budgetDigest('synthetic-os-scope'),messageDigests:Array.from({length:3},(_,i)=>budgetDigest('os-'+i))},
};}

/** A deterministic storage double, deliberately not a substitute for SQL reception. */
function database(schemaDigest=DEMONSTRATION_SQL_GUARD_SHA256){
 let row:Record<string,any>|undefined;
 const events:string[]=[];
 let fault:{operation:string;afterCommit:boolean}|undefined;
 const query:RegistryQuery=async(strings,...v)=>{
  const statement=strings.join('?'),op=statement.match(/reception-budget:([\w-]+)/)?.[1];
  assert.ok(op,'Only the budget adapter may use this test database');events.push(op);
  if(fault?.operation===op&&!fault.afterCommit)throw Error('OFFLINE_SQL_REFUSAL');
  let result:Record<string,unknown>[]=[];
  if(op==='demonstration-schema')result=[{digest:schemaDigest}];
  else if(op==='init'){
   if(row)throw Error('OFFLINE_UNIQUE_AUTHORIZATION');
   row={run_id:v[0],authorization_ref:v[1],policy_text:v[2],policy_digest:v[3],ledger_text:v[4],ledger_checksum:v[5],
    reserved_micro_usd:0,live_reserved_micro_usd:0,os_reserved_micro_usd:0,version:0,lock_owner:null};
  }else if(op==='read')result=row&&v[0]===row.run_id?[structuredClone(row)]:[];
  else if(op==='claim'){
   assert.match(statement,/version=\?::bigint AND lock_owner IS NULL/);
   if(row&&v[1]===row.run_id&&v[2]===row.policy_digest&&String(v[3])===String(row.version)&&row.lock_owner===null){
    row.lock_owner=v[0];row.version++;result=[{version:String(row.version)}];
   }
  }else if(op==='save'){
   assert.match(statement,/lock_owner=\?::uuid AND version=\?::bigint/);
   if(row&&v[5]===row.run_id&&v[6]===row.policy_digest&&v[7]===row.lock_owner&&String(v[8])===String(row.version)){
    Object.assign(row,{ledger_text:v[0],ledger_checksum:v[1],reserved_micro_usd:v[2],live_reserved_micro_usd:v[3],os_reserved_micro_usd:v[4]});
    row.version++;result=[{version:String(row.version)}];
   }
  }else if(op==='release'){
   assert.match(statement,/lock_owner=\?::uuid AND version=\?::bigint/);
   if(row&&v[0]===row.run_id&&v[1]===row.policy_digest&&v[2]===row.lock_owner&&String(v[3])===String(row.version)){
    row.lock_owner=null;row.version++;result=[{version:String(row.version)}];
   }
  }else throw Error('Unexpected SQL operation');
  if(fault?.operation===op&&fault.afterCommit)throw Error('OFFLINE_SQL_ACK_LOST');
  return result;
 };
 return {query,events,row:()=>row!,ledger:()=>JSON.parse(row!.ledger_text),
  fail:(operation:string,afterCommit=false)=>{fault={operation,afterCommit};},clear:()=>{fault=undefined;}};
}

async function setup(t:test.TestContext,changes:Partial<CommonReceptionPolicy>={}){
 const p={...policy(),...changes},db=database();
 await initializePostgresReceptionBudget(p,db.query);
 const before={policy:process.env.CLARA_OPENAI_RECEPTION_POLICY,run:process.env.CLARA_OPENAI_RECEPTION_RUN_ID};
 process.env.CLARA_OPENAI_RECEPTION_POLICY='postgres';process.env.CLARA_OPENAI_RECEPTION_RUN_ID=p.runId;
 t.after(()=>{for(const [name,value] of [['CLARA_OPENAI_RECEPTION_POLICY',before.policy],['CLARA_OPENAI_RECEPTION_RUN_ID',before.run]]){
  if(value===undefined)delete process.env[name!];else process.env[name!]=value;
 }});
 const calls:{url:string;body:Record<string,unknown>}[]=[];
 let incomplete=false,status=200,count=42,networkFailure=false;
 t.mock.method(globalThis,'fetch',async(input:unknown,init:RequestInit)=>{
  assert.ok(db.row().reserved_micro_usd>0);assert.ok(db.row().lock_owner,'Durable ownership precedes network');
  const url=String(input);calls.push({url,body:JSON.parse(String(init.body))});
  if(networkFailure)throw Error('OFFLINE_CONNECTION_LOST');
  if(url.endsWith('/input_tokens'))return Response.json({object:'response.input_tokens',input_tokens:count});
  return Response.json({id:'resp_offline',object:'response',model:'gpt-5.5',service_tier:'default',status:incomplete?'incomplete':'completed',
   output:[],usage:{input_tokens:42,output_tokens:4,total_tokens:46}},{status});
 });
 const scope=(channel:'os'|'live',turn=0):ReceptionScope=>({channel,jobId:channel+'-job-'+turn,
  scopeDigest:channel==='os'?p.os.scopeDigest:p.scopeDigest,messageDigest:(channel==='os'?p.os.messageDigests:p.messageDigests)[turn]});
 const invoke=(channel:'os'|'live',turn=0,profile?:'conversation'|'live_production',retries=0,override:Partial<ReceptionScope>={})=>
  withOpenAIReceptionScope({...scope(channel,turn),...override},()=>new OpenAI({apiKey:'offline-not-a-real-key',
   ...openAIReceptionOptions(profile,db.query),maxRetries:retries}).responses.create({model:'gpt-5.5',input:'PRIVATE_SYNTHETIC_TEXT',
    instructions:'Complete original instructions',service_tier:'default',max_output_tokens:profile==='live_production'?5200:profile==='conversation'?3200:1200}));
 const invokeTool=(tools:unknown,channel:'os'|'live'='os',turn=0,maxTokens=350)=>
  withOpenAIReceptionScope(scope(channel,turn),()=>new OpenAI({apiKey:'offline-not-a-real-key',
   ...openAIReceptionOptions(undefined,db.query),maxRetries:0}).responses.create({model:'gpt-5.5',input:'SYNTHETIC_READ_REQUEST',
    instructions:'READ only, native authority required',service_tier:'default',max_output_tokens:maxTokens,tools:tools as never}));
 return {p,db,calls,invoke,invokeTool,scope,setIncomplete:()=>{incomplete=true;},setStatus:(v:number)=>{status=v;},
  setCount:(v:number)=>{count=v;},setNetworkFailure:()=>{networkFailure=true;}};
}

test('common durable gate: six Live and three OS pairs respect both envelopes and the absolute total',async t=>{
 const x=await setup(t);
 for(const [channel,turns,profile] of [['live',6,'live_production'],['os',3,'conversation']] as const)for(let i=0;i<turns;i++){
  await x.invoke(channel,i);await x.invoke(channel,i,profile);
 }
 assert.equal(x.db.row().live_reserved_micro_usd,2059200);assert.equal(x.db.row().os_reserved_micro_usd,831600);
 assert.equal(x.db.row().reserved_micro_usd,2890800);assert.equal(x.db.ledger().entries.length,18);assert.equal(x.calls.length,36);
 assert.ok(x.db.row().reserved_micro_usd<RECEPTION_CEILINGS.total);assert.equal(x.db.row().lock_owner,null);
 const persisted=JSON.stringify(x.db.row());assert.doesNotMatch(persisted,/PRIVATE_SYNTHETIC_TEXT|offline-not-a-real-key/);
 await refused(x.invoke('live',0),/EXTRA_GENERATION/);await refused(x.invoke('os',0),/EXTRA_GENERATION/);assert.equal(x.calls.length,36);
});
test('installed SDK counts exactly the input sent and the acknowledged reservation precedes both emissions',async t=>{
 const x=await setup(t);await x.invoke('live',0,'live_production');
 assert.equal(x.calls[0].url,'https://api.openai.com/v1/responses/input_tokens');
 assert.deepEqual(x.calls[0].body,{model:'gpt-5.5',input:x.calls[1].body.input,instructions:x.calls[1].body.instructions});
 assert.deepEqual(x.db.events.slice(0,4),['init','read','claim','save']);
 assert.equal(x.db.ledger().entries[0].state,'completed');
});
test('concurrent instances cannot reserve or emit twice; fresh instance rejects the completed replay',async t=>{
 const x=await setup(t),results=await Promise.allSettled([x.invoke('live'),x.invoke('live')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(x.calls.length,2);assert.equal(x.db.ledger().entries.length,1);
 await refused(x.invoke('live'),/EXTRA_GENERATION/);assert.equal(x.calls.length,2);
});
test('lost SQL reservation acknowledgement preserves ownership and prevents any count or provider request',async t=>{
 const x=await setup(t);x.db.fail('save',true);
 await refused(x.invoke('live'),/PERSISTENCE_UNCERTAIN/);assert.equal(x.calls.length,0);
 assert.ok(x.db.row().lock_owner);assert.equal(x.db.row().reserved_micro_usd,105600);assert.equal(x.db.events.includes('release'),false);
 x.db.clear();await refused(x.invoke('os'),/BUSY_OR_INTERRUPTED/);assert.equal(x.calls.length,0);
});
test('lost claim acknowledgement never clears or steals an uncertain owner',async t=>{
 const x=await setup(t);x.db.fail('claim',true);await refused(x.invoke('live'),/SQL_ACK_LOST/);
 assert.ok(x.db.row().lock_owner);assert.equal(x.calls.length,0);x.db.clear();
 await refused(x.invoke('live'),/BUSY_OR_INTERRUPTED/);assert.equal(x.db.events.includes('release'),false);
});
test('a failed persistence before reservation refuses the network and never falls back to a local file',async t=>{
 const x=await setup(t);x.db.fail('save');await refused(x.invoke('live'),/PERSISTENCE_UNCERTAIN/);
 assert.equal(x.calls.length,0);assert.equal(x.db.row().reserved_micro_usd,0);assert.ok(x.db.row().lock_owner);
});
test('a missing policy row cannot initialize or reset itself',async()=>{
 const db=database();await assert.rejects(loadPostgresReceptionBudget('missing',db.query),/NOT_INITIALIZED/);
 assert.deepEqual(db.events,['read']);
});
test('initialization is explicit, unique and never overwrites a prior authorization',async t=>{
 const x=await setup(t);await x.invoke('live');const original=structuredClone(x.db.row());
 await assert.rejects(initializePostgresReceptionBudget(x.p,x.db.query),/UNIQUE_AUTHORIZATION/);assert.deepEqual(x.db.row(),original);
});
test('expired policy and corrupt policy/ledger/counter refuse before any emission',async t=>{
 const x=await setup(t);const row=x.db.row(),initial=structuredClone(row);
 for(const mutate of [()=>{row.policy_text='{}';},()=>{row.ledger_text='{}';},()=>{row.reserved_micro_usd=1;},()=>{row.version='invalid';}]){
  mutate();await refused(x.invoke('live'));assert.equal(x.calls.length,0);Object.assign(row,structuredClone(initial));
 }
 const p=JSON.parse(row.policy_text);p.expiresAt='2000-01-01';row.policy_text=JSON.stringify(p);row.policy_digest=budgetDigest(row.policy_text);
 await refused(x.invoke('live'),/EXPIRED/);assert.equal(x.calls.length,0);
});
test('foreign scope, another job for the same turn and OS misuse of Production output refuse',async t=>{
 const x=await setup(t);await refused(x.invoke('live',0,undefined,0,{scopeDigest:budgetDigest('foreign')}),/SCOPE/);
 await refused(x.invoke('os',0,'live_production'),/REQUEST_POLICY/);assert.equal(x.calls.length,0);
 await x.invoke('os');await refused(x.invoke('os',0,'conversation',0,{jobId:'different-job'}),/EXTRA_GENERATION/);assert.equal(x.calls.length,2);
});
test('an incomplete provider result closes the common run across channels without releasing money',async t=>{
 const x=await setup(t);x.setIncomplete();await refused(x.invoke('live'),/INCOMPLETE_OR_UNVERIFIED_RECEIPT/);
 assert.equal(x.db.ledger().closed,'UNCERTAIN_ATTEMPT');assert.equal(x.db.row().reserved_micro_usd,105600);
 await refused(x.invoke('os'),/UNCERTAIN_OR_CLOSED/);assert.equal(x.calls.length,2);
});
test('installed SDK retries re-enter the closed gate and cannot cause another provider attempt',async t=>{
 const x=await setup(t);x.setStatus(503);await refused(x.invoke('live',0,undefined,2));
 assert.equal(x.calls.length,2);assert.equal(x.db.ledger().entries.length,1);assert.equal(x.db.ledger().closed,'UNCERTAIN_ATTEMPT');
});
test('counter overflow never reaches generation; a lost counter response never permits a retry',async t=>{
 const x=await setup(t);x.setCount(12001);await refused(x.invoke('live'),/COUNT_UNAVAILABLE_OR_TOO_LARGE/);
 assert.equal(x.calls.length,1);await refused(x.invoke('os'),/UNCERTAIN_OR_CLOSED/);
});
test('network ambiguity closes the run before another instance can emit',async t=>{
 const x=await setup(t);x.setNetworkFailure();await refused(x.invoke('live'));
 await refused(x.invoke('os'),/UNCERTAIN_OR_CLOSED/);assert.equal(x.calls.length,1);
});
test('an interrupted instance pins its SQL owner: no automatic lease expiration or takeover',async t=>{
 const x=await setup(t),store=await loadPostgresReceptionBudget(x.p.runId,x.db.query);await store.claim();
 await assert.rejects(loadPostgresReceptionBudget(x.p.runId,x.db.query),/BUSY_OR_INTERRUPTED/);assert.equal(x.calls.length,0);
});
test('stale CAS snapshot cannot acquire the row after another instance completed',async t=>{
 const x=await setup(t),stale=await loadPostgresReceptionBudget(x.p.runId,x.db.query);await x.invoke('live');
 await assert.rejects(stale.claim(),/BUSY_OR_INTERRUPTED/);assert.equal(x.calls.length,2);
});
test('a failed release acknowledgement remains blocked, rather than reporting a reusable budget',async t=>{
 const x=await setup(t);x.db.fail('release');await refused(x.invoke('live'),/SQL_REFUSAL/);
 assert.ok(x.db.row().lock_owner);x.db.clear();await refused(x.invoke('os'),/BUSY_OR_INTERRUPTED/);
 assert.equal(x.db.ledger().entries[0].state,'completed');assert.equal(x.calls.length,2);
});
test('native OS scope includes authenticated identity/project/session but never the authentication digest',()=>{
 const input={workspaceId:'synthetic-workspace',userId:'synthetic-owner',clientId:'synthetic-client',projectId:'synthetic-project',sessionId:'native:synthetic',jobId:'durable-job',message:'  Bonjour  '};
 const a=nativeOSReceptionScope(input);assert.equal(a.messageDigest,budgetDigest('Bonjour'));assert.equal(a.channel,'os');
 for(const key of ['workspaceId','userId','clientId','projectId','sessionId'] as const)assert.notEqual(nativeOSReceptionScope({...input,[key]:'other'}).scopeDigest,a.scopeDigest);
 assert.doesNotMatch(JSON.stringify(a),/synthetic-owner|synthetic-client|Bonjour/);
 assert.throws(()=>nativeOSReceptionScope({...input,jobId:undefined}),/SCOPE/);
});

// Closed new demonstration: fixtures model SQL only; no provider or database.
function demonstrationPolicy():CommonReceptionPolicy{
 const p=policy();return {...p,demonstration:DELIVERY_DEMONSTRATION,
  messageDigests:p.messageDigests.slice(0,2),os:{...p.os,messageDigests:p.os.messageDigests.slice(0,2)}};
}
function selectionTool(){return [{type:'function',name:'clara_connector_read',strict:true,
 description:'Request exactly one already authorized provider READ through the Clara native Connector Builder.',
 parameters:{type:'object',properties:{capabilityId:{type:'string',enum:[...DELIVERY_DEMONSTRATION.readCapabilities]},
 inputJson:{type:'string',description:'JSON object of provider-specific READ arguments, without identity, tokens or connection identifiers.'}},
 required:['capabilityId','inputJson'],additionalProperties:false}}];}

test('short demonstration reserves ten counted emissions, including two distinct native READ selections',async t=>{
 const x=await setup(t,demonstrationPolicy());
 for(let i=0;i<2;i++){
  await x.invokeTool(selectionTool(),'os',i);await x.invoke('os',i);await x.invoke('os',i,'conversation');
  await x.invoke('live',i);await x.invoke('live',i,'live_production');
 }
 assert.equal(x.db.row().reserved_micro_usd,DEMONSTRATION_MAXIMUM_MICRO_USD);
 assert.equal(x.db.row().os_reserved_micro_usd,709500);assert.equal(x.db.row().live_reserved_micro_usd,686400);
 assert.equal(x.db.ledger().entries.length,10);assert.equal(x.calls.length,20);
 assert.deepEqual(x.calls[0].body.tools,x.calls[1].body.tools,'Official counter receives the exact tool schema');
 assert.equal(x.db.ledger().entries.filter((e:{phase:string})=>e.phase==='connector_selection').length,2);
 assert.equal(x.db.row().lock_owner,null);
 await refused(x.invokeTool(selectionTool()),/EXTRA_GENERATION/);
 await refused(x.invoke('os',1),/EXTRA_GENERATION/);assert.equal(x.calls.length,20);
 assert.doesNotMatch(JSON.stringify(x.db.row()),/PRIVATE_SYNTHETIC_TEXT|SYNTHETIC_READ_REQUEST|offline-not-a-real-key/);
});
test('old received profile still refuses the exact native READ tool before any count',async t=>{
 const x=await setup(t);await refused(x.invokeTool(selectionTool()),/REQUEST_POLICY/);
 assert.equal(x.calls.length,0);assert.equal(x.db.row().reserved_micro_usd,0);
});
test('new profile refuses extra tools, broader capabilities, permissive schemas and oversized selection',async t=>{
 const x=await setup(t,demonstrationPolicy());
 for(const modify of [
  (tools:ReturnType<typeof selectionTool>)=>{tools[0].name='execute_anything';},
  (tools:ReturnType<typeof selectionTool>)=>{tools[0].parameters.properties.capabilityId.enum=['github.issue.create'];},
  (tools:ReturnType<typeof selectionTool>)=>{tools[0].parameters.additionalProperties=true;},
  (tools:ReturnType<typeof selectionTool>)=>{tools.push(structuredClone(tools[0]));},
 ]){const tools=selectionTool();modify(tools);await refused(x.invokeTool(tools),/REQUEST_POLICY/);}
 await refused(x.invokeTool([{type:'web_search'}]),/REQUEST_POLICY/);
 await refused(x.invokeTool(selectionTool(),'os',0,351),/REQUEST_POLICY/);
 await refused(x.invokeTool(selectionTool(),'live'),/REQUEST_POLICY/);
 assert.equal(x.calls.length,0);assert.equal(x.db.row().reserved_micro_usd,0);
});
test('new profile requires exact SQL 034 fingerprint before initialization or reading a ledger',async t=>{
 const p=demonstrationPolicy(),old=database('old-033-fingerprint');
 await assert.rejects(initializePostgresReceptionBudget(p,old.query),/DEMONSTRATION_SCHEMA_REQUIRED/);
 assert.deepEqual(old.events,['demonstration-schema']);assert.equal(old.row(),undefined);
 const x=await setup(t,p);x.db.row().policy_text=JSON.stringify({...p,demonstration:{...p.demonstration,extra:true}});
 x.db.row().policy_digest=budgetDigest(x.db.row().policy_text);
 await refused(x.invoke('os'),/DEMONSTRATION_POLICY/);assert.equal(x.calls.length,0);
});
test('failed READ selection pins the common run and cannot be retried by reasoning or another channel',async t=>{
 const x=await setup(t,demonstrationPolicy());x.setStatus(503);
 await refused(x.invokeTool(selectionTool()),/PROVIDER_HTTP/);
 assert.equal(x.db.row().reserved_micro_usd,77550);assert.equal(x.db.ledger().closed,'UNCERTAIN_ATTEMPT');
 await refused(x.invoke('os'),/UNCERTAIN_OR_CLOSED/);await refused(x.invoke('live'),/UNCERTAIN_OR_CLOSED/);
 assert.equal(x.calls.length,2);assert.equal(x.db.ledger().entries.length,1);
});
test('actual counter overflow with function schema never emits a generation',async t=>{
 const x=await setup(t,demonstrationPolicy());x.setCount(12001);
 await refused(x.invokeTool(selectionTool()),/COUNT_UNAVAILABLE_OR_TOO_LARGE/);
 assert.equal(x.calls.length,1);assert.equal(x.db.row().reserved_micro_usd,77550);
 assert.equal(x.db.ledger().closed,'UNCERTAIN_ATTEMPT');
});
test('unapproved two-turn policy and unexpected READ scope are never admitted',async t=>{
 const p=demonstrationPolicy();delete p.demonstration;
 await assert.rejects(initializePostgresReceptionBudget(p,database().query),/SCOPE_POLICY/);
 const x=await setup(t,demonstrationPolicy());
 await refused(x.invoke('os',0,undefined,0,{scopeDigest:budgetDigest('foreign-native-scope')}),/SCOPE/);
 assert.equal(x.calls.length,0);
});
