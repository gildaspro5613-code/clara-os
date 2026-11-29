/** Reconstructed storage adapter for the received gate; not the lost aee547c source.
 * No SQL initialization, stale-owner takeover, refund, reset, or provider fallback.
 */
import {randomUUID} from 'node:crypto';
import {sql} from '@/lib/core/store/database';
import type {RegistryQuery} from '@/lib/canonical/registry';
import {budgetDigest,validateReceptionPolicy,validateReceptionLedger,
  type ReceptionPolicy,type ReceptionLedger} from './openai-reception-budget';
import {DEMONSTRATION_SQL_GUARD_SHA256,DEMONSTRATION_MAXIMUM_MICRO_USD} from './openai-delivery-demonstration';

export const RECEPTION_CEILINGS={live:2_100_000,os:900_000,total:3_000_000} as const;
export type CommonReceptionPolicy=ReceptionPolicy&{os:{scopeDigest:string;messageDigests:string[]}};
type Channel='live'|'os';
type Row={run_id:string;authorization_ref:string;policy_text:string;policy_digest:string;
  ledger_text:string;ledger_checksum:string;reserved_micro_usd:number|string;
  live_reserved_micro_usd:number|string;os_reserved_micro_usd:number|string;
  version:number|string;lock_owner:string|null};
function fail(code:string):never{throw Error('RECEPTION_BUDGET_'+code);}
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);

function validateCommonPolicy(p:CommonReceptionPolicy,runId:string){
  validateReceptionPolicy(p,runId);
  if(!p.os||!digest(p.os.scopeDigest)||p.os.scopeDigest===p.scopeDigest||
     !Array.isArray(p.os.messageDigests)||p.os.messageDigests.length!==(p.demonstration?2:3)||
     !p.os.messageDigests.every(digest)||new Set(p.os.messageDigests).size!==(p.demonstration?2:3))fail('OS_SCOPE_POLICY');
}
/** The old SQL guard rejects the third phase. Never initialize or emit against
 * an unreceived replacement merely because the application supports the profile.
 */
async function demonstrationSchema(p:CommonReceptionPolicy,query:RegistryQuery){
  if(!p.demonstration)return;
  const rows=await query`/* reception-budget:demonstration-schema */
    SELECT encode(sha256(convert_to(prosrc,'UTF8')),'hex') AS digest
    FROM pg_catalog.pg_proc WHERE oid=to_regprocedure('public.clara_openai_reception_budget_guard()')`;
  if(rows.length!==1||(rows[0] as {digest?:unknown}).digest!==DEMONSTRATION_SQL_GUARD_SHA256)fail('DEMONSTRATION_SCHEMA_REQUIRED');
}
function version(v:unknown):string{
  if((typeof v!=='number'&&typeof v!=='string')||!/^\d+$/.test(String(v)))fail('CORRUPT_LEDGER');
  return String(v);
}
function amounts(d:ReceptionLedger){
  return {live:d.entries.filter(e=>e.channel==='live').reduce((n,e)=>n+e.reservedMicroUsd,0),
    os:d.entries.filter(e=>e.channel==='os').reduce((n,e)=>n+e.reservedMicroUsd,0)};
}
function readLedger(row:Row,p:CommonReceptionPolicy):ReceptionLedger{
  if(typeof row.ledger_text!=='string'||budgetDigest(row.ledger_text)!==row.ledger_checksum)fail('CORRUPT_LEDGER');
  const d=JSON.parse(row.ledger_text) as ReceptionLedger;
  if(!d||!Array.isArray(d.entries)||d.entries.length>18||d.entries.some(e=>e.channel!=='live'&&e.channel!=='os'))fail('CORRUPT_LEDGER');
  const a=amounts(d);
  if(!Number.isSafeInteger(d.reservedMicroUsd)||d.reservedMicroUsd!==a.live+a.os||
     d.reservedMicroUsd>(p.demonstration?DEMONSTRATION_MAXIMUM_MICRO_USD:RECEPTION_CEILINGS.total)||Number(row.reserved_micro_usd)!==d.reservedMicroUsd||
     Number(row.live_reserved_micro_usd)!==a.live||Number(row.os_reserved_micro_usd)!==a.os)fail('CORRUPT_LEDGER');
  for(const channel of ['live','os'] as const){
    const active=channel==='live'?p:p.os;
    const entries=d.entries.filter(e=>e.channel===channel);
    if(entries.length>active.messageDigests.length*(channel==='os'&&p.demonstration?3:2)||
       (channel==='os'&&entries.some(e=>e.phase==='composition'&&e.maxOutput>3200)))fail('CORRUPT_LEDGER');
    validateReceptionLedger({...d,entries,reservedMicroUsd:a[channel]},
      {...p,...active,ceilingMicroUsd:RECEPTION_CEILINGS[channel]},row.policy_digest);
  }
  return d;
}

