import test from "node:test";
import assert from "node:assert/strict";
import { navigateMission } from "../lib/native/mission-navigation.ts";

const scope={workspaceId:"workspace",clientId:"client",projectId:"project",sessionId:"old"};
const intent={action:"createMission",title:"Lecture",objective:"Lire un document autorisé"};
function mock(replies){
  const calls=[];
  const request=async (url,init)=>{
    assert.equal(url,"/api/native/runtime");
    const body=JSON.parse(init.body); calls.push(body);
    const next=replies.shift();
    if(next instanceof Error)throw next;
    return Response.json(next.body,{status:next.status??200});
  };
  return {request,calls};
}
test("creation uses a separate session and binds the mission to it",async()=>{
  const {request,calls}=mock([
    {body:{success:true,data:{sessionId:"native:new-session"}}},
    {body:{success:true,mission:{id:"native:mission"}}}
  ]);
  let saved;
  const id=await navigateMission(request,scope,intent,null,id=>saved=id);
  assert.equal(id,"native:mission");
  assert.equal(saved,"native:new-session");
  assert.deepEqual(calls,[
    {action:"createSession",workspaceId:"workspace",clientId:"client",projectId:"project"},
    {...intent,expectedSessionId:"native:new-session"}
  ]);
});
test("retry uses the prepared session without creating another",async()=>{
  const {request,calls}=mock([{body:{success:true,mission:{id:"native:mission"}}}]);
  await navigateMission(request,scope,intent,"native:prepared",()=>assert.fail());
  assert.deepEqual(calls,[{...intent,expectedSessionId:"native:prepared"}]);
});
test("selection preserves server rejection",async()=>{
  const {request,calls}=mock([
    {body:{success:true,data:{sessionId:"native:new-session"}}},
    {status:409,body:{success:false,code:"NATIVE_EXPLICIT_CONTACT_SELECTION_REQUIRED"}}
  ]);
  await assert.rejects(navigateMission(request,scope,{action:"selectMission",missionId:"native:existing"},null,()=>{}),/NATIVE_EXPLICIT_CONTACT_SELECTION_REQUIRED/);
  assert.equal(calls.length,2);
});
test("no action without complete scope",async()=>{
  await assert.rejects(navigateMission(()=>assert.fail(),{...scope,projectId:""},intent,null,()=>{}),/NATIVE_SCOPE_REQUIRED/);
});
test("no mission creation when session creation fails",async()=>{
  const {request,calls}=mock([{status:403,body:{success:false,code:"NATIVE_SCOPE_DENIED"}}]);
  await assert.rejects(navigateMission(request,scope,intent,null,()=>assert.fail()),/NATIVE_SCOPE_DENIED/);
  assert.equal(calls.length,1);
});
test("lost mission response preserves the session for retry",async()=>{
  const {request}=mock([{body:{success:true,data:{sessionId:"native:new-session"}}},new Error("network")]);
  let saved=null;
  await assert.rejects(navigateMission(request,scope,intent,null,id=>saved=id),/network/);
  assert.equal(saved,"native:new-session");
});

test("binds the selected authorized contact before creating or selecting",async()=>{
  for(const action of [intent,{action:"selectMission",missionId:"native:existing"}]){
    const {request,calls}=mock([
      {body:{success:true,data:{sessionId:"native:new-session"}}},
      {body:{success:true}},
      {body:{success:true,mission:{id:"native:mission"}}}
    ]);
    await navigateMission(request,scope,action,null,()=>{},"prospect-a");
    assert.deepEqual(calls,[
      {action:"createSession",workspaceId:"workspace",clientId:"client",projectId:"project"},
      {action:"selectAcquisition",submissionId:"prospect-a",expectedSessionId:"native:new-session"},
      {...action,expectedSessionId:"native:new-session"}
    ]);
  }
});
test("contact binding failure prevents mission action and preserves retry target",async()=>{
  const {request,calls}=mock([
    {body:{success:true,data:{sessionId:"native:new-session"}}},
    {status:403,body:{success:false,code:"NATIVE_ACQUISITION_DENIED"}}
  ]);
  let target;
  await assert.rejects(navigateMission(request,scope,intent,null,id=>target=id,"prospect-a"),/NATIVE_ACQUISITION_DENIED/);
  assert.equal(target,"native:new-session");
  assert.equal(calls.length,2);
});
test("reuses an empty contact session and checks binding on retry",async()=>{
  const {request,calls}=mock([
    {body:{success:true}},
    {body:{success:true,mission:{id:"native:mission"}}}
  ]);
  await navigateMission(request,scope,intent,"native:prepared",()=>{},"prospect-a");
  assert.deepEqual(calls,[
    {action:"selectAcquisition",submissionId:"prospect-a",expectedSessionId:"native:prepared"},
    {...intent,expectedSessionId:"native:prepared"}
  ]);
});
