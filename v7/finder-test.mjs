import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROME || undefined,
});
try {
  const base = "http://127.0.0.1:" + (process.env.TEST_PORT || 28782);
  const state = async () => (await fetch(base + "/api/state")).json();
  assert.equal((await state()).version, 0);
  for (const [seat, width] of [
    ["19", 360],
    ["18", 1280],
  ]) {
    const p = await browser.newPage({ viewport: { width, height: 820 } });
    await p.goto(base);
    const click = (k) => p.click('[data-key="' + k + '"]');
    const ready = async () => {
      await p.locator("#stage img").evaluate((i) => i.decode());
    };
    await click("seat:" + seat);
    await ready();
    assert.equal(
      await p
        .locator('[data-key="blank"], [data-key="defer"], [data-key="backup"]')
        .count(),
      0,
    );
    assert.equal(await p.locator("#scope").isVisible(), false);
    const styles = await p
      .locator(".trio > div:has(progress)")
      .evaluateAll((els) => els.map((el) => getComputedStyle(el).font));
    assert.equal(styles.length, 3);
    assert.equal(new Set(styles).size, 1);
    await click("no");
    await p.waitForFunction(() =>
      document.querySelector("#status").innerText.includes("已儲存"),
    );
    await p.click("#finder summary");
    await p.selectOption("#scope", "no");
    assert.equal(await p.locator("#jump option").count(), 2);
    await p.selectOption("#jump", "0");
    await ready();
    assert.equal((await state()).rounds[0].votes[seat][0], "no");
    await click("yes");
    await p.waitForFunction(() =>
      document.querySelector("#status").innerText.includes("已儲存"),
    );
    assert.equal((await state()).rounds[0].votes[seat][0], "yes");
    assert.equal(
      await p.locator(".current progress").evaluate((e) => e.value),
      1,
    );
    await p.click("#finder summary");
    await p.selectOption("#scope", "no");
    assert(await p.locator("#jump").isDisabled());
    console.log(
      "PASS filter, change vote, stable count, empty group and styles",
      width,
    );
  }
} finally {
  await browser.close();
}