/** Explicit approved initialization only. INSERT collisions are never overwritten. */
export async function initializePostgresReceptionBudget(p:CommonReceptionPolicy,query:RegistryQuery=sql){
  validateCommonPolicy(p,p.runId);
  await demonstrationSchema(p,query);
  const raw=JSON.stringify(p),pd=budgetDigest(raw);
  const ledger=JSON.stringify({runId:p.runId,policyDigest:pd,reservedMicroUsd:0,entries:[],closed:null});
  await query`/* reception-budget:init */ INSERT INTO clara_openai_reception_budget
    (run_id,authorization_ref,policy_text,policy_digest,ledger_text,ledger_checksum)
    VALUES (${p.runId},${p.authorizationRef},${raw},${pd},${ledger},${budgetDigest(ledger)})`;
}

/** A row CAS is the durable equivalent of the received exclusive file lock. */
export async function loadPostgresReceptionBudget(runId:string,query:RegistryQuery=sql){
  const rows=await query`/* reception-budget:read */ SELECT * FROM clara_openai_reception_budget WHERE run_id=${runId}`;
  if(rows.length!==1)fail('NOT_INITIALIZED');
  const row=rows[0] as Row;
  if(row.run_id!==runId||typeof row.policy_text!=='string'||budgetDigest(row.policy_text)!==row.policy_digest)fail('POLICY');
  const policy=JSON.parse(row.policy_text) as CommonReceptionPolicy;
  validateCommonPolicy(policy,runId);
  await demonstrationSchema(policy,query);
  if(row.authorization_ref!==policy.authorizationRef)fail('POLICY');
  if(row.lock_owner!==null)fail('BUSY_OR_INTERRUPTED');
  const data=readLedger(row,policy),owner=randomUUID();
  let rev=version(row.version),owned=false,healthy=false;
  const nextVersion=(result:unknown[])=>{
    const next=(result[0] as {version?:unknown})?.version;
    if(result.length!==1||version(next)!==String(BigInt(rev)+BigInt(1)))fail('PERSISTENCE_UNCERTAIN');
    rev=String(next);healthy=true;
  };
  return {
    policy,policyDigest:row.policy_digest,
    channelPolicy(channel:Channel){if(channel!=='live'&&channel!=='os')fail('SCOPE');return channel==='live'?policy:policy.os;},
    channelCeiling:(channel:Channel)=>RECEPTION_CEILINGS[channel],
    async claim(){
      healthy=false;
      const result=await query`/* reception-budget:claim */ UPDATE clara_openai_reception_budget
        SET lock_owner=${owner}::uuid,version=version+1,updated_at=clock_timestamp()
        WHERE run_id=${runId} AND policy_digest=${row.policy_digest} AND version=${rev}::bigint AND lock_owner IS NULL
        RETURNING version`;
      if(result.length!==1)fail('BUSY_OR_INTERRUPTED');
      owned=true;nextVersion(result);
    },
    ledger(){if(!owned||!healthy)fail('PERSISTENCE_UNCERTAIN');return data;},
    async persist(d:ReceptionLedger){
      if(!owned||!healthy)fail('PERSISTENCE_UNCERTAIN');
      const text=JSON.stringify(d),a=amounts(d);
      healthy=false;
      const result=await query`/* reception-budget:save */ UPDATE clara_openai_reception_budget
        SET ledger_text=${text},ledger_checksum=${budgetDigest(text)},reserved_micro_usd=${d.reservedMicroUsd},
            live_reserved_micro_usd=${a.live},os_reserved_micro_usd=${a.os},version=version+1,updated_at=clock_timestamp()
        WHERE run_id=${runId} AND policy_digest=${row.policy_digest} AND lock_owner=${owner}::uuid AND version=${rev}::bigint
        RETURNING version`;
      nextVersion(result);
    },
    async release(){
      if(!owned)return;
      if(!healthy)fail('PERSISTENCE_UNCERTAIN'); // Never clear an owner after a lost SQL acknowledgement.
      healthy=false;
      const result=await query`/* reception-budget:release */ UPDATE clara_openai_reception_budget
        SET lock_owner=NULL,version=version+1,updated_at=clock_timestamp()
        WHERE run_id=${runId} AND policy_digest=${row.policy_digest} AND lock_owner=${owner}::uuid AND version=${rev}::bigint
        RETURNING version`;
      nextVersion(result);owned=false;
    }
  };
}

/** Identity is supplied only after the native chat reservation and scoped SQL authorization. */
export function nativeOSReceptionScope(input:{workspaceId:string;userId:string;clientId:string;projectId:string;sessionId:string;jobId:unknown;message:string}){
  const parts=['clara-os',input.workspaceId,input.userId,input.clientId,input.projectId,input.sessionId];
  if(parts.some(p=>typeof p!=='string'||!p)||typeof input.jobId!=='string'||!input.jobId||!input.message.trim())fail('SCOPE');
  return {channel:'os' as const,jobId:input.jobId,scopeDigest:budgetDigest(JSON.stringify(parts)),messageDigest:budgetDigest(input.message.trim())};
}
