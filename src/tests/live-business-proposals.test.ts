import test from 'node:test';
import assert from 'node:assert/strict';
import {extractLiveBusinessProposals,validLiveProposalContext,LIVE_PROPOSAL_MARKER} from '@/lib/brain/live-business-proposals';
import {composeClaraResponseWithProposal} from '@/lib/brain/response-composer';
import {OpenAIResponsesEngine} from '@/lib/connectors/internal/openai/responses/openai-responses-engine';
import {createSession} from '@/lib/core/session';

const context={schema:'clara.live.proposals.v1',projectId:'A',preparationId:'prep-A',sessionId:'session-A',contextStamp:'a'.repeat(64),
 sourceRefs:['request','item:fixture','stage:revision'],documents:{},inputRevision:'rev',stage:{light:{source:{runId:'run-A',digest:'b'.repeat(64)},expectedRevision:'c'.repeat(64),items:[{id:'fixture-1'}],objects:[{id:'fixture-1'}]}}};
const fact={id:'fact',label:'Ordre de montage',rationale:'Préparer les dépendances sans fixer d’horaires.',reservations:['Équipes à confirmer'],sourceRefs:['request'],action:{kind:'preparation_fact',section:'production',label:'Montage avant réglages',value:'Responsable à désigner',status:'to_verify'}};
const pose={id:'option-a',label:'Variante A',rationale:'Préserver les circulations dansées.',reservations:['Accroches non certifiées'],sourceRefs:['stage:revision'],action:{kind:'canonical_stage_placement',placements:[{fixtureId:'fixture-1',position:{x_m:1,y_m:2,z_m:3},rotation:{convention:'clara_intrinsic_zyx_right_handed_degrees_v1',x_deg:0,y_deg:45,z_deg:0}}]}};
const wire=(proposals:unknown[])=>'Je propose deux pistes ; votre validation reste nécessaire.\n'+LIVE_PROPOSAL_MARKER+JSON.stringify({proposals});

test('ordinary conversation is kept; no typed command is inferred from a convincing sentence',()=>{
 assert.equal(validLiveProposalContext(context),true);
 assert.deepEqual(extractLiveBusinessProposals('Déplaçons ce projecteur à gauche.',context),{content:'Déplaçons ce projecteur à gauche.',valid:true});
});
test('strict typed alternatives preserve scope, source and revision without granting authority',()=>{
 const value=extractLiveBusinessProposals(wire([fact,pose]),context);
 assert.equal(value.valid,true);assert.equal(value.envelope?.proposals.length,2);
 assert.deepEqual(value.envelope?.binding,context);assert.ok(!value.content.includes(LIVE_PROPOSAL_MARKER));
 assert.equal((value.envelope?.proposals[1].action as Record<string,unknown>).approve,undefined);
});
for(const [name,mutate] of [
 ['hardware',(p:any)=>{p.action={kind:'connector.execute',command:'GO'};}],
 ['approval',(p:any)=>{p.action.approve=true;}],
 ['foreign source',(p:any)=>{p.sourceRefs=['document:FOREIGN'];}],
 ['confirmed fabrication',(p:any)=>{p.action.status='confirmed';}],
 ['duplicate identity',(p:any)=>{p.id='option-a';}],
] as const)test(name+' is refused',()=>{const changed=structuredClone(fact);mutate(changed);assert.equal(extractLiveBusinessProposals(wire([changed,pose]),context).valid,false);});
test('foreign fixture, implicit pose, non-finite position and invalid JSON fail closed',()=>{
 const changed=structuredClone(pose);changed.action.placements[0].fixtureId='foreign';assert.equal(extractLiveBusinessProposals(wire([changed]),context).valid,false);
 assert.equal(extractLiveBusinessProposals('Proposition\n'+LIVE_PROPOSAL_MARKER+'{"proposals":[',context).valid,false);
 changed.action.placements[0].fixtureId='fixture-1';changed.action.placements[0].position.x_m=Infinity;
 assert.equal(extractLiveBusinessProposals(wire([changed]),context).valid,false);
});
for(const language of ['fr','en','es','de','it'] as const)test('same conversational provider call, native bindings and bounded output in '+language,async t=>{
 const session=createSession();session.sources=[];
 let calls=0;t.mock.method(OpenAIResponsesEngine.prototype,'generate',async options=>{
  calls++;assert.equal(options.maxTokens,3200);assert.equal(options.outputProfile,'conversation');
  assert.match(options.prompt,/Aucune commande extraite de prose/);assert.match(options.prompt,/session-A/);
  return {success:true,content:wire([pose]),responseStatus:'completed' as const};
 });
 const result=await composeClaraResponseWithProposal('Propose une implantation.',session,language,undefined,context);
 assert.equal(calls,1);assert.equal(result.generation.status,'completed');assert.equal(result.liveProposals?.binding.sessionId,'session-A');
 assert.equal(result.physicalAction,undefined);assert.ok(!result.content.includes(LIVE_PROPOSAL_MARKER));
});
test('incomplete generation never yields a usable proposal',async t=>{
 t.mock.method(OpenAIResponsesEngine.prototype,'generate',async()=>({success:true,content:wire([pose]),responseStatus:'incomplete' as const,incompleteReason:'max_output_tokens' as const}));
 const result=await composeClaraResponseWithProposal('Variante',createSession(),'fr',undefined,context);
 assert.notEqual(result.generation.status,'completed');assert.equal(result.liveProposals,undefined);
});

test('first Stage requires an explicit native surface; saved surface replacement is refused',()=>{
 const initial=structuredClone(context);initial.stage.light.expectedRevision=null as any;
 assert.equal(extractLiveBusinessProposals(wire([pose]),initial).valid,false);
 const p:any=structuredClone(pose);p.action.initialStage={id:'deck',name:'Documented declaration',elevation_m:0,boundary:[{x_m:-6,y_m:0,z_m:0},{x_m:6,y_m:0,z_m:0},{x_m:6,y_m:10,z_m:0},{x_m:-6,y_m:10,z_m:0}]};
 assert.equal(extractLiveBusinessProposals(wire([p]),initial).valid,true);
 assert.equal(extractLiveBusinessProposals(wire([p]),context).valid,false);
});
test('support change requires an explicit support choice or explicit detachment',()=>{
 const p:any=structuredClone(fact);p.action={kind:'canonical_stage_operation',domain:'light',operation:'support',sourceId:'fixture-1',objectId:'fixture-1'};
 assert.equal(extractLiveBusinessProposals(wire([p]),context).valid,false);
 p.action.supportId=null;assert.equal(extractLiveBusinessProposals(wire([p]),context).valid,true);
});
