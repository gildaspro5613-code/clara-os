export type MissionScope = { workspaceId: string; clientId: string; projectId: string };
export type MissionIntent =
  | { action: "createMission"; title: string; objective: string }
  | { action: "selectMission"; missionId: string };

type Requester = (input: string, init?: RequestInit) => Promise<Response>;

async function command(request: Requester, body: Record<string, unknown>) {
  const response = await request("/api/native/runtime", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const result = await response.json() as { success?: boolean; code?: string; data?: { sessionId?: string }; mission?: { id?: string } };
  if (!response.ok || !result.success) throw new Error(result.code ?? "NATIVE_MISSION_UNAVAILABLE");
  return result;
}

/** Start a separate thread so an existing conversation is never rebound.
 * Keep the returned session id for a safe retry if the second request fails.
 */
export async function navigateMission(
  request: Requester, scope: MissionScope, intent: MissionIntent,
  sessionId: string | null, onSession: (id: string) => void, contactId?: string | null,
) {
  if (!scope.workspaceId || !scope.clientId || !scope.projectId) throw new Error("NATIVE_SCOPE_REQUIRED");
  let target = sessionId;
  if (!target) {
    const created = await command(request, { action: "createSession", workspaceId: scope.workspaceId, clientId: scope.clientId, projectId: scope.projectId });
    target = created.data?.sessionId ?? null;
    if (!target) throw new Error("NATIVE_SESSION_UNCONFIRMED");
    // Record the target before binding the contact so a lost response can be retried.
    onSession(target);
  }
  if (contactId) {
    await command(request, { action: "selectAcquisition", submissionId: contactId, expectedSessionId: target });
  }
  const result = await command(request, { ...intent, expectedSessionId: target });
  if (!result.mission?.id) throw new Error("NATIVE_MISSION_UNCONFIRMED");
  return result.mission.id;
}
