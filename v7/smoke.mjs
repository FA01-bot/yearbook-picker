import assert from "node:assert/strict";
import { seats, ids } from "./public/model.mjs";
const site = new URL(process.argv[2]);
assert(site.protocol === "https:" || site.hostname === "127.0.0.1");
async function get(path) {
  const res = await fetch(new URL(path, site), {
    signal: AbortSignal.timeout(20000),
    redirect: "error",
  });
  assert.equal(res.status, 200, path);
  return res;
}
assert.match(await (await get("/")).text(), /ui.mjs/);
const state = await (await get("/api/state")).json();
assert.deepEqual(state.rounds[0].pool, ids);
for (const s of seats) assert(Number.isInteger(state.rounds.at(-1).rev[s]));
const names = await (await get("/media/names.json")).json();
assert.equal(new Set(names).size, 215);
for (const i of [0, 107, 214])
  for (const kind of "tpo") {
    const res = await get("/media/" + kind + i + ".jpg");
    assert.equal(res.headers.get("content-type").split(";")[0], "image/jpeg");
    const bytes = new Uint8Array(await res.arrayBuffer());
    assert.equal(bytes[0], 255);
    assert.equal(bytes[1], 216);
  }
console.log("PASS read-only smoke", state.version);
