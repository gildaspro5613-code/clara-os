import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import OpenAI from 'openai';
import {budgetDigest,initializeReceptionBudget,withOpenAIReceptionScope,type ReceptionPolicy} from '@/lib/recette/openai-reception-budget';
import {OpenAIResponsesEngine} from '@/lib/connectors/internal/openai/responses/openai-responses-engine';

function setup(t:test.TestContext,changes:Partial<ReceptionPolicy>={}){
  const dir=mkdtempSync(join(tmpdir(),'clara-budget-')),path=join(dir,'policy.json');
  const policy:ReceptionPolicy={runId:'offline-fixture',scopeDigest:budgetDigest('synthetic-native-scope'),
    messageDigests:Array.from({length:6},(_,i)=>budgetDigest('turn-'+i)),authorized:true,
    authorizationRef:'OFFLINE-TRANSPORT-FIXTURE-NOT-A-REAL-SPEND-APPROVAL',tariffVerified:true,
    tariffEvidenceDigest:budgetDigest('OFFLINE-PRICE-FIXTURE'),expiresAt:new Date(Date.now()+3600000).toISOString(),
    model:'gpt-5.5',inputMicroUsd:5,outputMicroUsd:30,countMicroUsd:0,markupBps:11000,maxInputTokens:12000,ceilingMicroUsd:3000000,...changes};
  initializeReceptionBudget(path,policy);
  const old=process.env.CLARA_OPENAI_RECEPTION_POLICY,key=process.env.OPENAI_API_KEY,oldRun=process.env.CLARA_OPENAI_RECEPTION_RUN_ID;
  process.env.CLARA_OPENAI_RECEPTION_POLICY=path;process.env.OPENAI_API_KEY='offline-not-a-real-key';
  process.env.CLARA_OPENAI_RECEPTION_RUN_ID=policy.runId;
  t.after(()=>{if(old===undefined)delete process.env.CLARA_OPENAI_RECEPTION_POLICY;else process.env.CLARA_OPENAI_RECEPTION_POLICY=old;
    if(oldRun===undefined)delete process.env.CLARA_OPENAI_RECEPTION_RUN_ID;else process.env.CLARA_OPENAI_RECEPTION_RUN_ID=oldRun;
    if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;rmSync(dir,{recursive:true,force:true});});
  const calls:Array<{url:string;body:Record<string,unknown>}>=[];
  let count=32,status=200,incomplete=false;
  t.mock.method(globalThis,'fetch',async(input:unknown,init:RequestInit)=>{
    const url=String(input);calls.push({url,body:JSON.parse(String(init.body))});
    if(url.endsWith('/input_tokens'))return Response.json({object:'response.input_tokens',input_tokens:count});
    return Response.json({id:'resp_offline',object:'response',status:incomplete?'incomplete':'completed',model:'gpt-5.5',service_tier:'default',
      incomplete_details:incomplete?{reason:'max_output_tokens'}:null,
      output:[{id:'msg_offline',type:'message',status:'completed',role:'assistant',content:[{type:'output_text',text:'Offline SDK transport fixture only.',annotations:[]}]}],
      usage:{input_tokens:32,output_tokens:4,total_tokens:36}},{status});
  });
  const invoke=(turn=0,profile:'reasoning'|'conversation'|'live_production'='conversation',extra:Record<string,unknown>={})=>
    withOpenAIReceptionScope({jobId:'job-'+turn,scopeDigest:policy.scopeDigest,messageDigest:policy.messageDigests[turn%6]},()=>
      new OpenAIResponsesEngine().generate({prompt:'Whole source and history: PRIVATE_TEST_MARKER',instructions:'Complete instructions',
        ...(profile==='reasoning'?{}:{outputProfile:profile}),...(profile==='live_production'?{maxTokens:5200}:{}),...extra}));
  const ledger=()=>JSON.parse(JSON.parse(readFileSync(path+'.ledger','utf8')).payload);
  return {path,dir,policy,calls,invoke,ledger,setCount:(n:number)=>{count=n;},setStatus:(n:number)=>{status=n;},setIncomplete:()=>{incomplete=true;}};
}

test('real engine + installed SDK: final full input counted, fsynced reservation, exact request sent',async t=>{
  const x=setup(t);const r=await x.invoke();assert.equal(r.success,true);
  assert.equal(x.calls.length,2);assert.ok(x.calls[0].url.endsWith('/responses/input_tokens'));
  assert.deepEqual(x.calls[0].body,{model:'gpt-5.5',input:x.calls[1].body.input,instructions:x.calls[1].body.instructions});
  assert.equal(x.calls[1].body.service_tier,'default');assert.equal(x.calls[1].body.max_output_tokens,1200);
  const d=x.ledger();assert.equal(d.entries[0].countedInput,32);assert.equal(d.reservedMicroUsd,105600);
  assert.equal(d.entries[0].state,'completed');assert.ok(!JSON.stringify(d).includes('PRIVATE_TEST_MARKER'));
});

