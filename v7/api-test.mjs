import assert from "node:assert/strict";
const base = "http://127.0.0.1:28763/api/";
const post = (action, path = "action", auth = false) =>
  fetch(base + path, {
    method: "POST",
    headers: {
      Origin: base.slice(0, -5),
      "Content-Type": "application/json",
      ...(auth ? { Authorization: "Bearer " + process.env.TEST_SECRET } : {}),
    },
    body: JSON.stringify(action),
  });
const read = async () => (await fetch(base + "state")).json();
assert.equal((await read()).version, 0);
const vote = {
  type: "vote",
  seat: "19",
  round: 1,
  epoch: 0,
  rev: 0,
  i: 0,
  value: "yes",
  id: crypto.randomUUID(),
};
const other = { ...vote, id: crypto.randomUUID(), value: "no" };
const results = await Promise.all([post(vote), post(other)]);
assert.deepEqual(results.map((x) => x.status).sort(), [200, 409]);
const snapshot = await read();
assert.equal((await post(results[0].ok ? vote : other)).status, 200);
assert.equal((await post({})).status, 409);
assert.equal((await post(snapshot, "restore")).status, 403);
assert.equal((await post({ rounds: [] }, "restore", true)).status, 409);
assert.deepEqual(await read(), snapshot);
assert.equal(
  (await post({ ...vote, id: crypto.randomUUID(), i: 1, rev: 1 })).status,
  200,
);
assert.equal((await post(snapshot, "restore", true)).status, 200);
const restored = await read();
assert.deepEqual(restored.rounds, snapshot.rounds);
assert.equal(restored.epoch, 1);
assert.equal(
  (await post({ ...vote, id: crypto.randomUUID(), rev: 1 })).status,
  409,
);
const back = {
  ...vote,
  value: "back",
  rev: 1,
  epoch: 1,
  id: crypto.randomUUID(),
};
assert.equal((await post(back)).status, 200);
assert.equal((await post(await read(), "restore", true)).status, 409);
assert.equal(
  (await post({ ...vote, seat: "18", epoch: 1, id: crypto.randomUUID() }))
    .status,
  200,
);
const undone = await read();
assert.equal((await post(undone, "restore", true)).status, 200);
assert.equal((await read()).rounds[0].resume["19"], 0);
console.log(
  "PASS: concurrency, retries, blank writes, protected restore, old epoch",
);
