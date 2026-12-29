import { chromium } from "playwright";
import assert from "node:assert/strict";
const base = "http://127.0.0.1:" + (process.env.TEST_PORT || 28770);
const state = async () => (await fetch(base + "/api/state")).json();
assert.equal((await state()).version, 0);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
});
try {
  const open = async (mobile) => {
    const p = await browser.newPage({
      viewport: { width: mobile ? 375 : 1280, height: 800 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    await p.goto(base);
    await enter(p);
    return p;
  };
  const enter = async (p) => {
    await p.click('[data-key="seat:19"]');
    await p.waitForSelector("#stage img");
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  };
  const progress = (p, n) =>
    p.waitForFunction(
      (value) => document.querySelector("progress").value === value,
      n,
    );
  const ready = (p) =>
    p.evaluate(() => document.querySelector("#stage img").decode());
  const saved = (p) =>
    p.waitForFunction(() =>
      /已儲存|已同步/.test(document.querySelector("#status").innerText),
    );
  const phone = await open(true);
  const desktop = await open(false);
  await ready(phone);
  await phone.waitForFunction(() => !!navigator.serviceWorker.controller);
  await phone.evaluate(async () => {
    const c = await caches.open("picker-v7-shell-1");
    for (let i = 0; i < 5; i++) await c.add("/media/p" + i + ".jpg");
  });
  await phone.click('[data-key="pin"]');
  await phone.click('[data-key="pin"]');
  await phone.locator("#stage img").click();
  await phone.locator("dialog img").evaluate((i) => i.decode());
  await phone.click("#close");
  await phone.context().setOffline(true);
  const client = await phone.context().newCDPSession(phone);
  const swipe = async (dir) => {
    await ready(phone);
    const box = await phone.locator("#stage img").boundingBox();
    for (const [type, dx] of [
      ["touchStart", 0],
      ["touchMove", 50],
      ["touchMove", 100],
      ["touchEnd", 0],
    ]) {
      await client.send("Input.dispatchTouchEvent", {
        type,
        touchPoints:
          type === "touchEnd"
            ? []
            : [
                {
                  x: box.x + box.width / 2 + dir * dx,
                  y: box.y + box.height / 2,
                },
              ],
      });
    }
  };
  await swipe(1);
  await progress(phone, 1);
  await swipe(-1);
  await progress(phone, 2);
  await phone.reload();
  await enter(phone);
  await progress(phone, 2);
  assert.equal((await state()).version, 0);
  await phone.context().setOffline(false);
  await saved(phone);
  await progress(desktop, 2);
  assert.deepEqual((await state()).rounds[0].votes["19"], {
    0: "yes",
    1: "no",
  });
  console.log("PASS swipe, offline queue, offline reload, other device");
  await phone.context().setOffline(true);
  await ready(phone);
  await phone.click('[data-key="no"]');
  await ready(desktop);
  await desktop.keyboard.press("ArrowRight");
  await saved(desktop);
  await phone.context().setOffline(false);
  await phone.getByText(/進度已在別處變更/).waitFor();
  assert.equal((await state()).rounds[0].votes["19"][2], "yes");
  console.log("PASS same seat conflict");
  let attempts = 0;
  await desktop.route("**/api/action", async (route) => {
    if (++attempts === 1) {
      await route.fetch();
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.abort();
    } else await route.continue();
  });
  for (let j = 0; j < 4; j++) {
    await ready(desktop);
    await desktop.keyboard.press("ArrowLeft");
  }
  await progress(desktop, 7);
  await saved(desktop);
  assert.equal((await state()).version, 7);
  assert.equal(attempts, 5);
  console.log("PASS delayed lost acknowledgement, four rapid votes, one retry");
} finally {
  await browser.close();
}