for(const changes of [{authorized:false},{tariffVerified:false},{expiresAt:'2000-01-01'},
 {model:'unknown' as 'gpt-5.5'},{ceilingMicroUsd:4000000 as 3000000}])test('unreceived policy refuses before any network: '+JSON.stringify(changes),async t=>{
  const x=setup(t,changes);assert.equal((await x.invoke()).success,false);assert.equal(x.calls.length,0);
});

for(const extra of [{model:'gpt-5.5-pro'},{tools:[{type:'function',name:'tool',description:'forbidden',parameters:{}}]},
 {previousResponseId:'resp_not_countable'},{outputProfile:'document_analysis'}])test('unplanned generation refuses before any network: '+JSON.stringify(extra),async t=>{
  const x=setup(t);assert.equal((await x.invoke(0,'conversation',extra)).success,false);assert.equal(x.calls.length,0);
});

test('real SDK retry after 503 is blocked at transport, reserves once and closes persistently',async t=>{
  const x=setup(t);x.setStatus(503);
  const prototype=OpenAI.prototype as unknown as {makeRequest:(...args:unknown[])=>unknown};
  const original=prototype.makeRequest;
  const attempts=t.mock.method(prototype,'makeRequest',function(this:OpenAI,...args:unknown[]){return original.apply(this,args);});
  assert.equal((await x.invoke(0,'reasoning')).success,false);
  assert.equal(attempts.mock.calls.length,3,'both built-in SDK retries must re-enter the guarded transport');
  assert.equal(x.calls.length,2);assert.equal(x.ledger().entries.length,1);
  const reserved=x.ledger().reservedMicroUsd;
  x.setStatus(200);assert.equal((await x.invoke(1)).success,false);
  assert.equal(x.calls.length,2);assert.equal(x.ledger().reservedMicroUsd,reserved);
});

test('timeout or lost connection never releases the maximum reservation',async t=>{
  const x=setup(t);t.mock.method(globalThis,'fetch',async()=>{throw new Error('offline connection lost');});
  assert.equal((await x.invoke()).success,false);assert.equal(x.ledger().entries.length,1);
  assert.equal(x.ledger().closed,'UNCERTAIN_ATTEMPT');assert.ok(x.ledger().reservedMicroUsd>0);
});

test('input too large and incomplete result are rejected; no usable partial reply',async t=>{
  const x=setup(t);x.setCount(12001);assert.equal((await x.invoke()).success,false);
  assert.equal(x.calls.length,1);assert.equal(x.ledger().closed,'UNCERTAIN_ATTEMPT');
});
test('provider partial output never becomes a successful engine result',async t=>{
  const x=setup(t);x.setIncomplete();assert.equal((await x.invoke()).success,false);
  assert.equal(x.ledger().entries[0].state,'uncertain');
});

test('six scoped pairs preserve actual 5200-token Production output; thirteenth generation is refused',async t=>{
  const x=setup(t);
  for(let i=0;i<6;i++){
    // Explicit undefined would otherwise select invoke's default profile.
    const reason=withOpenAIReceptionScope({jobId:'job-'+i,scopeDigest:x.policy.scopeDigest,messageDigest:x.policy.messageDigests[i]},()=>
      new OpenAIResponsesEngine().generate({prompt:'reason '+i}));
    assert.equal((await reason).success,true);assert.equal((await x.invoke(i,'live_production')).success,true);
  }
  assert.equal(x.ledger().entries.length,12);assert.equal(x.ledger().reservedMicroUsd,2059200);
  assert.equal((await x.invoke(6)).success,false);assert.equal(x.calls.length,24);
});

test('foreign project/session scope and unbound engine call refuse before network',async t=>{
  const x=setup(t);
  const r=await withOpenAIReceptionScope({jobId:'job-0',scopeDigest:budgetDigest('OTHER'),messageDigest:x.policy.messageDigests[0]},()=>
    new OpenAIResponsesEngine().generate({prompt:'no',outputProfile:'conversation'}));
  assert.equal(r.success,false);assert.equal((await new OpenAIResponsesEngine().generate({prompt:'unbound',outputProfile:'conversation'})).success,false);
  assert.equal(x.calls.length,0);
});

test('missing or altered ledger never resets the budget',async t=>{
  const x=setup(t);writeFileSync(x.path+'.ledger','{}');assert.equal((await x.invoke()).success,false);assert.equal(x.calls.length,0);
  rmSync(x.path+'.ledger');assert.equal((await x.invoke()).success,false);assert.equal(x.calls.length,0);
});

