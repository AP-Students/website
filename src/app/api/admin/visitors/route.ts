import { NextResponse } from "next/server";
import { Timestamp } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase-admin";
import { requireUser } from "@/lib/server/activityRequest";

export const dynamic = "force-dynamic";

const TIME_ZONE = "America/Phoenix";

type Bucket = {
  key: string;
  visits: number;
  visitorKeys: Set<string>;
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
  const hour = value("hour");
  return {
    dateKey: dateKeyFromParts(year, month, day),
    monthKey: `${year}-${month}`,
    hourKey: hour,
  };
}

function dayKeyOffset(todayKey: string, offset: number) {
  const [year = 0, month = 1, day = 1] = todayKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + offset));
  return date.toISOString().slice(0, 10);
}

function monthKeyOffset(todayMonthKey: string, offset: number) {
  const [year = 0, month = 1] = todayMonthKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return date.toISOString().slice(0, 7);
}

function makeBuckets(keys: string[]): Map<string, Bucket> {
  return new Map(
    keys.map((key) => [key, { key, visits: 0, visitorKeys: new Set() }]),
  );
}

function serializeBuckets(
  buckets: Map<string, Bucket>,
  label: (key: string) => string,
) {
  return [...buckets.values()].map((bucket) => ({
    key: bucket.key,
    label: label(bucket.key),
    visits: bucket.visits,
    visitors: bucket.visitorKeys.size,
  }));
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
    const dailyBuckets = makeBuckets(dailyKeys);
    const monthlyBuckets = makeBuckets(monthlyKeys);
    const hourKeys = Array.from({ length: 24 }, (_, hour) =>
      String(hour).padStart(2, "0"),
    );
    const hourDistribution = makeBuckets(hourKeys);
    const hourlyToday = makeBuckets(hourKeys);
    const todayVisitors = new Set<string>();
    const visitors30Days = new Set<string>();
    const visitorsLifetime = new Set<string>();
    let visits30Days = 0;

    // Distinct lifetime visitors require reading all recorded session keys;
    // the report's charts below still fill only their requested time ranges.
    const snapshot = await db.collection("visitorSessions").get();

    for (const document of snapshot.docs) {
      const data = document.data();
      if (
        !(data.startedAt instanceof Timestamp) ||
        typeof data.visitorKey !== "string"
      )
        continue;

      const visitorKey = data.visitorKey;
      visitorsLifetime.add(visitorKey);
      const parts = localParts(data.startedAt.toDate());
      const daily = dailyBuckets.get(parts.dateKey);
      const monthly = monthlyBuckets.get(parts.monthKey);
      const hour = hourDistribution.get(parts.hourKey);

      if (daily) {
        daily.visits += 1;
        daily.visitorKeys.add(visitorKey);
      }
      if (monthly) {
        monthly.visits += 1;
        monthly.visitorKeys.add(visitorKey);
      }
      if (hour && daily) {
        hour.visits += 1;
        hour.visitorKeys.add(visitorKey);
      }
      if (parts.dateKey === nowParts.dateKey) {
        const currentHour = hourlyToday.get(parts.hourKey);
        if (currentHour) {
          currentHour.visits += 1;
          currentHour.visitorKeys.add(visitorKey);
        }
        todayVisitors.add(visitorKey);
      }
      if (daily) {
        visits30Days += 1;
        visitors30Days.add(visitorKey);
      }
    }

    return NextResponse.json(
      {
        timezone: TIME_ZONE,
        generatedAt: now.toISOString(),
        totals: {
          visitorsLifetime: visitorsLifetime.size,
          visits30Days,
          visitors30Days: visitors30Days.size,
          visitorsToday: todayVisitors.size,
        },
        hourDistribution: serializeBuckets(
          hourDistribution,
          (key) => `${key}:00`,
        ),
        daily: serializeBuckets(dailyBuckets, (key) => key.slice(8)),
        monthly: serializeBuckets(monthlyBuckets, (key) => {
          const [year = 0, month = 1] = key.split("-").map(Number);
          return new Intl.DateTimeFormat("en-US", {
            month: "short",
            timeZone: "UTC",
          }).format(new Date(Date.UTC(year, month - 1, 1)));
        }),
        hourlyToday: serializeBuckets(hourlyToday, (key) => `${key}:00`),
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
