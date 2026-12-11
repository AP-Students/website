import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";

export const runtime = "nodejs";

type VisitRequest = {
  visitorId?: unknown;
  sessionId?: unknown;
};

const ID_PATTERN = /^[a-zA-Z0-9-]{16,64}$/;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 120;
const RATE_LIMIT_MAX_CLIENTS = 10_000;
const visitRateLimits = new Map<string, { count: number; resetAt: number }>();

const BOT_USER_AGENT =
  /bot\b|crawler|spider|slurp|headless|curl\/|wget\/|python-requests|httpclient|scrapy|facebookexternalhit|preview|monitoring|uptime/i;

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

function getClientKey(request: Request): string | null {
  const ip =
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim();
  return ip ? hash(ip) : null;
}

function isRateLimited(clientKey: string, now: number): boolean {
  let entry = visitRateLimits.get(clientKey);
  if (!entry || entry.resetAt <= now) {
    if (visitRateLimits.size >= RATE_LIMIT_MAX_CLIENTS) {
      for (const [key, value] of visitRateLimits) {
        if (value.resetAt <= now || visitRateLimits.size >= RATE_LIMIT_MAX_CLIENTS) {
          visitRateLimits.delete(key);
        }
      }
    }
    entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    visitRateLimits.set(clientKey, entry);
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_MAX_REQUESTS;
}

function isAlreadyRecorded(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  const code = error.code;
  return code === 6 || code === "already-exists";
}

export async function POST(request: Request) {
  if (BOT_USER_AGENT.test(request.headers.get("user-agent") ?? "")) {
    return NextResponse.json({ recorded: false, skipped: true });
  }

  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return NextResponse.json(
      { error: "Invalid request origin" },
      { status: 403 },
    );
  }

  if (!request.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json({ error: "Expected JSON" }, { status: 415 });
  }

  const clientKey = getClientKey(request);
  if (clientKey && isRateLimited(clientKey, Date.now())) {
    return NextResponse.json(
      { error: "Too many visit requests" },
      { status: 429, headers: { "Retry-After": "60" } },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return NextResponse.json(
      { error: "Invalid visit payload" },
      { status: 400 },
    );
  }
  const body = payload as VisitRequest;
  const visitorId = body.visitorId;
  const sessionId = body.sessionId;

  if (
    typeof visitorId !== "string" ||
    typeof sessionId !== "string" ||
    !ID_PATTERN.test(visitorId) ||
    !ID_PATTERN.test(sessionId)
  ) {
    return NextResponse.json(
      { error: "Invalid visit identifiers" },
      { status: 400 },
    );
  }

  try {
    const db = getAdminDb();
    const visitorKey = hash(visitorId);
    const sessionRef = db.collection("visitorSessions").doc(hash(sessionId));
    const visitorRef = db.collection("visitors").doc(visitorKey);
    const now = new Date();
    const startedAt = Timestamp.fromDate(now);
    const dateParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Phoenix",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const part = (type: string) =>
      dateParts.find((item) => item.type === type)?.value ?? "00";
    const year = part("year");
    const month = part("month");
    const day = part("day");
    const hour = part("hour");
    const dayKey = `${year}-${month}-${day}`;
    const monthKey = `${year}-${month}`;
    const dailyStatsRef = db.collection("visitorDailyStats").doc(dayKey);
    const monthlyStatsRef = db.collection("visitorMonthlyStats").doc(monthKey);

    const recorded = await db.runTransaction(async (transaction) => {
      const [sessionSnapshot, visitorSnapshot] = await Promise.all([
        transaction.get(sessionRef),
        transaction.get(visitorRef),
      ]);

      if (sessionSnapshot.exists) return false;

      const visitorData = visitorSnapshot.data();
      const isFirstSeen = !visitorSnapshot.exists;
      const isNewDay = visitorData?.lastSeenDay !== dayKey;
      const seenHoursToday: string[] =
        !isNewDay && Array.isArray(visitorData?.seenHoursToday)
          ? visitorData.seenHoursToday.filter(
              (value): value is string => typeof value === "string",
            )
          : [];
      const isNewHour = !seenHoursToday.includes(hour);
      const updatedHours = isNewHour
        ? [...seenHoursToday, hour]
        : seenHoursToday;
      const isNewMonth = visitorData?.lastSeenMonth !== monthKey;

      transaction.create(sessionRef, {
        visitorKey,
        startedAt,
        receivedAt: FieldValue.serverTimestamp(),
        schemaVersion: 1,
      });
      transaction.set(
        visitorRef,
        {
          ...(isFirstSeen ? { firstSeenAt: startedAt } : {}),
          lastSeenAt: startedAt,
          lastSeenDay: dayKey,
          seenHoursToday: updatedHours,
          lastSeenMonth: monthKey,
          schemaVersion: 1,
        },
        { merge: true },
      );

      transaction.set(
        dailyStatsRef,
        {
          dayKey,
          visits: FieldValue.increment(1),
          visitsByHour: { [hour]: FieldValue.increment(1) },
          ...(isNewDay ? { uniqueVisitors: FieldValue.increment(1) } : {}),
          ...(isNewHour
            ? {
                uniqueVisitorsByHour: {
                  [hour]: FieldValue.increment(1),
                },
              }
            : {}),
        },
        { merge: true },
      );
      transaction.set(
        monthlyStatsRef,
        {
          monthKey,
          visits: FieldValue.increment(1),
          ...(isNewMonth ? { uniqueVisitors: FieldValue.increment(1) } : {}),
        },
        { merge: true },
      );

      return true;
    });

    return NextResponse.json(
      { recorded, ...(recorded ? {} : { duplicate: true }) },
      { status: recorded ? 201 : 200 },
    );
  } catch (error) {
    if (isAlreadyRecorded(error)) {
      return NextResponse.json({ recorded: false, duplicate: true });
    }

    console.error("Unable to record visitor session", error);
    return NextResponse.json(
      { error: "Unable to record visit" },
      { status: 503 },
    );
  }
}
