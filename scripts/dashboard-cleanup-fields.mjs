// Strips fields that public profiles no longer publish from profiles written
// before that change: the name becomes the first name, and longestStreak,
// lastActiveDay and timeZone are deleted. users/ and userStats/ are untouched.
//
// Dry run:  node scripts/dashboard-cleanup-fields.mjs
// Apply:    node scripts/dashboard-cleanup-fields.mjs --write
//
// Uses the app's FIREBASE_ADMIN_* credentials, or the emulator when
// FIRESTORE_EMULATOR_HOST is set.


export const REMOVED_FIELDS = ["longestStreak", "lastActiveDay", "timeZone"];

/**
 * The first name.the first word of the trimmed name, or "Student" when there is none.
 * @param {unknown} displayName
 */
export const firstName = (displayName) =>
  (typeof displayName === "string" ? displayName.trim() : "").split(/\s+/)[0] ||
  "Student";

/**
 * What to change on one profile, or null when it is already clean.
 * @param {Record<string, unknown> | undefined} data
 * @returns {{ displayName: string, remove: string[] } | null}
 */
export function cleanupFor(data) {
  if (!data) return null;
  const displayName = firstName(data.displayName);
  const remove = REMOVED_FIELDS.filter((field) => field in data);
  if (remove.length === 0 && displayName === data.displayName) return null;
  return { displayName, remove };
}

async function main() {
  const write = process.argv.includes("--write");
  const { initializeApp, cert, applicationDefault } = await import(
    "firebase-admin/app"
  );
  const { getFirestore, FieldValue } = await import("firebase-admin/firestore");

  const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  const projectId =
    process.env.FIREBASE_ADMIN_PROJECT_ID ?? process.env.GCLOUD_PROJECT;
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(
    /\\n/g,
    "\n",
  );
  const app = initializeApp(
    emulator
      ? { projectId }
      : {
          projectId,
          credential:
            projectId && clientEmail && privateKey
              ? cert({ projectId, clientEmail, privateKey })
              : applicationDefault(),
        },
  );
  const db = getFirestore(app);
  console.log(
    `${write ? "WRITING" : "Dry run"} against ${emulator ? `the emulator (${process.env.FIRESTORE_EMULATOR_HOST})` : "production"}, project ${projectId ?? "(default)"}`,
  );

  const snapshot = await db.collection("profiles").get();
  const updates = [];
  for (const doc of snapshot.docs) {
    const change = cleanupFor(doc.data());
    if (change) updates.push({ ref: doc.ref, change });
  }

  console.log(`${snapshot.size} profiles; ${updates.length} to clean`);
  for (const { ref, change } of updates.slice(0, 10))
    console.log(
      `  ${ref.path} -> "${change.displayName}"${change.remove.length ? `, removing ${change.remove.join(", ")}` : ""}`,
    );
  if (!write) {
    console.log("Dry run only. Run again with --write to apply.");
    return;
  }
  for (let i = 0; i < updates.length; i += 400) {
    const batch = db.batch();
    for (const { ref, change } of updates.slice(i, i + 400))
      batch.update(ref, {
        displayName: change.displayName,
        ...Object.fromEntries(
          change.remove.map((field) => [field, FieldValue.delete()]),
        ),
      });
    await batch.commit();
  }
  console.log(`Cleaned ${updates.length} profiles.`);
}

if (process.argv[1]?.endsWith("dashboard-cleanup-fields.mjs")) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
