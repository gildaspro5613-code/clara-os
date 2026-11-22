/** Real native selector/scope handlers, injected SQL receipts; no real session/provider. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {RegistryError,type RegistryQuery} from '@/lib/canonical/registry';
import {fields,registryBody,sameOrigin} from '@/lib/canonical/http';
import {nativeSelectors,nativeFailure} from '@/lib/native/authority';
import {withNativeScope,nativeContext} from '@/lib/native/scoped-context';
import {resolveLocale} from '@/i18n/config';
import {nativeOSReceptionScope} from '@/lib/recette/openai-reception-budget-postgres';
import type {ReceptionScope} from '@/lib/recette/openai-reception-budget';

function fixture(t:test.TestContext,state='owned',armed=true){
 const previous=[process.env.CLARA_OPENAI_RECEPTION_POLICY,process.env.CLARA_OPENAI_RECEPTION_RUN_ID,process.env.CLARA_AUTH_APP_ORIGIN];
 if(armed){process.env.CLARA_OPENAI_RECEPTION_POLICY='postgres';process.env.CLARA_OPENAI_RECEPTION_RUN_ID='offline';}
 else{delete process.env.CLARA_OPENAI_RECEPTION_POLICY;delete process.env.CLARA_OPENAI_RECEPTION_RUN_ID;}
 process.env.CLARA_AUTH_APP_ORIGIN='https://synthetic.invalid';
 t.after(()=>['CLARA_OPENAI_RECEPTION_POLICY','CLARA_OPENAI_RECEPTION_RUN_ID','CLARA_AUTH_APP_ORIGIN'].forEach((key,i)=>{
  if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i];
 }));
 const captures:ReceptionScope[]=[],operations:string[]=[];let rendered=0,denied=false,conflict=false;
 const query:RegistryQuery=async(strings,...values)=>{
  const statement=strings.join('?');
  if(statement.includes('clara_native_chat_command')){
   const op=String(values[5]);operations.push(op);
   if(conflict)throw new RegistryError(409,'NATIVE_REVISION_CONFLICT');
   return [{data:op==='reserve'?{state,jobId:'persisted-native-job',ownerToken:'synthetic-owner-fence',
    result:{status:200,body:{success:true,message:'Persisted only'}}}:{done:true}}];
  }
  assert.match(statement,/clara_native_runtime_command/);operations.push(String(values[5]));
  if(denied)throw new RegistryError(403,'NATIVE_SCOPE_DENIED');
  return [{data:{protocolVersion:2,userId:'authorized-synthetic-user',session:{id:'native:synthetic',startedAt:new Date().toISOString(),updatedAt:new Date().toISOString(),conversation:[]},missions:[],journal:[]}}];
 };
 const modules:Record<string,unknown>={
  './cognitive-scope':{verifyNativeMissionReadProof:()=>{throw Error('No mission in this fixture');}},
  '@/lib/core/store/database':{sql:query},'@/lib/canonical/registry':{RegistryError,databaseError:(error:unknown)=>{throw error;}},
  '@/lib/canonical/http':{fields,registryBody,sameOrigin},'./authority':{nativeSelectors,nativeFailure},
  './scoped-context':{withNativeScope,nativeContext},'@/i18n/config':{resolveLocale},
  '@/lib/recette/openai-reception-budget':{withOpenAIReceptionScope:(scope:ReceptionScope,run:()=>unknown)=>{captures.push(scope);return run();}},
  '@/lib/recette/openai-reception-budget-postgres':{nativeOSReceptionScope},
 };
 const exports:Record<string,any>={};
 vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/native/chat.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
  {exports,require:(key:string)=>{if(!(key in modules))throw Error('Unexpected dependency '+key);return modules[key];},process,Response,Request,URL});
 const request=(cookie='clara_auth_session='+'A'.repeat(43))=>new Request('https://synthetic.invalid/api/clara/chat?'+new URLSearchParams({workspaceId:'w',clientId:'c',projectId:'p',sessionId:'native:synthetic'}),
  {method:'POST',headers:{cookie,origin:'https://synthetic.invalid','Content-Type':'application/json'},body:JSON.stringify({operationId:'offline-operation-12345',message:'  Bonjour Clara  ',sessionId:'native:synthetic'})});
 const call=(cookie?:string)=>exports.nativeChatRequest(request(cookie),async()=>{rendered++;return Response.json({success:true});},query) as Promise<Response>;
 return {call,captures,operations,rendered:()=>rendered,deny:()=>{denied=true;},conflict:()=>{conflict=true;}};
}
test('owned native chat binds the budget only after scoped authorization, then preserves the native finish',async t=>{
 const x=fixture(t);assert.equal((await x.call()).status,200);assert.equal(x.rendered(),1);assert.equal(x.captures.length,1);
 assert.deepEqual(x.captures[0],nativeOSReceptionScope({workspaceId:'w',clientId:'c',projectId:'p',sessionId:'native:synthetic',userId:'authorized-synthetic-user',jobId:'persisted-native-job',message:'Bonjour Clara'}));
 assert.deepEqual(x.operations,['reserve','write','finish']);assert.doesNotMatch(JSON.stringify(x.captures),/owner-fence|AAAAAAAA/);
});
for(const state of ['completed','pending','busy'])test('native '+state+' receipt never enters the budget wrapper or regenerates',async t=>{
 const x=fixture(t,state),r=await x.call();assert.equal(r.status,state==='completed'?200:202);
 assert.equal(x.rendered(),0);assert.equal(x.captures.length,0);assert.equal(x.operations.includes('finish'),false);
 if(state==='completed')assert.equal(r.headers.get('X-Clara-Operation-Replayed'),'1');
});
test('native authorization denial and revision conflict cannot reach the budget or cognition',async t=>{
 const denied=fixture(t);denied.deny();assert.equal((await denied.call()).status,403);assert.equal(denied.rendered(),0);assert.equal(denied.captures.length,0);
 const changed=fixture(t);changed.conflict();assert.equal((await changed.call()).status,409);assert.equal(changed.rendered(),0);assert.equal(changed.captures.length,0);
});
test('unarmed native chat preserves normal operation; invalid authentication still refuses before SQL',async t=>{
 const x=fixture(t,'owned',false);assert.equal((await x.call()).status,200);assert.equal(x.rendered(),1);assert.equal(x.captures.length,0);
 x.operations.length=0;assert.equal((await x.call('')).status,401);assert.deepEqual(x.operations,[]);
});
