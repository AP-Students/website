"use client";

import { useEffect } from "react";

const VISITOR_ID_KEY = "fivehive:visitor-id";
const SESSION_KEY = "fivehive:visit-session";
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;
const ACTIVITY_PERSIST_INTERVAL_MS = 15 * 1000;

type StoredSession = {
  sessionId: string;
  startedAt: number;
  lastActivityAt: number;
};

function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function getOrCreateVisitorId(): string {
  try {
    const existing = window.localStorage.getItem(VISITOR_ID_KEY);
    if (existing) return existing;

    const visitorId = createId();
    window.localStorage.setItem(VISITOR_ID_KEY, visitorId);
    return visitorId;
  } catch {
    // Tracking remains optional if browser storage is disabled.
    return createId();
  }
}

function readSession(): StoredSession | null {
  try {
    const value = window.localStorage.getItem(SESSION_KEY);
    if (!value) return null;

    const session = JSON.parse(value) as Partial<StoredSession>;
    if (
      typeof session.sessionId !== "string" ||
      typeof session.startedAt !== "number" ||
      typeof session.lastActivityAt !== "number"
    ) {
      return null;
    }

    return session as StoredSession;
  } catch {
    return null;
  }
}

function saveSession(session: StoredSession): boolean {
  try {
    const storedSession = readSession();
    if (
      storedSession &&
      ((storedSession.sessionId !== session.sessionId &&
        session.startedAt - storedSession.lastActivityAt <
          SESSION_TIMEOUT_MS) ||
        (storedSession.sessionId === session.sessionId &&
          storedSession.lastActivityAt > session.lastActivityAt))
    ) {
      return false;
    }

    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    return true;
  } catch {
    // Tracking remains optional if browser storage is disabled.
    return true;
  }
}

export default function VisitTracker() {
  useEffect(() => {
    const visitorId = getOrCreateVisitorId();
    let session = readSession();
    let lastPersistedAt = 0;

    const startSession = (now: number) => {
      const newSession: StoredSession = {
        sessionId: createId(),
        startedAt: now,
        lastActivityAt: now,
      };
      lastPersistedAt = now;
      if (!saveSession(newSession)) {
        session = readSession() ?? session;
        return;
      }
      session = newSession;

      void fetch("/api/visits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visitorId, sessionId: newSession.sessionId }),
        credentials: "same-origin",
        keepalive: true,
      }).catch(() => {
        // Visitor tracking must not interrupt or delay site navigation.
      });
    };

    const recordActivity = () => {
      const now = Date.now();
      const storedSession = readSession();
      if (
        storedSession &&
        (!session ||
          storedSession.lastActivityAt >= session.lastActivityAt ||
          storedSession.startedAt > session.startedAt)
      ) {
        session = storedSession;
      }

      const isExpired =
        !session ||
        now < session.lastActivityAt ||
        now - session.lastActivityAt >= SESSION_TIMEOUT_MS;

      if (isExpired) {
        startSession(now);
        return;
      }

      const activeSession = session;
      if (!activeSession) return;

      activeSession.lastActivityAt = now;
      if (now - lastPersistedAt >= ACTIVITY_PERSIST_INTERVAL_MS) {
        saveSession(activeSession);
        lastPersistedAt = now;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        recordActivity();
      } else {
        const storedSession = readSession();
        if (
          storedSession &&
          (!session ||
            storedSession.lastActivityAt >= session.lastActivityAt ||
            storedSession.startedAt > session.startedAt)
        ) {
          session = storedSession;
        }
        if (session) {
          // Persist the last real activity timestamp. Becoming hidden during a
          // tab switch or reload is not activity and must not reset the idle
          // timeout.
          saveSession(session);
        }
      }
    };

    window.addEventListener("pointerdown", recordActivity, { passive: true });
    window.addEventListener("keydown", recordActivity);
    window.addEventListener("scroll", recordActivity, { passive: true });
    window.addEventListener("touchstart", recordActivity, { passive: true });
    document.addEventListener("visibilitychange", handleVisibilityChange);

    // The initial page load starts a session when none exists or it has expired.
    recordActivity();

    return () => {
      window.removeEventListener("pointerdown", recordActivity);
      window.removeEventListener("keydown", recordActivity);
      window.removeEventListener("scroll", recordActivity);
      window.removeEventListener("touchstart", recordActivity);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  return null;
}
