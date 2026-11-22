/** Actual Clara.processEvent execution gate; downstream Brain/storage are stubs.
 * This proves absence of implicit tool execution, not cognitive reasoning. */
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {isLiveAdvice,isLiveProposalDraft} from '@/lib/brain/live-project-context';
import {createSession} from '@/lib/core/session';

for(const [kind,expected] of [['typed',0],['legacy-advice',0],['ordinary',1]] as const)test('actual Core execution gate: '+kind,async()=>{
 let executions=0,saves=0;
 const session=createSession();session.mission={id:'m',status:'active',tasks:[{id:'t',title:'Préparation',completed:false,execution:{autonomous:true}}]} as any;
 const modules:Record<string,unknown>={
  '@/lib/native/scoped-context':{nativeContext:()=>null},
  './orchestrator':{missionMutationRequested:()=>true,orchestrate:async()=>session},
  './conversation-context':{sameConversationScope:()=>true},
  '@/lib/brain/live-project-context':{isLiveAdvice,isLiveProposalDraft},
  '@/types/event':{EventType:{USER_MESSAGE:'USER_MESSAGE',MISSION_RESUMED:'MISSION_RESUMED'}},
  './session':{createSession:()=>session},'./state':{ClaraState:{STARTING:'starting',WORKING:'working'}},
  '@/lib/runtime/runtime-factory':{RuntimeFactory:{}},
  '@/modules/missions':{executeMissionTask:async()=>{executions++;return {success:false};},completeMissionTask:(_t:unknown,m:unknown)=>m,canExecuteAutonomously:()=>true},
  '@/modules/missions/current-mission':{getCurrentMission:async()=>null},
  './journal':{Journal:class{async addEntry(){}getEntries(){return [];}}},
  './journal-writer':{writeCognitiveEntry:()=>({})},
  './store/session-store':{loadSession:async()=>session,saveSession:async()=>{saves++;},loadSessionOwningMission:async()=>null},
  '@/modules/missions/mission-store':{loadMission:async()=>session.mission,saveMission:async()=>{}},
 };
 const source=readFileSync(new URL('../lib/core/clara.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports:Record<string,any>={};vm.runInNewContext(compiled,{exports,require:(name:string)=>{if(name in modules)return modules[name];throw Error('Unexpected runtime dependency '+name);},console,Date});
 const core=new exports.Clara('external:synthetic','w');
 const live=kind==='typed'?{proposalContext:{schema:'clara.live.proposals.v1'}}:kind==='legacy-advice'?{adviceOnly:true}:{};
 await core.processEvent({type:'USER_MESSAGE',context:{productId:'clara-live',workspaceId:'p',sessionId:'s'},payload:{message:'Prépare ce spectacle',context:{live}}});
 assert.equal(executions,expected);assert.equal(saves,1,'canonical session still saved');
});
