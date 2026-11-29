/** Local, opt-in reception instrumentation of the existing SDK transport.
 * No provider text, credentials or business identities are written to the ledger.
 * Missing approval, tariff evidence, scope, count or durable state => no emission.
 */
import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash,randomUUID} from 'node:crypto';
import {closeSync,fsyncSync,mkdirSync,openSync,readFileSync,renameSync,rmdirSync,writeFileSync} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
import type {RegistryQuery} from '@/lib/canonical/registry';
import {isDeliveryDemonstration,approvedBuilderReadTool,DEMONSTRATION_MAXIMUM_MICRO_USD,type DeliveryDemonstration} from './openai-delivery-demonstration';

export const budgetDigest=(value:string)=>createHash('sha256').update(value).digest('hex');
export type ReceptionScope={jobId:string;scopeDigest:string;messageDigest:string;channel?:'live'|'os'};
export type ReceptionPolicy={runId:string;scopeDigest:string;messageDigests:string[];authorized:boolean;
  authorizationRef:string;tariffVerified:boolean;tariffEvidenceDigest:string;expiresAt:string;
  model:'gpt-5.5';inputMicroUsd:5;outputMicroUsd:30;countMicroUsd:0;markupBps:11000;
  maxInputTokens:12000;ceilingMicroUsd:3000000;demonstration?:DeliveryDemonstration};
export type ReceptionEntry={job:string;message:string;phase:'reasoning'|'composition'|'connector_selection';bodyDigest:string;channel?:'live'|'os';
  countedInput?:number;reportedInput?:number;reportedOutput?:number;maxOutput:number;reservedMicroUsd:number;state:'counting'|'reserved'|'completed'|'uncertain'};
export type ReceptionLedger={runId:string;policyDigest:string;reservedMicroUsd:number;entries:ReceptionEntry[];closed:string|null};
type Entry=ReceptionEntry;
type Ledger=ReceptionLedger;
const scopeStorage=new AsyncLocalStorage<ReceptionScope>();
function fail(code:string):never{throw new Error('RECEPTION_BUDGET_'+code);}
const integer=(n:unknown):n is number=>Number.isSafeInteger(n)&&Number(n)>=0;
const digest=(n:unknown):n is string=>typeof n==='string'&&/^[a-f0-9]{64}$/.test(n);

export function withOpenAIReceptionScope<T>(scope:ReceptionScope,run:()=>T):T{
  return process.env.CLARA_OPENAI_RECEPTION_POLICY!==undefined||process.env.CLARA_OPENAI_RECEPTION_RUN_ID!==undefined?scopeStorage.run(scope,run):run();
}

function persist(path:string,data:Ledger){
  const payload=JSON.stringify(data),envelope=JSON.stringify({payload,checksum:budgetDigest(payload)});
  const temporary=path+'.'+randomUUID()+'.tmp';
  const fd=openSync(temporary,'wx',0o600);
  try{writeFileSync(fd,envelope);fsyncSync(fd);}finally{closeSync(fd);}
  renameSync(temporary,path);
  const dir=openSync(dirname(path),'r');try{fsyncSync(dir);}finally{closeSync(dir);}
}

/** Explicit one-time initialization; a missing ledger is never recreated by fetch. */
export function initializeReceptionBudget(path:string,policy:ReceptionPolicy){
  if(!isAbsolute(path))fail('PATH');
  const fd=openSync(path,'wx',0o600);
  try{writeFileSync(fd,JSON.stringify(policy));fsyncSync(fd);}finally{closeSync(fd);}
  // Exclusive creation also detects an old run whose state must not be reset.
  const ledgerPath=path+'.ledger',lock=ledgerPath+'.lock';mkdirSync(lock,{mode:0o700});
  try{
    const initial=openSync(ledgerPath,'wx',0o600);closeSync(initial);
    persist(ledgerPath,{runId:policy.runId,policyDigest:budgetDigest(readFileSync(path,'utf8')),
      reservedMicroUsd:0,entries:[],closed:null});
  }finally{rmdirSync(lock);}
}

