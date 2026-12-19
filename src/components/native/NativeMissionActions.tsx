"use client";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { navigateMission, type MissionScope, type MissionIntent } from "@/lib/native/mission-navigation";

type Runtime = { success?: boolean; data?: MissionScope & {sessionId?:string}; permissions?: { write?: boolean }; missions?: {id:string;title:string}[];
  session?: { mission?:unknown; conversation?:unknown[]; brainDashboard?:unknown; recommendation?:unknown; sources?:unknown[]; documentReferences?:unknown[]; historyOnly?:boolean; acquisitionSubmissionId?:string|null } };

export default function NativeMissionActions() {
  const t = useTranslations("ui");
  const [scope,setScope] = useState<MissionScope|null>(null);
  const [missions,setMissions] = useState<{id:string;title:string}[]>([]);
  const [contactSession,setContactSession] = useState<string|null>(null);
  const [contactId,setContactId] = useState<string|null>(null);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [title,setTitle] = useState("");
  const [objective,setObjective] = useState("");
  const [missionId,setMissionId] = useState("");
  const [error,setError] = useState("");
  const [opened,setOpened] = useState("");
  const retry = useRef<{sessionId:string; intent:string}|null>(null);
  const inFlight = useRef(false);

  useEffect(()=>{
    let live=true;
    void fetch("/api/native/runtime",{cache:"no-store"}).then(async response=>{
      const body=await response.json() as Runtime;
      if (!live) return;
      if(response.ok && body.success && body.permissions?.write && body.data) {
        setScope({workspaceId:body.data.workspaceId,clientId:body.data.clientId,projectId:body.data.projectId}); setMissions(body.missions??[]);
        const session=body.session;
        setContactId(session?.acquisitionSubmissionId??null);
        if(body.data.sessionId && session?.acquisitionSubmissionId && !session.mission && !session.historyOnly &&
          !session.conversation?.length && !session.brainDashboard && !session.recommendation &&
          !session.sources?.length && !session.documentReferences?.length) setContactSession(body.data.sessionId);
      }
    }).catch(()=>{}).finally(()=>{if(live)setLoading(false);});
    return()=>{live=false;};
  },[]);

  async function submit(intent: MissionIntent) {
    if(!scope || inFlight.current) return;
    inFlight.current=true; setBusy(true); setError(""); setOpened("");
    const key=JSON.stringify(intent);
    const previous=retry.current?.intent===key ? retry.current.sessionId : contactSession;
    try {
      const id=await navigateMission(fetch,scope,intent,previous,sessionId=>{retry.current={sessionId,intent:key};},contactId);
      retry.current=null;
      setOpened(id);
      // Reload the server-rendered mission list and open only the confirmed ID.
      window.location.assign("/missions?view="+Date.now()+"#mission-"+encodeURIComponent(id));
    } catch (failure) {
      const code=failure instanceof Error?failure.message:"";
      if(code==="NATIVE_EXPLICIT_CONTACT_SELECTION_REQUIRED")
        setError("Cette mission est liée à un contact. Sélectionnez ce contact dans le contexte Clara avant de l’ouvrir.");
      else if(code==="NATIVE_SESSION_SELECTION_CHANGED")
        setError("La session sélectionnée a changé dans un autre onglet. Rechargez la page avant de continuer.");
      else
        setError("La mission n’a pas été confirmée. Réessayez avec les mêmes informations pour reprendre la session préparée. Si le problème persiste, rechargez la page.");
    } finally {inFlight.current=false;setBusy(false);}
  }
  const input="rounded-lg border border-white/20 bg-slate-900 px-3 py-2 text-white";
  const button="rounded-lg border border-cyan-300/30 bg-cyan-400/10 px-4 py-2 text-cyan-100 disabled:opacity-50";
  return <section id="mission-actions" className="mb-8 rounded-2xl border border-white/15 p-5">
    <h2 className="text-xl font-medium">{t("uiNewMission")}</h2>
    {loading ? <p role="status">{t("nativePendingSelection")}</p> : !scope ?
      <p role="status" className="mt-3">Sélectionnez un espace, un client et un projet autorisés dans le sélecteur de contexte. Les droits d’écriture sont nécessaires pour créer ou ouvrir une mission.</p> :
      <>
        <form className="mt-4 grid gap-3" onSubmit={e=>{e.preventDefault();if(title.trim()&&objective.trim())void submit({action:"createMission",title:title.trim(),objective:objective.trim()});}}>
          <label className="grid gap-1">{t("nativeMissionTitle")}<input className={input} required maxLength={160} value={title} onChange={e=>setTitle(e.target.value)}/></label>
          <label className="grid gap-1">{t("nativeMissionObjective")}<textarea className={input} required maxLength={4000} value={objective} onChange={e=>setObjective(e.target.value)}/></label>
          <button className={button} disabled={busy||!title.trim()||!objective.trim()}>{t("nativeCreateMission")}</button>
        </form>
        {missions.length>0&&<div className="mt-6 grid gap-3">
          <label className="grid gap-1">{t("nativeMissionSelection")}<select aria-label={t("nativeMissionSelection")} className={input} value={missionId} onChange={e=>setMissionId(e.target.value)}>
            <option value="">{t("choose")}</option>{missions.map(m=><option key={m.id} value={m.id}>{m.title}</option>)}
          </select></label>
          <button type="button" className={button} disabled={busy||!missionId} onClick={()=>void submit({action:"selectMission",missionId})}>{t("nativeOpenMission")}</button>
        </div>}
      </>}
    {error&&<p role="alert" className="mt-3 text-amber-200">{error}</p>}
    {opened&&<p role="status">{t("nativeOpenMission")}</p>}
  </section>;
}
