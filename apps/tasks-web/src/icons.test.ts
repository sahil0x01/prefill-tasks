import assert from "node:assert/strict";
import test from "node:test";
import { ICON_ART, ICON_SIZE } from "./icons-art.ts";

test("every icon is exactly 16x16 and uses only # and .", () => {
  for (const [name, rows] of Object.entries(ICON_ART)) {
    assert.equal(rows.length, ICON_SIZE, `${name} has ${rows.length} rows`);
    for (const row of rows) {
      assert.equal(row.length, ICON_SIZE, `${name}: "${row}" is ${row.length} wide`);
      assert.match(row, /^[#.]+$/, `${name}: "${row}"`);
    }
    assert.ok(rows.some((r) => r.includes("#")), `${name} is blank`);
  }
});
