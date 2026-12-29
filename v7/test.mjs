import test from "node:test";
import assert from "node:assert/strict";
import { apply, init, phase, seats, groups, ranking } from "./public/model.mjs";
import fs from "node:fs";
const make = (b, s, type, data) => ({
  seat: s,
  type,
  round: b.rounds.length,
  rev: b.rounds.at(-1).rev[s],
  version: b.version,
  epoch: b.epoch,
  ...data,
});
function filled() {
  const b = init();
  for (const s of seats)
    for (const i of b.rounds[0].pool)
      apply(
        b,
        make(b, s, "vote", {
          i,
          value: i % 4 > seats.indexOf(s) ? "yes" : "no",
        }),
      );
  return b;
}
test("state transitions, defer, stale and empty writes", () => {
  const b = init(),
    r = b.rounds[0],
    s = "19";
  assert.equal(phase(r, s), "start");
  const a = make(b, s, "vote", { i: 0, value: "later" });
  apply(b, a);
  assert.throws(() => apply(b, a));
  assert.throws(() => apply(b, {}));
  for (let i = 1; i < 215; i++)
    apply(b, make(b, s, "vote", { i, value: "yes" }));
  assert.equal(phase(r, s), "later");
  apply(b, make(b, s, "vote", { i: 0, value: "no" }));
  assert.equal(phase(r, s), "waiting");
  apply(b, make(b, s, "vote", { i: 0, value: "back" }));
  assert.equal(phase(r, s), "voting");
});
test("all categories and race creating next round", () => {
  const b = filled();
  assert.deepEqual(
    groups(b.rounds[0]).map((x) => x.length),
    [54, 54, 54, 53, 107, 215],
  );
  for (const items of [[], [1, 2], [1, 2, 2], [1, 2, 900]])
    assert.throws(() => apply(b, make(b, "19", "next", { items })));
  const a = make(b, "19", "next", { items: [1, 2, 3] });
  apply(b, a);
  assert.throws(() => apply(b, a));
  assert.equal(b.rounds.length, 2);
});
test("cutoff tie requires explicit selection", () => {
  const b = filled();
  apply(b, make(b, "19", "final", { items: [1, 2, 3, 4, 5] }));
  assert.throws(() => apply(b, make(b, "19", "submit", { items: [1, 1, 2] })));
  seats.forEach((s, i) =>
    apply(b, make(b, s, "submit", { items: [1, 2, 3 + i] })),
  );
  assert.equal(phase(b.rounds[1], "19"), "tie");
  assert.throws(() => apply(b, make(b, "18", "tie", { items: [4] })));
  apply(b, make(b, "19", "tie", { items: [5] }));
  assert.deepEqual(ranking(b.rounds[1]).best, [1, 2, 5]);
});
test("public source scan", () => {
  for (const name of [
    "index.html",
    "ui.mjs",
    "model.mjs",
    "style.css",
    "sw.js",
    "jszip.min.js",
  ])
    assert.doesNotMatch(
      fs.readFileSync("public/" + name, "utf8"),
      /github_pat_|ghp_|service_role|RESTORE_SECRET|Authorization:/,
    );
});

test("reserve round 50 for final and allow a three-way unanimous result", () => {
  const b = filled();
  while (b.rounds.length < 49) {
    apply(b, make(b, "19", "next", { items: [1, 2, 3] }));
    for (const s of seats)
      for (const i of [1, 2, 3])
        apply(b, make(b, s, "vote", { i, value: "yes" }));
  }
  assert.throws(() => apply(b, make(b, "19", "next", { items: [1, 2, 3] })));
  apply(b, make(b, "19", "final", { items: [1, 2, 3] }));
  for (const s of seats) apply(b, make(b, s, "submit", { items: [1, 2, 3] }));
  assert.equal(phase(b.rounds.at(-1), "19"), "done");
});
