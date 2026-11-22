import test from 'node:test';
import assert from 'node:assert/strict';
import {extractLiveBusinessProposals,LIVE_PROPOSAL_MARKER} from '@/lib/brain/live-business-proposals';
import {composeClaraResponseWithProposal} from '@/lib/brain/response-composer';
import {OpenAIResponsesEngine} from '@/lib/connectors/internal/openai/responses/openai-responses-engine';
import {createSession} from '@/lib/core/session';
const context={schema:'clara.live.proposals.v1',projectId:'A',preparationId:'prep',sessionId:'session',contextStamp:'a'.repeat(64),stage:{},sourceRefs:['request'],native:{
 sound:{rows:[{id:'in'}]},video:{rows:[]},structure:{rows:[]},production:{rows:[]},
 light_patch:{inputDigest:'b'.repeat(64),variants:[{id:'v',fixtures:[{id:'f',modes:[{name:'Basic',footprint:8}]}],universes:['u']}]},
 light_programme:{revision:0,snapshotId:'c'.repeat(64),cues:[],groups:[],presets:[],fixtures:[{id:'f',capabilities:{dimmer:{min:0,max:1}}}]}}};
const proposal=(action:any)=>({id:'p',label:'Préparation à examiner',rationale:'Préserver les dégagements',reservations:['Aucune certification'],sourceRefs:['request'],action});
const wire=(action:any)=>'Nous pouvons préparer cette étape, sous réserve de votre validation.\n'+LIVE_PROPOSAL_MARKER+JSON.stringify({proposals:[proposal(action)]});
const sound={kind:'worksheet_update',domain:'sound',rows:[{key:'draft:out',values:{role:'output',label:'Diffusion'}}],routes:[{source_id:'in',destination_id:'draft:out',connector:'XLR'}]};
const cue={kind:'light_programme',cues:[{key:'draft:cue',values:{name:'Entrée danse',duration_s:5,fade_s:1,fixtures:{f:{dimmer:.5}}}}],groups:[{key:'draft:group',values:{name:'Danse',fixture_ids:['f']}}],presets:[]};
const patch={kind:'light_design_command',command_type:'ASSIGN_DMX_PATCH',target_variant_id:'v',payload:{fixture_placement_id:'f',universe_id:'u',start_address:1}};
for(const [name,a] of [['routing',sound],['programme',cue],['patch',patch]] as const)test('typed '+name+' is separate from natural prose, native-bound and non-authorizing',()=>{
 const value=extractLiveBusinessProposals(wire(a),context);assert.equal(value.valid,true);assert.deepEqual(value.envelope?.proposals[0].action,a);assert.ok(!value.content.includes(LIVE_PROPOSAL_MARKER));
});
for(const domain of ['sound','video','structure','production'])test('native '+domain+' row can be proposed without confirmation or a fabricated identity',()=>{
 const action={kind:'worksheet_update',domain,rows:[{key:'draft:new',values:domain==='production'?{section:'tasks',label:'Coordination',status:'to_verify'}:{role:domain==='structure'?'truss':domain==='video'?'source':'input',label:'À confirmer',status:'to_verify'}}]};
 assert.equal(extractLiveBusinessProposals(wire(action),context).valid,true);
});
for(const [name,mutate] of [
 ['confirmation',(a:any)=>{a.rows[0].values.status='confirmed';}],
 ['review',(a:any)=>{a.rows[0].values.human_review='reviewed_with_reservations';}],
 ['capacity',(a:any)=>{a.rows[0].values.declared_capacity_kg=900;}],
 ['foreign endpoint',(a:any)=>{a.routes[0].destination_id='foreign';}],
 ['silent delete',(a:any)=>{a.remove=['in'];}],
 ['authority',(a:any)=>{a.approve=true;}],
 ['duplicate key',(a:any)=>{a.rows.push(a.rows[0]);}],
] as const)test('native proposal rejects '+name,()=>{const a=structuredClone(sound);mutate(a);assert.equal(extractLiveBusinessProposals(wire(a),context).valid,false);});
test('profile bounds, capabilities and unknown modes are not invented',()=>{
 const a=structuredClone(cue);a.cues[0].values.fixtures.f.dimmer=2;assert.equal(extractLiveBusinessProposals(wire(a),context).valid,false);
 assert.equal(extractLiveBusinessProposals(wire({...patch,command_type:'CHANGE_FIXTURE_MODE',target_object_id:'f',payload:{mode:'Invented'}}),context).valid,false);
 assert.equal(extractLiveBusinessProposals(wire({...patch,command_type:'MOVE_FIXTURE'}),context).valid,false);
});
test('same existing composer call produces native proposal; truncated provider output never does',async t=>{
 let incomplete=false,calls=0;t.mock.method(OpenAIResponsesEngine.prototype,'generate',async options=>{
  calls++;assert.equal(options.maxTokens,3200);assert.match(options.prompt,/simulation_only/);
  return {success:true,responseStatus:incomplete?'incomplete':'completed',incompleteReason:incomplete?'max_output_tokens':undefined,content:wire(cue)} as any;
 });
 const normal=await composeClaraResponseWithProposal('Prépare la conduite locale',createSession(),'fr',undefined,context);
 assert.equal(normal.generation.status,'completed');assert.ok(normal.liveProposals);
 incomplete=true;const partial=await composeClaraResponseWithProposal('Prépare la conduite locale',createSession(),'fr',undefined,context);
 assert.notEqual(partial.generation.status,'completed');assert.equal(partial.liveProposals,undefined);assert.equal(calls,2);
});
