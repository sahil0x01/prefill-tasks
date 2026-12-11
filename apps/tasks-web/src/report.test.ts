import assert from "node:assert/strict";
import { test } from "node:test";
import { reportingOn, routeOf } from "./report.ts";

test("routes lose their ids and queries", () => {
  assert.equal(routeOf("/api/records/3f2a1b4c-0000-4000-8000-000000000001?x=1"), "/api/records/:id");
  assert.equal(routeOf("/api/blobs/3F2A1B4C-0000-4000-8000-000000000001/commit"), "/api/blobs/:id/commit");
  assert.equal(routeOf("/api/me"), "/api/me");
});

test("reporting is off without a DSN", () => {
  assert.equal(reportingOn, false);
});
