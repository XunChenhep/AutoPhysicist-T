import type { ResearchSession } from "../types.js";

type AutoResearchRun = {
  promise: Promise<ResearchSession>;
  lastHeartbeatAt: number;
  heartbeatTimer: ReturnType<typeof setInterval>;
};

export class AutoResearchRuntimeRegistry {
  private readonly activeRunsBySession = new Map<string, AutoResearchRun>();
  private readonly heartbeatIntervalMs = 15_000;

  get(sessionId: string): Promise<ResearchSession> | null {
    return this.activeRunsBySession.get(sessionId)?.promise ?? null;
  }

  getLastHeartbeatAt(sessionId: string): number | null {
    return this.activeRunsBySession.get(sessionId)?.lastHeartbeatAt ?? null;
  }

  isFresh(sessionId: string, staleAfterMs: number): boolean {
    const activeRun = this.activeRunsBySession.get(sessionId);
    if (!activeRun) {
      return false;
    }

    return Date.now() - activeRun.lastHeartbeatAt < staleAfterMs;
  }

  release(sessionId: string): void {
    const activeRun = this.activeRunsBySession.get(sessionId);
    if (activeRun) {
      clearInterval(activeRun.heartbeatTimer);
      this.activeRunsBySession.delete(sessionId);
    }
  }

  runExclusive(sessionId: string, runner: () => Promise<ResearchSession>): Promise<ResearchSession> {
    const existing = this.activeRunsBySession.get(sessionId);
    if (existing) {
      return existing.promise;
    }

    const activeRun: AutoResearchRun = {
      promise: Promise.resolve({} as ResearchSession),
      lastHeartbeatAt: Date.now(),
      heartbeatTimer: setInterval(() => {
        const current = this.activeRunsBySession.get(sessionId);
        if (current === activeRun) {
          current.lastHeartbeatAt = Date.now();
        }
      }, this.heartbeatIntervalMs),
    };

    activeRun.promise = (async () => {
      try {
        return await runner();
      } finally {
        if (this.activeRunsBySession.get(sessionId) === activeRun) {
          clearInterval(activeRun.heartbeatTimer);
          this.activeRunsBySession.delete(sessionId);
        }
      }
    })();

    this.activeRunsBySession.set(sessionId, activeRun);
    return activeRun.promise;
  }
}
