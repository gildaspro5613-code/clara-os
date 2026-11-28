import test from 'node:test';
import assert from 'node:assert/strict';
import {extractLiveBusinessProposals,LIVE_PROPOSAL_MARKER} from '@/lib/brain/live-business-proposals';
import {composeClaraResponseWithProposal} from '@/lib/brain/response-composer';
import {OpenAIResponsesEngine} from '@/lib/connectors/internal/openai/responses/openai-responses-engine';
import {createSession} from '@/lib/core/session';
import {eligibleConnectorReadNames,nativeBuilderReadSelectionInstructions,selectAndExecuteNativeBuilderRead} from '@/lib/connectors/core/native-connector-builder-selection';
import {GitHubReadCapabilityDefinitions} from '@/lib/capabilities/github-read/capability';
import {toCapabilityTool} from '@/lib/capabilities/capability-tool-adapter';
import {nativeProposalInstructionsFor} from '@/lib/brain/live-native-proposals';

const context={schema:'clara.live.proposals.v1',projectId:'synthetic',preparationId:'prep',sessionId:'session',contextStamp:'a'.repeat(64),
 sourceRefs:['request'],stage:{},native:{
  computations:{lighting:{inputRevision:'revision',currentId:null,effect:'persist_calculation_and_draft'}},
  software_preparation:{qsys:{domain:'SYSTEM',mode:'offline_only',networkIO:false,operations:{control_get:{fields:['name'],required:['name']}}}},
 }};
const proposal=(action:unknown)=>({id:'operation',label:'Travail à valider',rationale:'Préparation native.',reservations:['Validation humaine nécessaire'],sourceRefs:['request'],action});
const wire=(action:unknown)=>'Nous pouvons préparer cette étape.\n'+LIVE_PROPOSAL_MARKER+JSON.stringify({proposals:[proposal(action)]});

test('typed native calculation is accepted only for a scoped offered engine',()=>{
 const result=extractLiveBusinessProposals(wire({kind:'project_computation',domain:'lighting'}),context);
 assert.equal(result.valid,true);assert.equal(result.envelope?.binding.sessionId,'session');
 for(const action of [{kind:'project_computation',domain:'structure'},
  {kind:'project_computation',domain:'sound'},
  {kind:'project_computation',domain:'lighting',force:true},
  {kind:'project_computation',domain:'lighting',approve:true}])
  assert.equal(extractLiveBusinessProposals(wire(action),context).valid,false);
});

test('protocol proposal is offline only and cannot invent an operation, host, resolved table or authority',()=>{
 const action={kind:'software_preparation',connector:'qsys',capability:'control_get',parameters:{name:'MainGain'}};
 assert.equal(extractLiveBusinessProposals(wire(action),context).valid,true);
 for(const changed of [{...action,capability:'execute'},
  {...action,connector:'unknown'}, {...action,parameters:{name:'MainGain',host:'host'}},
  {...action,parameters:{name:'MainGain',token:'FAKE'}},
  {...action,parameters:null}, {...action,parameters:{}}, {...action,approve:true}])
  assert.equal(extractLiveBusinessProposals(wire(changed),context).valid,false);
 const changed=structuredClone(context);changed.native.software_preparation.qsys.networkIO=true;
 assert.equal(extractLiveBusinessProposals(wire(action),changed).valid,false);
});

for(const locale of ['fr','en','es','de','it'] as const)test('one unchanged bounded composer call in '+locale,async t=>{
 let count=0;
 t.mock.method(OpenAIResponsesEngine.prototype,'generate',async (options)=>{
  count++;assert.equal(options.maxTokens,3200);assert.equal(options.outputProfile,'conversation');
  assert.match(options.prompt,/project_computation/);assert.match(options.prompt,/HORS LIGNE/);
  return {success:true,responseStatus:'completed' as const,content:wire({kind:'project_computation',domain:'lighting'})};
 });
 const result=await composeClaraResponseWithProposal('Préparons la lumière.',createSession(),locale,undefined,context);
 assert.equal(count,1);assert.equal(result.generation.status,'completed');
 assert.equal(result.liveProposals?.proposals[0].action && (result.liveProposals.proposals[0].action as any).domain,'lighting');
 assert.doesNotMatch(result.content,/CLARA_LIVE_PROPOSALS|project_computation/);
 assert.equal(result.physicalAction,undefined);
});

test('incomplete Live output preserves only natural text, never a partial internal proposal',async t=>{
 t.mock.method(OpenAIResponsesEngine.prototype,'generate',async()=>({success:true,responseStatus:'incomplete' as const,
  incompleteReason:'max_output_tokens' as const,content:wire({kind:'project_computation',domain:'lighting'})}));
 const result=await composeClaraResponseWithProposal('Préparons.',createSession(),'fr',undefined,context);
 assert.notEqual(result.generation.status,'completed');assert.equal(result.liveProposals,undefined);
 assert.ok(result.content.includes('Nous pouvons préparer cette étape.'));
 assert.doesNotMatch(result.content,/CLARA_LIVE_PROPOSALS|project_computation|"proposals"/);
});

test('Connector Builder supplies exact READ parameters, without any credential or identity input',()=>{
 const instructions=nativeBuilderReadSelectionInstructions(['github.file.read','brevo.list.read']);
 for(const field of ['owner','repo','path','ref','listId','limit'])assert.ok(instructions.includes('"'+field+'"'));
 assert.doesNotMatch(instructions,/"connectionId"|"token"|"workspaceId"|"accessToken"/);
 assert.ok(GitHubReadCapabilityDefinitions.every(cap=>cap.nativeReadInputSchema&&Object.values(cap.nativeReadInputSchema).every(p=>p.description)));
});

test('native Builder parameter hints do not change legacy tool contracts',()=>{
 for(const capability of GitHubReadCapabilityDefinitions)
  assert.deepEqual(toCapabilityTool(capability).parameters,{});
});

test('OS first rollout never advertises optional actions to an older Live snapshot',()=>{
 const old=nativeProposalInstructionsFor({});
 assert.doesNotMatch(old,/project_computation :|software_preparation :/);
 assert.match(old,/worksheet_update/);
 const current=nativeProposalInstructionsFor(context);
 assert.match(current,/project_computation :/);assert.match(current,/software_preparation :/);
});

test('a non-READ declaration is rejected before cognitive selection, with no provider call',async()=>{
 const authorized=[{provider:'brevo',capabilityId:'brevo.email.send',connectionId:'fake-not-a-secret',revision:1,catalogRevision:1}];
 let calls=0;
 assert.deepEqual(eligibleConnectorReadNames('Lis les données Brevo',authorized),[]);
 assert.equal(await selectAndExecuteNativeBuilderRead('Lis les données Brevo',authorized,{
  async select(){calls++;throw Error('UNEXPECTED_PROVIDER');},async execute(){calls++;throw Error('UNEXPECTED_WRITE');},
 }),null);
 assert.equal(calls,0);
});
