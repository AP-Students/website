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

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

function isAlreadyRecorded(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  const code = error.code;
  return code === 6 || code === "already-exists";
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  if (!request.headers.get("content-type")?.includes("application/json")) {
    return NextResponse.json({ error: "Expected JSON" }, { status: 415 });
  }

  let body: VisitRequest;
  try {
    body = (await request.json()) as VisitRequest;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (
    typeof body.visitorId !== "string" ||
    typeof body.sessionId !== "string" ||
    !ID_PATTERN.test(body.visitorId) ||
    !ID_PATTERN.test(body.sessionId)
  ) {
    return NextResponse.json({ error: "Invalid visit identifiers" }, { status: 400 });
  }

  const db = getAdminDb();
  const sessionRef = db.collection("visitorSessions").doc(hash(body.sessionId));

  try {
    await sessionRef.create({
      visitorKey: hash(body.visitorId),
      startedAt: Timestamp.now(),
      receivedAt: FieldValue.serverTimestamp(),
      schemaVersion: 1,
    });
    return NextResponse.json({ recorded: true }, { status: 201 });
  } catch (error) {
    if (isAlreadyRecorded(error)) {
      return NextResponse.json({ recorded: false, duplicate: true });
    }

    console.error("Unable to record visitor session", error);
    return NextResponse.json({ error: "Unable to record visit" }, { status: 503 });
  }
}
