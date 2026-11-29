import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanupFor,
  firstName,
  REMOVED_FIELDS,
} from "./dashboard-cleanup-fields.mjs";

void test("a profile written before the change loses its private fields", () => {
  assert.deepEqual(
    cleanupFor({
      uid: "student",
      isPublic: true,
      displayName: "Jane Doe",
      xp: 40,
      longestStreak: 3,
      lastActiveDay: "2026-11-20",
      timeZone: "America/New_York",
    }),
    { displayName: "Jane", remove: REMOVED_FIELDS },
  );
});

void test("a profile that is already clean is left alone", () => {
  assert.equal(cleanupFor({ uid: "s", displayName: "Jane", xp: 40 }), null);
  assert.equal(cleanupFor(undefined), null);
});

void test("only the fields that are present are removed", () => {
  assert.deepEqual(cleanupFor({ displayName: "Jane", timeZone: "UTC" }), {
    displayName: "Jane",
    remove: ["timeZone"],
  });
  assert.deepEqual(cleanupFor({ displayName: "Mary Ann Lee" }), {
    displayName: "Mary",
    remove: [],
  });
});

void test("the first name follows the same rule as new profiles", () => {
  assert.equal(firstName("  Jane   Doe "), "Jane");
  assert.equal(firstName("Student"), "Student");
  assert.equal(firstName(""), "Student");
  assert.equal(firstName("   "), "Student");
  assert.equal(firstName(undefined), "Student");
  assert.equal(firstName("😀 Smile"), "😀");
});
