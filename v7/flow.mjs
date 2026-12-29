import { chromium } from "playwright";
import assert from "node:assert/strict";
import { seats, groups, phase, ranking } from "./public/model.mjs";
import JSZip from "jszip";
import { readFile } from "node:fs/promises";
const errors = [];
const base = "http://127.0.0.1:" + (process.env.TEST_PORT || 28762);
const state = async () => (await fetch(base + "/api/state")).json();
assert.equal((await state()).version, 0, "Run against an empty local emulator");
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
});
try {
  const pages = await Promise.all(
    seats.map(async (s, j) => {
      const p = await browser.newPage({
        isMobile: j < 2,
        hasTouch: j < 2,
        viewport: { width: [375, 390, 1280][j], height: 820 },
      });
      p.setDefaultTimeout(90000);
      p.on("pageerror", (e) => errors.push(e.message));
      await p.goto(base);
      await p.click('[data-key="seat:' + s + '"]');
      await p.waitForSelector("#stage");
      return p;
    }),
  );
  const [a, b, c] = pages;
  const click = (p, k) => p.click('[data-key="' + k + '"]');
  const wait = (p, t) => p.getByText(t, { exact: false }).first().waitFor();
  const vote = async (p, n, offset = 0) =>
    p.evaluate(
      async ({ n, offset }) => {
        for (let j = 0; j < n; j++) {
          const k =
            offset === 0 && j === 0
              ? "later"
              : j < 6 || j % 4 >= offset + 1
                ? "yes"
                : "no";
          const el = document.querySelector("#choices");
          if (!el)
            throw Error(
              "no choices " + j + " " + document.body.innerText.slice(0, 170),
            );
          await document.querySelector("#stage").lastElementChild.decode();
          if (!el.isConnected) {
            j--;
            continue;
          }
          if (
            !document
              .querySelector("#stage")
              .lastElementChild.src.endsWith("/p" + j + ".jpg")
          )
            throw Error("Unexpected ballot index " + j);
          el.querySelector('[data-key="' + k + '"]').click();
          const until = Date.now() + 6000;
          while (el.isConnected) {
            if (Date.now() > until)
              throw Error(
                "stuck " + j + " " + document.body.innerText.slice(0, 180),
              );
            await new Promise((r) => setTimeout(r, 8));
          }
        }
      },
      { n, offset },
    );
  await a.evaluate(() => document.querySelector("#stage img").decode());
  await a.context().setOffline(true);
  await click(a, "yes");
  await wait(a, "離線待同步");
  await a.context().setOffline(false);
  await wait(a, "已儲存");
  await click(a, "back");
  await a.waitForFunction(() => document.querySelector("progress").value === 0);
  await Promise.all([vote(a, 215), vote(b, 215, 1), vote(c, 214, 2)]);
  await wait(a, "只剩這一張");
  await wait(b, "輪已完成");
  await click(a, "yes");
  await wait(a, "輪已完成");
  await click(c, "no");
  await Promise.all(pages.map((p) => wait(p, "共同喜好統計")));
  const initial = (await state()).rounds[0];
  assert.deepEqual(
    groups(initial).map((g) => g.length),
    [52, 52, 53, 58, 111, 215],
  );
  console.log(
    "215 x 3",
    groups(initial).map((g) => g.length),
  );
  await b.reload();
  await click(b, "seat:18");
  await wait(b, "共同喜好統計");
  for (const p of pages)
    assert(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
  for (const p of pages) p.on("dialog", (d) => d.accept());
  for (const k of ["next", "next", "final"]) {
    await click(a, "clear");
    for (let i = 0; i < 6; i++) await click(a, "toggle:" + i);
    await click(a, k);
    if (k === "final") break;
    await Promise.all(pages.map((p) => p.waitForSelector("#stage")));
    await Promise.all(pages.map((p) => vote(p, 6, 1)));
    await Promise.all(pages.map((p) => wait(p, "共同喜好統計")));
  }
  await Promise.all(pages.map((p) => wait(p, "選出最喜歡的")));
  await Promise.all(
    pages.map(async (p, j) => {
      for (const i of [0, 1, 2 + j]) await click(p, "toggle:" + i);
      if (!j) {
        await p.reload();
        await click(p, "seat:19");
        await p.waitForSelector('[data-key="confirm"]:enabled');
      }
      await click(p, "confirm");
    }),
  );
  await wait(a, "同票加選");
  await click(a, "toggle:3");
  await click(a, "confirm");
  await Promise.all(pages.map((p) => wait(p, "最後入選")));
  const dl = a.waitForEvent("download");
  await click(a, "export");
  assert.equal((await dl).suggestedFilename(), "拾頁決選.zip");
  const zip = await JSZip.loadAsync(await readFile(await (await dl).path()));
  const names = JSON.parse(await readFile("public/media/names.json"));
  for (const i of [0, 1, 3])
    assert(
      (await zip.file(names[i]).async("nodebuffer")).equals(
        await readFile("public/media/o" + i + ".jpg"),
      ),
    );
  assert.deepEqual(errors, []);
  const end = await state();
  assert.deepEqual(end.rounds[0], initial);
  assert.equal(end.rounds.length, 4);
  assert.deepEqual(ranking(end.rounds.at(-1)).best, [0, 1, 3]);
  console.log("PASS", end.version);
} finally {
  await browser.close();
}
