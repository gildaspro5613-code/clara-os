/** Opt-in bilateral fixture: real Core handler/composer/job store/SQL.
 * Brain dispatch and paid provider are explicitly replaced by test vectors.
 * External transport is blocked by stage-authority-http.mts.
 */
import {readFileSync} from 'node:fs';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import {createEventJobStore,publicJob,EventJobConflict} from '@/lib/external-capabilities/event-jobs';
import {authenticateExternalProduct} from '@/lib/external-capabilities/config';
import {runEventJob} from '@/lib/external-capabilities/event-job-worker';
import {operationScopeKey} from '@/lib/external-capabilities/document-operations';
import {composeClaraResponseWithProposal} from '@/lib/brain/response-composer';
import {liveProjectSource} from '@/lib/brain/live-project-context';
import {OpenAIResponsesEngine} from '@/lib/connectors/internal/openai/responses/openai-responses-engine';
import {routeHarness} from './external-event-route-harness';

export function businessFixture(pg:(s:string)=>string){
 const file=process.env.CLARA_TEST_BUSINESS_VECTORS!;
 if(!file.startsWith('/tmp/'))throw Error('Explicit temporary synthetic vectors required');
 const vectors=JSON.parse(readFileSync(file,'utf8'));
 const current=new AsyncLocalStorage<Record<string,unknown>>();let calls=0,offline=false;
 const literal=(v:unknown)=>v==null?'NULL':"'"+String(v).replaceAll("'","''")+"'";
 const query=async(strings:TemplateStringsArray,...values:unknown[])=>{
  const statement=strings.reduce((s,part,i)=>s+part+(i<values.length?literal(values[i]):''),'').trim();
  const sql=/^SELECT /i.test(statement)?`SELECT row_to_json(r) FROM (${statement})r`:/RETURNING \*/i.test(statement)?`WITH r AS (${statement}) SELECT row_to_json(r) FROM r`:statement;
  const raw=pg(sql).trim();return /row_to_json\(r\)/.test(sql)?raw.split('\n').filter(Boolean).map(s=>JSON.parse(s)):[];
 };
 const store=createEventJobStore(query as unknown as Parameters<typeof createEventJobStore>[0]);
 OpenAIResponsesEngine.prototype.generate=async function(){
  calls++;const body=current.getStore()!,message=String(body.message);
  const v=vectors[message]??Object.entries(vectors).find(([key])=>message.includes('Message opérateur : '+key))?.[1];
  if(!v)throw Error('Missing synthetic vector');
  if(v.delay)await new Promise(resolve=>setTimeout(resolve,v.delay));
  const ctx=(body.context as any).live.proposalContext;
  const proposals=(v.proposals??[]).map((p:any)=>{
   const a=structuredClone(p.action);
   if(a.kind==='light_design_command'&&a.command_type==='BIND_GDTF_PROFILE'&&a.payload.source_id==='fixture-library-source'){
    const profile=ctx.native.light_patch.profiles[0];a.payload={source_id:profile.source_id,canonical_id:profile.canonical_id};
   }
   if(a.kind==='canonical_stage_placement')a.placements[0].fixtureId=ctx.stage.light.items[0].id;
   return {...p,sourceRefs:p.sourceRefs??['request'],action:a};
  });
  return {success:true,responseStatus:v.incomplete?'incomplete':'completed',...(v.incomplete?{incompleteReason:'max_output_tokens'}:{}),
   content:v.answer+(proposals.length?'\nCLARA_LIVE_PROPOSALS:'+JSON.stringify({proposals}):''),completedAt:new Date()} as any;
 };
 const route=routeHarness(false,undefined,false,undefined,composeClaraResponseWithProposal,
  async event=>{const source=liveProjectSource(event as any);return source?[source]:[];},
  async key=>{const rows=pg(`SELECT data FROM clara_sessions WHERE id=${literal(key)}`).trim();return rows?JSON.parse(rows):{};});
 const product=route.products.get('clara-live')!;product.token='synthetic-isolated-stage-product';product.workspaceId='w';
 const execute:Parameters<typeof runEventJob>[2]=execution=>current.run(execution.body as Record<string,unknown>,()=>route.execute(execution));
 const worker=(id:string)=>runEventJob(id,store,execute,()=>route.products);
 const modules:Record<string,unknown>={
  'next/server':{NextResponse:Response,after:(fn:()=>Promise<unknown>)=>setImmediate(()=>fn().catch(()=>undefined))},
  '@/lib/external-capabilities/config':{authenticateExternalProduct:(id:string,auth:string)=>authenticateExternalProduct(id,auth,route.products)},
  '@/lib/external-capabilities/document-operations':{operationScopeKey},
  '@/lib/external-capabilities/event-jobs':{eventJobs:store,publicJob,EventJobConflict},
  '@/lib/external-capabilities/event-job-worker':{runEventJob:worker},
  '@/lib/external-capabilities/external-event-handler':{parseBody:route.parse},
 };
 const require=createRequire(import.meta.url),handlers=new Map<string,(r:Request)=>Promise<Response>>();
 for(const [path,file] of [['/api/external/event-jobs','../../app/api/external/event-jobs/route.ts'],['/api/external/event-jobs/status','../../app/api/external/event-jobs/status/route.ts']]){
  const exports:Record<string,unknown>={};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
   {exports,require:(name:string)=>modules[name]??require(name),crypto:globalThis.crypto,performance,Buffer,process:{env:{}},console});
  handlers.set(path,exports.POST as (r:Request)=>Promise<Response>);
 }
 return async(path:string,request:Request):Promise<Response|null>=>{
  if(path==='/fixture/conversation-offline'){offline=(await request.json()).offline===true;return Response.json({offline});}
  if(path==='/fixture/conversation-stats')return Response.json({provider:'SIMULATED, Brain dispatch substituted',calls,jobs:JSON.parse(pg("SELECT json_agg(row_to_json(r)) FROM (SELECT job_id,status,scope_key FROM clara_external_event_jobs ORDER BY created_at)r").trim()||'[]')});
  if(offline&&path.endsWith('/status'))return Response.json({success:false},{status:503});
  return handlers.has(path)?handlers.get(path)!(request):null;
 };
}
