import { missionMutationRequested } from "./orchestrator";
import {nativeContext} from "@/lib/native/scoped-context";
/**
 * ============================================
 * CLARA OS
 * Core Module
 * --------------------------------------------
 * File : clara.ts
 * Responsibility :
 * Main Clara runtime.
 * ============================================
 */

import { sameConversationScope } from "./conversation-context";
import { isLiveAdvice, isLiveProposalDraft } from "@/lib/brain/live-project-context";
import { Event } from "@/types";
import { EventType } from "@/types/event";

import { Runtime } from "@/lib/runtime/runtime";
import { RuntimeFactory } from "@/lib/runtime/runtime-factory";

import { ClaraState } from "./state";
import {
  ClaraSession,
  createSession,
} from "./session";
import { orchestrate } from "./orchestrator";
import {
  executeMissionTask,
  completeMissionTask,
  canExecuteAutonomously,
} from "@/modules/missions";
import { getCurrentMission } from "@/modules/missions/current-mission";
import { Journal } from "./journal";
import type { JournalEntry } from "./journal-entry";
import {
  loadSession,
  loadSessionOwningMission,
  saveSession,
} from "./store/session-store";
import { loadMission } from "@/modules/missions/mission-store";
import { writeCognitiveEntry } from "./journal-writer";
import { saveMission } from "@/modules/missions/mission-store";

export class Clara {

  public constructor(
    private readonly sessionKey: string = "default",
    private readonly workspaceId?: string,
  ) {}

  private session: ClaraSession = createSession();
  private runtime: Runtime | null = null;
  private readonly journal = new Journal();

  private async hydrateSession(event?: Event): Promise<void> {
    this.session = await loadSession(this.sessionKey);
    const previous=this.session.brainDashboard?.context.event;
    if(event?.context?.productId && previous && !sameConversationScope(previous,event))
      this.session=createSession();

    let persistedMission = this.session.mission
      ? await loadMission(this.session.mission.id)
      : null;

    if (!persistedMission && !this.sessionKey.startsWith("external:") && !nativeContext()) {
      const candidate=await getCurrentMission();
      const owner=candidate ? await loadSessionOwningMission(candidate.id) : null;
      persistedMission=owner?.key.startsWith("external:") ? null : candidate;
    }

    if (persistedMission) {
      const nextPendingTask = persistedMission.tasks.find(
        (task) => !task.completed,
      );

      if (
        (!event || missionMutationRequested(event)) &&
        persistedMission.status === "blocked" &&
        nextPendingTask &&
        !nextPendingTask.execution
      ) {
        persistedMission.status = "active";
        await saveMission(persistedMission);
      }

      this.session.mission = persistedMission;
    }
  }

  public async start(): Promise<ClaraSession> {
    await this.hydrateSession();
    this.session.state = ClaraState.STARTING;
    this.session.updatedAt = new Date();
    await saveSession(this.session, this.sessionKey);

    this.runtime = RuntimeFactory.create();
    console.log("[CLARA] start: runtime created");

    this.session.state = ClaraState.WORKING;
    this.session.updatedAt = new Date();
    await saveSession(this.session, this.sessionKey);
    return this.session;
  }

  public async stop(): Promise<void> {
    await this.hydrateSession();
    this.session.state = ClaraState.STOPPING;
    this.session.updatedAt = new Date();
    await saveSession(this.session, this.sessionKey);

    if (this.runtime) this.runtime.active = false;

    this.session.state = ClaraState.STOPPED;
    this.session.updatedAt = new Date();
    await saveSession(this.session, this.sessionKey);
  }

  public async processEvent(event: Event): Promise<ClaraSession> {
    await this.hydrateSession(event);
    if(event.context?.productId)this.session.user={firstName:null};

    this.session = await orchestrate(this.session, event);

    if (
      event.type === EventType.MISSION_RESUMED &&
      this.session.mission &&
      this.session.mission.status === "blocked"
    ) {
      const payload =
        typeof event.payload === "object" && event.payload !== null
          ? event.payload as { missionId?: unknown }
          : undefined;

      if (
        typeof payload?.missionId === "string" &&
        payload.missionId === this.session.mission.id
      ) {
        this.session.mission = {
          ...this.session.mission,
          status: "active",
          result: undefined,
        };
        await saveMission(this.session.mission);
      }
    }

    const MAX_AUTONOMOUS_TASKS_PER_EVENT = 10;
    let autonomousTasksExecuted = 0;

    while (
      this.session.mission && missionMutationRequested(event) && !isLiveAdvice(event) && !isLiveProposalDraft(event) &&
      autonomousTasksExecuted < MAX_AUTONOMOUS_TASKS_PER_EVENT
    ) {
      const nextPendingTask = this.session.mission.tasks.find(
        (task) => !task.completed,
      );

      if (!nextPendingTask) break;

      if (!nextPendingTask.execution) {
        if (this.session.mission.status !== "active") {
          this.session.mission = {
            ...this.session.mission,
            status: "active",
          };
          await saveMission(this.session.mission);
        }
        break;
      }

      if (!canExecuteAutonomously(nextPendingTask)) {
        this.session.mission = {
          ...this.session.mission,
          status: "blocked",
        };
        await saveMission(this.session.mission);
        break;
      }

      const missionBeforeExecution = this.session.mission;
      const result = await executeMissionTask(
        nextPendingTask,
        missionBeforeExecution,
        this.workspaceId,
      );

      this.session.mission = completeMissionTask(
        missionBeforeExecution,
        nextPendingTask.id,
        result,
      );

      if (this.session.mission) await saveMission(this.session.mission);
      autonomousTasksExecuted += 1;

      if (!result.success) break;
      if (!this.session.mission || this.session.mission.status === "completed") break;
    }

    if (this.session.state === ClaraState.STARTING) {
      this.session.state = ClaraState.WORKING;
    }

    this.session.updatedAt = new Date();
    await saveSession(this.session, this.sessionKey);

    if (this.session.recommendation) {
      await this.journal.addEntry(
        writeCognitiveEntry(this.session.recommendation),
      );
    }

    return this.session;
  }

  public async getJournal(): Promise<readonly JournalEntry[]> {
    return this.journal.getEntries();
  }

  public getState(): ClaraState {
    return this.session.state;
  }

  public getSession(): ClaraSession {
    return this.session;
  }

}
