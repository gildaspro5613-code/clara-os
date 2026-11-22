import test from 'node:test';
import assert from 'node:assert/strict';
import {routeHarness} from './helpers/external-event-route-harness';
import {composeClaraResponseWithProposal} from '@/lib/brain/response-composer';
import {OpenAIResponsesEngine} from '@/lib/connectors/internal/openai/responses/openai-responses-engine';
import {LIVE_PROPOSAL_MARKER} from '@/lib/brain/live-business-proposals';

const context={schema:'clara.live.proposals.v1',projectId:'A',preparationId:'prep-A',contextStamp:'a'.repeat(64),inputRevision:'r1',documents:{},sourceRefs:['request'],stage:{}};
const proposal={id:'choice',label:'Coordonner',rationale:'Préserver les circulations.',reservations:['Accroches à confirmer'],sourceRefs:['request'],action:{kind:'preparation_fact',section:'production',label:'Coordination',value:'Confronter les axes techniques',status:'to_verify'}};
function body(lang='fr'){
 return {schemaVersion:'clara.unified-core.event.v1',eventType:'USER_MESSAGE',scope:{productId:'clara-live',workspaceId:'A',userId:'u',sessionId:'session-A'},message:'Préparons le spectacle',project:{id:'A'},documents:[],liveCapabilities:[],context:{language:lang,activePreparation:{id:'prep-A',project_id:'A'},live:{adviceOnly:false,proposalContext:context}}};
}
const req=(value:unknown)=>new Request('https://os.example/api/external/events',{method:'POST',headers:{Authorization:'Bearer test-credential','x-clara-product':'clara-live','content-type':'application/json'},body:JSON.stringify(value)});

for(const lang of ['fr','en','es','de','it'])test('actual Core handler preserves typed proposal separately from natural response in '+lang,async t=>{
 let calls=0;t.mock.method(OpenAIResponsesEngine.prototype,'generate',async()=>{calls++;return {success:true,responseStatus:'completed',content:'Une proposition à examiner.\n'+LIVE_PROPOSAL_MARKER+JSON.stringify({proposals:[proposal]}),completedAt:new Date()};});
 const route=routeHarness(false,undefined,false,undefined,composeClaraResponseWithProposal);
 const response=await route.post(req(body(lang)));assert.equal(response.status,200);
 const data=(await response.json()).data;assert.equal(data.response,'Une proposition à examiner.');
 assert.equal(data.structuredResult.liveProposals.binding.sessionId,'session-A');
 assert.equal(data.structuredResult.liveProposals.binding.contextStamp,context.contextStamp);
 assert.equal(data.structuredResult.liveProposals.proposals[0].action.status,'to_verify');assert.equal(calls,1);
 assert.equal(route.received.length,1);assert.deepEqual(data.capabilities??[],[]);
});
test('foreign binding never reaches the provider; malformed or incomplete typed output cannot become a successful reply',async t=>{
 let calls=0;t.mock.method(OpenAIResponsesEngine.prototype,'generate',async()=>{calls++;return {success:true,responseStatus:'completed',content:'À examiner\n'+LIVE_PROPOSAL_MARKER+'{"proposals":[',completedAt:new Date()};});
 const route=routeHarness(false,undefined,false,undefined,composeClaraResponseWithProposal);
 const foreign=body();foreign.context.live.proposalContext={...context,projectId:'foreign'};
 assert.equal((await route.post(req(foreign))).status,400);assert.equal(calls,0);assert.equal(route.received.length,0,'reject scope before real Brain dispatch');
 const response=await route.post(req(body()));assert.equal(response.status,500);
 const value=await response.json();assert.equal(value.failureCategory,'invalid_structure');assert.equal(value.data?.structuredResult,undefined);assert.equal(calls,1);
});
test('legacy ordinary Live conversation without optional proposal context remains compatible',async t=>{
 t.mock.method(OpenAIResponsesEngine.prototype,'generate',async()=>({success:true,responseStatus:'completed',content:'Réponse normale, sans action.',completedAt:new Date()}));
 const route=routeHarness(false,undefined,false,undefined,composeClaraResponseWithProposal);
 const legacy=body();delete (legacy.context.live as {proposalContext?:unknown}).proposalContext;
 const response=await route.post(req(legacy));assert.equal(response.status,200);assert.equal((await response.json()).data.structuredResult.liveProposals,undefined);
});
