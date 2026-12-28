import { test } from "node:test";
import assert from "node:assert/strict";
import { shortlist, nextKey, localStore } from "./store.js";
const keys = ["p0", "p1", "p2"];
test("prefer unreviewed photos to deferred photos and wrap around", () => {
  assert.equal(nextKey(keys, "p1", { p1: "yes", p2: "later" }), "p0");
  assert.equal(nextKey(keys, "p0", { p0: "no", p1: "yes", p2: "later" }), "p2");
});
test("exact and minimum thresholds differ", () => {
  const rows = {
    a: { p0: "yes", p1: "yes" },
    b: { p0: "yes", p1: "yes" },
    c: { p0: "yes", p1: "no" },
  };
  assert.deepEqual(shortlist(keys, rows, "exact"), [{ key: "p1", score: 2 }]);
  assert.equal(shortlist(keys, rows, "2").length, 2);
});
test("listener sees completed multi-key update", async () => {
  const db = localStore();
  let result;
  const stop = db.watch("a", (v) => {
    if (v) result = db.read("b");
  });
  await db.write({ a: 1, b: 2 });
  stop();
  assert.equal(await result, 2);
});