function policyAt(path:string):{policy:ReceptionPolicy;policyDigest:string}{
  if(!isAbsolute(path))fail('PATH');
  const raw=readFileSync(path,'utf8'),p=JSON.parse(raw) as ReceptionPolicy;
  validateReceptionPolicy(p,process.env.CLARA_OPENAI_RECEPTION_RUN_ID);
  return {policy:p,policyDigest:budgetDigest(raw)};
}

/** Shared admission rules, including the original file-backed gate. */
export function validateReceptionPolicy(p:ReceptionPolicy,runId:string|undefined){
  if(p.demonstration!==undefined&&!isDeliveryDemonstration(p.demonstration))fail('DEMONSTRATION_POLICY');
  if(p.authorized!==true||typeof p.authorizationRef!=='string'||!p.authorizationRef)fail('NOT_AUTHORIZED');
  if(p.tariffVerified!==true||!digest(p.tariffEvidenceDigest))fail('TARIFF_UNVERIFIED');
  if(typeof p.runId!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(p.runId)||p.runId!==runId)fail('POLICY');
  if(p.model!=='gpt-5.5'||p.inputMicroUsd!==5||p.outputMicroUsd!==30||p.countMicroUsd!==0||p.markupBps!==11000||
     p.maxInputTokens!==12000||p.ceilingMicroUsd!==3000000)fail('POLICY');
  if(!Number.isFinite(Date.parse(p.expiresAt))||Date.parse(p.expiresAt)<=Date.now())fail('EXPIRED');
  const turns=p.demonstration?2:6;
  if(!digest(p.scopeDigest)||!Array.isArray(p.messageDigests)||p.messageDigests.length!==turns||
     !p.messageDigests.every(digest)||new Set(p.messageDigests).size!==turns)fail('SCOPE_POLICY');
}

function ledgerAt(path:string,p:ReceptionPolicy,policyDigest:string):Ledger{
  const envelope=JSON.parse(readFileSync(path,'utf8')) as {payload:string;checksum:string};
  if(typeof envelope.payload!=='string'||envelope.checksum!==budgetDigest(envelope.payload))fail('CORRUPT_LEDGER');
  const d=JSON.parse(envelope.payload) as Ledger;
  return validateReceptionLedger(d,p,policyDigest);
}

type LedgerPolicy=Omit<ReceptionPolicy,'ceilingMicroUsd'>&{ceilingMicroUsd:number};
export function validateReceptionLedger(d:Ledger,p:LedgerPolicy,policyDigest:string):Ledger{
  if(d.runId!==p.runId||d.policyDigest!==policyDigest||!Array.isArray(d.entries)||d.entries.length>12||
     !integer(d.reservedMicroUsd)||d.entries.some(e=>!integer(e.reservedMicroUsd))||
     d.entries.reduce((sum,e)=>sum+e.reservedMicroUsd,0)!==d.reservedMicroUsd||d.reservedMicroUsd>p.ceilingMicroUsd)fail('CORRUPT_LEDGER');
  const identities=new Set<string>();
  for(const e of d.entries){
    const identity=e.message+':'+e.phase;
    if(!digest(e.job)||!digest(e.message)||!digest(e.bodyDigest)||!p.messageDigests.includes(e.message)||
       !['reasoning','composition','connector_selection'].includes(e.phase)||
       (e.phase==='connector_selection'&&(!p.demonstration||e.channel!=='os'))||!integer(e.maxOutput)||e.maxOutput<1||
       e.maxOutput>(e.phase==='connector_selection'?350:e.phase==='reasoning'?1200:5200)||identities.has(identity)||
       e.reservedMicroUsd!==Math.ceil((p.maxInputTokens*p.inputMicroUsd+e.maxOutput*p.outputMicroUsd)*p.markupBps/10000)+p.countMicroUsd||
       (e.state==='completed'&&(!integer(e.countedInput)||e.countedInput>p.maxInputTokens||
         !integer(e.reportedInput)||e.reportedInput>p.maxInputTokens||!integer(e.reportedOutput)||e.reportedOutput>e.maxOutput)))fail('CORRUPT_LEDGER');
    identities.add(identity);
  }
  if(d.closed!==null||d.entries.some(e=>e.state!=='completed'))fail('UNCERTAIN_OR_CLOSED');
  return d;
}