for(const name of ['CLARA_OPENAI_RECEPTION_POLICY','CLARA_OPENAI_RECEPTION_RUN_ID'])test('partial reception activation refuses before SDK emission: '+name,async t=>{
  const x=setup(t);delete process.env[name];assert.equal((await x.invoke()).success,false);assert.equal(x.calls.length,0);
});

test('second process sees completed reservation and cannot replay it',async t=>{
  const x=setup(t);assert.equal((await x.invoke()).success,true);
  const module=new URL('../lib/recette/openai-reception-budget.ts',import.meta.url).href;
  const source=`import {openAIReceptionOptions,withOpenAIReceptionScope} from ${JSON.stringify(module)};
    globalThis.fetch=async()=>{throw Error('NETWORK_MUST_NOT_RUN')};
    const r=await withOpenAIReceptionScope(${JSON.stringify({jobId:'job-0',scopeDigest:x.policy.scopeDigest,messageDigest:x.policy.messageDigests[0]})},async()=>{
      try{await openAIReceptionOptions('conversation').fetch('https://api.openai.com/v1/responses',{method:'POST',body:JSON.stringify({model:'gpt-5.5',input:'replay',service_tier:'default',max_output_tokens:1200})});return 'BAD';}catch(e){return e.message;}});
    if(!r.includes('EXTRA_GENERATION'))process.exit(1);process.stdout.write('REPLAY_REFUSED');`;
  const childEnv={...process.env};delete childEnv.NODE_TEST_CONTEXT;
  const script=join(x.dir,'restart.mts');writeFileSync(script,source);
  const child=spawnSync(process.execPath,['--import','tsx',script],{env:childEnv,encoding:'utf8',timeout:15000});
  assert.equal(child.status,0,child.stderr);assert.match(child.stdout,/REPLAY_REFUSED/);assert.equal(x.ledger().entries.length,1);
});

test('concurrent attempts cannot reserve or submit the same turn twice',async t=>{
  const x=setup(t);const results=await Promise.all([x.invoke(),x.invoke()]);
  assert.equal(results.filter(r=>r.success).length,1);assert.equal(x.calls.length,2);assert.equal(x.ledger().entries.length,1);
});

test('SIGKILL during provider emission preserves reservation and blocks restart without replay',async t=>{
  const x=setup(t);
  const module=new URL('../lib/recette/openai-reception-budget.ts',import.meta.url).href;
  const scope={jobId:'job-0',scopeDigest:x.policy.scopeDigest,messageDigest:x.policy.messageDigests[0]};
  const source=`import {openAIReceptionOptions,withOpenAIReceptionScope} from ${JSON.stringify(module)};
    setInterval(()=>{},1000);
    globalThis.fetch=async url=>{if(String(url).endsWith('/input_tokens'))return Response.json({object:'response.input_tokens',input_tokens:32});
      process.stdout.write('IN_FLIGHT\\n');return new Promise(()=>{});};
    await withOpenAIReceptionScope(${JSON.stringify(scope)},()=>openAIReceptionOptions('conversation').fetch('https://api.openai.com/v1/responses',
      {method:'POST',body:JSON.stringify({model:'gpt-5.5',input:'isolated crash',max_output_tokens:1200,service_tier:'default'})}));`;
  const childEnv={...process.env};delete childEnv.NODE_TEST_CONTEXT;
  const script=join(x.dir,'interrupted.mts');writeFileSync(script,source);
  const child=spawn(process.execPath,['--import','tsx',script],{env:childEnv,stdio:['ignore','pipe','pipe']});
  let stderr='';child.stderr.on('data',chunk=>{stderr+=String(chunk);});
  try{
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('child did not reach reserved emission: '+stderr)),5000);
      child.stdout.on('data',chunk=>{if(String(chunk).includes('IN_FLIGHT')){clearTimeout(timer);resolve();}});
      child.on('error',reject);
      child.once('exit',code=>{clearTimeout(timer);reject(Error('child exited before reserved emission: '+code+' '+stderr));});
    });
    assert.equal(x.ledger().entries[0].state,'reserved');
    child.kill('SIGKILL');await new Promise<void>(resolve=>child.once('exit',()=>resolve()));
    assert.equal((await x.invoke()).success,false);
    assert.equal(x.calls.length,0);assert.equal(x.ledger().reservedMicroUsd,105600);
    assert.throws(()=>initializeReceptionBudget(x.path,x.policy));
  }finally{if(!child.killed)child.kill('SIGKILL');}
});

test('short demonstration cannot downgrade to the file ledger',async t=>{
 const {DELIVERY_DEMONSTRATION}=await import('@/lib/recette/openai-delivery-demonstration');
 const x=setup(t,{demonstration:DELIVERY_DEMONSTRATION,messageDigests:[budgetDigest('demo-1'),budgetDigest('demo-2')]});
 assert.equal((await x.invoke()).success,false);assert.equal(x.calls.length,0);
});
