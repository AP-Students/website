import assert from "node:assert/strict";
import { test } from "node:test";
import { canViewPorting } from "../src/lib/portingVisibility.ts";

void test("explicitly published local porting subjects can be browsed signed out", () => {
  assert.equal(canViewPorting(undefined, true, true), true);
  assert.equal(canViewPorting("student", true, true), true);
});

void test("local publication does not grant hosted access or expose unpublished local subjects", () => {
  for (const access of [undefined, "student", "banned"]) {
    assert.equal(canViewPorting(access, true, false), false);
    assert.equal(canViewPorting(access, false, true), false);
    assert.equal(canViewPorting(access, undefined, true), false);
  }
});

void test("staff retain access to private porting subjects in either environment", () => {
  for (const access of ["admin", "member", "grader"]) {
    assert.equal(canViewPorting(access, false, true), true);
    assert.equal(canViewPorting(access, false, false), true);
  }
});
