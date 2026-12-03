import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase-admin";
import { requireUser } from "@/lib/server/activityRequest";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const caller = await requireUser(request);
  if ("error" in caller) return caller.error;

  try {
    const db = getAdminDb();
    const profile = await db.doc(`users/${caller.uid}`).get();
    if (profile.data()?.access !== "admin") {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }

    const count = await db.collection("visitors").count().get();
    return NextResponse.json(
      { visitorsLifetime: count.data().count },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Unable to load lifetime visitor count", error);
    return NextResponse.json(
      { error: "Unable to load lifetime visitor count" },
      { status: 503 },
    );
  }
}
