import { PENDING_TIMEOUT_MS } from "../constants.js";

interface PendingRollEntry {
  rollKey: string;
  userId: string;
  actorId: string | null;
  ts: number;
}

export interface PendingRollStore {
  set(rollKey: string, userId?: string | null, actorId?: string | null): void;
  peek(userId?: string | null, actorId?: string | null): string | null;
  clear(rollKey: string | null | undefined, userId?: string | null, actorId?: string | null): void;
  clearForActor(userId?: string | null, actorId?: string | null): void;
}

const TIMEOUT_MS: number = PENDING_TIMEOUT_MS;
const MAX_ENTRIES: number = 20;

function currentUserId(): string { return game.user?.id ?? "_"; }

function compositeKey(uid: string, actorId: string | null, rollKey: string): string {
  return `${uid}|${actorId || "*"}|${rollKey}`;
}

/** Create an isolated pending store; skills, saves, and ability checks each own one instance. */
export function createPendingRollStore(): PendingRollStore {
  const pending: Map<string, PendingRollEntry> = new Map();

  function pruneExpired(): void {
    const now = Date.now();
    for (const [key, entry] of pending) {
      if (now - entry.ts > TIMEOUT_MS) pending.delete(key);
    }
  }

  function enforceLimit(): void {
    while (pending.size > MAX_ENTRIES) {
      const oldest = pending.keys().next().value;
      if (oldest !== undefined) pending.delete(oldest);
    }
  }

  function latestKeyFor(uid: string, actorId: string | null): string | null {
    let latestKey: string | null = null;
    let latestTs = 0;
    for (const [key, entry] of pending) {
      if (uid && entry.userId !== uid) continue;
      if (actorId && entry.actorId && entry.actorId !== actorId) continue;
      if (entry.ts >= latestTs) { latestKey = key; latestTs = entry.ts; }
    }
    return latestKey;
  }

  return {
    set(rollKey, userId = null, actorId = null) {
      if (!rollKey) return;
      const uid = userId || currentUserId();
      const key = compositeKey(uid, actorId, rollKey);
      pruneExpired();
      pending.set(key, { rollKey, userId: uid, actorId: actorId || null, ts: Date.now() });
      enforceLimit();
      setTimeout(() => {
        const entry = pending.get(key);
        if (entry && Date.now() - entry.ts >= TIMEOUT_MS) pending.delete(key);
      }, TIMEOUT_MS + 50);
    },

    peek(userId = null, actorId = null) {
      pruneExpired();
      if (pending.size === 0) return null;
      const latestKey = latestKeyFor(userId || currentUserId(), actorId);
      return latestKey ? pending.get(latestKey)?.rollKey ?? null : null;
    },

    clear(rollKey, userId = null, actorId = null) {
      const uid = userId || currentUserId();
      if (rollKey) {
        const exact = compositeKey(uid, actorId, rollKey);
        if (pending.has(exact)) { pending.delete(exact); return; }
        if (actorId) {
          // With a known actor only its own or an actor-less entry is cleared; another actor's roll expires on its own.
          pending.delete(compositeKey(uid, null, rollKey));
          return;
        }
        for (const [key, entry] of pending) {
          if (entry.userId === uid && entry.rollKey === rollKey) { pending.delete(key); return; }
        }
        return;
      }
      const latestKey = latestKeyFor(uid, actorId);
      if (latestKey) pending.delete(latestKey);
    },

    clearForActor(userId = null, actorId = null) {
      const uid = userId || currentUserId();
      for (const [key, entry] of pending) {
        if (entry.userId !== uid) continue;
        if (actorId && entry.actorId && entry.actorId !== actorId) continue;
        pending.delete(key);
      }
    }
  };
}
