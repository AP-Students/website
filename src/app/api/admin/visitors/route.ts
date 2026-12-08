import { NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { requireUser } from "@/lib/server/activityRequest";

export const dynamic = "force-dynamic";

const TIME_ZONE = "America/Phoenix";
const HOUR_KEYS = Array.from({ length: 24 }, (_, hour) =>
  String(hour).padStart(2, "0"),
);

type StatsDoc = {
  visits?: unknown;
  uniqueVisitors?: unknown;
  visitsByHour?: unknown;
  uniqueVisitorsByHour?: unknown;
};

const dateKeyFromParts = (year: string, month: string, day: string) =>
  `${year}-${month}-${day}`;

function localParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "00";
  const year = value("year");
  const month = value("month");
  const day = value("day");
  return {
    dateKey: dateKeyFromParts(year, month, day),
    monthKey: `${year}-${month}`,
    hourKey: value("hour"),
  };
}

function dayKeyOffset(todayKey: string, offset: number) {
  const [year = 0, month = 1, day = 1] = todayKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + offset))
    .toISOString()
    .slice(0, 10);
}

function monthKeyOffset(todayMonthKey: string, offset: number) {
  const [year = 0, month = 1] = todayMonthKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1))
    .toISOString()
    .slice(0, 7);
}

function numberValue(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function hourValue(
  data: StatsDoc | undefined,
  field: "visitsByHour" | "uniqueVisitorsByHour",
  hourKey: string,
) {
  const values = data?.[field];
  if (!values || typeof values !== "object") return 0;
  return numberValue((values as Record<string, unknown>)[hourKey]);
}

function makeBuckets(
  keys: string[],
  documents: Map<string, StatsDoc>,
  label: (key: string) => string,
) {
  return keys.map((key) => {
    const data = documents.get(key);
    return {
      key,
      label: label(key),
      visits: numberValue(data?.visits),
      visitors: numberValue(data?.uniqueVisitors),
    };
  });
}

export async function GET(request: Request) {
  const caller = await requireUser(request);
  if ("error" in caller) return caller.error;

  try {
    const db = getAdminDb();
    const profile = await db.doc(`users/${caller.uid}`).get();
    if (profile.data()?.access !== "admin") {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }

    const now = new Date();
    const nowParts = localParts(now);
    const dailyKeys = Array.from({ length: 30 }, (_, index) =>
      dayKeyOffset(nowParts.dateKey, index - 29),
    );
    const monthlyKeys = Array.from({ length: 12 }, (_, index) =>
      monthKeyOffset(nowParts.monthKey, index - 11),
    );
    const dailyCollection = db.collection("visitorDailyStats");
    const monthlyCollection = db.collection("visitorMonthlyStats");
    const visitorCollection = db.collection("visitors");
    const firstDayStart = new Date(`${dailyKeys[0]}T00:00:00-07:00`);

    const [
      dailySnapshots,
      monthlySnapshots,
      lifetimeCount,
      thirtyDayCount,
      todayCount,
    ] = await Promise.all([
      db.getAll(...dailyKeys.map((key) => dailyCollection.doc(key))),
      db.getAll(...monthlyKeys.map((key) => monthlyCollection.doc(key))),
      visitorCollection.count().get(),
      visitorCollection
        .where("lastSeenAt", ">=", Timestamp.fromDate(firstDayStart))
        .count()
        .get(),
      visitorCollection
        .where("lastSeenDay", "==", nowParts.dateKey)
        .count()
        .get(),
    ]);

    const dailyDocuments = new Map<string, StatsDoc>();
    for (const snapshot of dailySnapshots) {
      if (snapshot.exists) {
        dailyDocuments.set(snapshot.id, snapshot.data() as StatsDoc);
      }
    }
    const monthlyDocuments = new Map<string, StatsDoc>();
    for (const snapshot of monthlySnapshots) {
      if (snapshot.exists) {
        monthlyDocuments.set(snapshot.id, snapshot.data() as StatsDoc);
      }
    }

    const hourDistribution = HOUR_KEYS.map((hourKey) => ({
      key: hourKey,
      label: `${hourKey}:00`,
      visits: dailyKeys.reduce(
        (sum, key) =>
          sum + hourValue(dailyDocuments.get(key), "visitsByHour", hourKey),
        0,
      ),
      visitors: dailyKeys.reduce(
        (sum, key) =>
          sum +
          hourValue(dailyDocuments.get(key), "uniqueVisitorsByHour", hourKey),
        0,
      ),
    }));

    const hourlyToday = HOUR_KEYS.map((hourKey) => ({
      key: hourKey,
      label: `${hourKey}:00`,
      visits: hourValue(
        dailyDocuments.get(nowParts.dateKey),
        "visitsByHour",
        hourKey,
      ),
      visitors: hourValue(
        dailyDocuments.get(nowParts.dateKey),
        "uniqueVisitorsByHour",
        hourKey,
      ),
    }));

    return NextResponse.json(
      {
        timezone: TIME_ZONE,
        generatedAt: now.toISOString(),
        totals: {
          visitorsLifetime: lifetimeCount.data().count,
          visits30Days: dailyKeys.reduce(
            (sum, key) => sum + numberValue(dailyDocuments.get(key)?.visits),
            0,
          ),
          visitors30Days: thirtyDayCount.data().count,
          visitorsToday: todayCount.data().count,
        },
        hourDistribution,
        daily: makeBuckets(dailyKeys, dailyDocuments, (key) => key.slice(8)),
        monthly: makeBuckets(monthlyKeys, monthlyDocuments, (key) => {
          const [year = 0, month = 1] = key.split("-").map(Number);
          return new Intl.DateTimeFormat("en-US", {
            month: "short",
            timeZone: "UTC",
          }).format(new Date(Date.UTC(year, month - 1, 1)));
        }),
        hourlyToday,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Unable to load visitor analytics", error);
    return NextResponse.json(
      { error: "Unable to load visitor analytics" },
      { status: 503 },
    );
  }
}