/** Called by OpenAIResponsesEngine, not a second model client or cognitive engine. */
export function openAIReceptionOptions(profile?:string,query?:RegistryQuery):{fetch?:typeof fetch}{
  const path=process.env.CLARA_OPENAI_RECEPTION_POLICY;
  const run=process.env.CLARA_OPENAI_RECEPTION_RUN_ID;
  if(path===undefined&&run===undefined)return {};
  if(!path||!run)fail('RUNTIME_NOT_ARMED');
  const inherited=scopeStorage.getStore();
  const transport=globalThis.fetch;
  const guarded:typeof fetch=async(input,init)=>{
    // Explicit opt-in only. A database refusal never falls back to a file.
    const pg=path==='postgres'?(await import('./openai-reception-budget-postgres')).loadPostgresReceptionBudget:null;
    const store=pg?await pg(run,query):null;
    const {policy:p,policyDigest}=store??policyAt(path);
    if(p.demonstration&&!store)fail('DEMONSTRATION_REQUIRES_POSTGRES');
    const scope=inherited;
    const channel=scope?.channel??'live';
    const active=store?store.channelPolicy(channel):channel==='live'?p:null;
    if(!scope||!active||scope.scopeDigest!==active.scopeDigest||!active.messageDigests.includes(scope.messageDigest)||!scope.jobId)fail('SCOPE');
    const url=new URL(typeof input==='string'?input:input instanceof URL?input.toString():input.url);
    if(url.href!=='https://api.openai.com/v1/responses'||init?.method!=='POST'||typeof init.body!=='string')fail('TRANSPORT');
    const body=JSON.parse(init.body) as Record<string,unknown>;
    const allowed=['model','input','instructions','max_output_tokens','metadata','tools','service_tier','reasoning'];
    const hasTools=Array.isArray(body.tools)&&body.tools.length>0;
    const selection=hasTools&&p.demonstration!==undefined&&channel==='os'&&profile===undefined&&approvedBuilderReadTool(body.tools);
    const max=selection?350:profile==='live_production'?5200:profile==='conversation'?3200:profile===undefined?1200:0;
    if(!max||(channel==='os'&&profile==='live_production')||Object.keys(body).some(k=>!allowed.includes(k))||body.model!==p.model||body.service_tier!=='default'||
       typeof body.input!=='string'||(body.instructions!==undefined&&typeof body.instructions!=='string')||
       (body.tools!==undefined&&(!Array.isArray(body.tools)||(body.tools.length>0&&!selection)))||
       !integer(body.max_output_tokens)||body.max_output_tokens<1||body.max_output_tokens>max)fail('REQUEST_POLICY');
    const phase=selection?'connector_selection':profile===undefined?'reasoning':'composition';
    const file=path+'.ledger',lock=file+'.lock';
    // No stale-lock removal or retry. Interrupted owners require operator review.
    if(store)await store.claim();
    else try{mkdirSync(lock,{mode:0o700});}catch{fail('BUSY_OR_INTERRUPTED');}
    const save=async(d:Ledger)=>store?store.persist(d):persist(file,d);
    let ledger:Ledger|undefined,entry:Entry|undefined;
    try{
      ledger=store?store.ledger():ledgerAt(file,p,policyDigest);
      const job=budgetDigest(scope.jobId);
      const sameChannel=(e:Entry)=>(e.channel??'live')===channel;
      if(ledger.entries.some(e=>sameChannel(e)&&e.message===scope.messageDigest&&(e.job!==job||e.phase===phase))||
         ledger.entries.filter(e=>sameChannel(e)&&e.phase===phase).length>=active.messageDigests.length||ledger.entries.length>=(store?18:12))fail('EXTRA_GENERATION');
      const reservation=Math.ceil((p.maxInputTokens*p.inputMicroUsd+Number(body.max_output_tokens)*p.outputMicroUsd)*p.markupBps/10000)+p.countMicroUsd;
      const channelSpent=ledger.entries.filter(sameChannel).reduce((sum,e)=>sum+e.reservedMicroUsd,0);
      if(ledger.reservedMicroUsd+reservation>(p.demonstration?DEMONSTRATION_MAXIMUM_MICRO_USD:p.ceilingMicroUsd)||channelSpent+reservation>(store?store.channelCeiling(channel):p.ceilingMicroUsd))fail('CEILING');
      entry={job,message:scope.messageDigest,phase,bodyDigest:budgetDigest(init.body),maxOutput:Number(body.max_output_tokens),
        reservedMicroUsd:reservation,state:'counting',...(store?{channel}:{} )};
      ledger.entries.push(entry);ledger.reservedMicroUsd+=reservation;
      await save(ledger); // Acknowledged persistence BEFORE even the counter.
      validateReceptionPolicy(p,run);
      const countedInput={model:body.model,input:body.input,...(body.instructions!==undefined?{instructions:body.instructions}:{}),
        ...(body.reasoning!==undefined?{reasoning:body.reasoning}:{}),...(body.tools!==undefined?{tools:body.tools}:{})};
      const counted=await transport('https://api.openai.com/v1/responses/input_tokens',{
        method:'POST',headers:init.headers,body:JSON.stringify(countedInput),signal:init.signal,redirect:'error'});
      if(!counted.ok)fail('COUNT_FAILED');
      const count=await counted.json() as {object?:unknown;input_tokens?:unknown};
      if(count.object!=='response.input_tokens'||!integer(count.input_tokens)||count.input_tokens>p.maxInputTokens)fail('COUNT_UNAVAILABLE_OR_TOO_LARGE');
      entry.countedInput=count.input_tokens;entry.state='reserved';await save(ledger);
      validateReceptionPolicy(p,run);
      // The original serialized SDK request is forwarded unchanged. Each SDK
      // retry re-enters this guard; any uncertain prior attempt closes the run.
      const response=await transport(input,{...init,redirect:'error'});
      if(!response.ok)fail('PROVIDER_HTTP');
      const receipt=await response.clone().json() as {status?:unknown;model?:unknown;service_tier?:unknown;usage?:{input_tokens?:unknown;output_tokens?:unknown}};
      if(receipt.status!=='completed'||typeof receipt.model!=='string'||!/^gpt-5\.5(?:-\d{4}-\d{2}-\d{2})?$/.test(receipt.model)||
         (receipt.service_tier!==undefined&&receipt.service_tier!=='default')||
         !integer(receipt.usage?.input_tokens)||!integer(receipt.usage?.output_tokens)||
         receipt.usage.input_tokens>p.maxInputTokens||receipt.usage.output_tokens>entry.maxOutput)fail('INCOMPLETE_OR_UNVERIFIED_RECEIPT');
      entry.reportedInput=receipt.usage.input_tokens;entry.reportedOutput=receipt.usage.output_tokens;
      entry.state='completed';await save(ledger);
      return response;
    }catch(error){
      if(ledger&&entry){entry.state='uncertain';ledger.closed='UNCERTAIN_ATTEMPT';await save(ledger);}
      throw error;
    }finally{if(store)await store.release();else rmdirSync(lock);}
  };
  return {fetch:guarded};
}
