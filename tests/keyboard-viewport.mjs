import assert from "node:assert/strict";
import { expect } from "@playwright/test";

// Model the parts of keyboard motion absent in Playwright. Only system
// measurements change. Check the actual frame and editor, not CSS variables.
export async function checkKeyboardViewport(page, editor) {
  const draft = await editor.inputValue();
  const frame = page.locator(".workspace:visible").first();
  const measure = () =>
    frame.evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return { top, bottom, scroll: scrollY };
    });
  const original = { top: 0, bottom: 956, scroll: 0 };
  await expect.poll(measure).toEqual(original);

  const verify = async (top) => {
    const bottom = top + 540;
    await expect.poll(measure).toEqual({ top, bottom, scroll: 0 });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue(draft);
    await expect(page.locator(".mobile-tabs:visible")).toHaveCount(0);
    const box = await editor.boundingBox();
    const gap = bottom - box.y - box.height;
    assert(box.y >= top && gap >= 0 && gap < 64, JSON.stringify({ top, bottom, box }));
    assert(
      await editor.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el;
      }),
    );
  };
  const dismiss = async () => {
    await editor.blur();
    await page.evaluate(() => {
      for (const key of ["height", "offsetTop", "pageTop"]) delete visualViewport[key];
      document.body.style.removeProperty("height");
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await expect.poll(measure).toEqual(original);
    await expect(page.locator(".mobile-tabs:visible")).toHaveCount(1);
    await expect(editor).toHaveValue(draft);
  };

  // The keyboard pans the visual page, but offsetTop can lag behind pageTop.
  await editor.tap();
  await page.evaluate(() => {
    const set = (key, value) =>
      Object.defineProperty(visualViewport, key, { configurable: true, value });
    set("height", 540);
    set("offsetTop", 0);
    set("pageTop", 416);
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await verify(416);
  await dismiss();

  // Reopening can shrink innerHeight too. Keep the layout viewport as the
  // reference and recover even when the only notification was focusin.
  const restoreHeight = await editor.evaluateHandle(async (el) => {
    const previous = Object.getOwnPropertyDescriptor(window, "innerHeight");
    el.focus();
    await new Promise(requestAnimationFrame);
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 540 });
    Object.defineProperty(visualViewport, "height", { configurable: true, value: 540 });
    Object.defineProperty(visualViewport, "offsetTop", { configurable: true, value: 200 });
    Object.defineProperty(visualViewport, "pageTop", { configurable: true, value: 200 });
    return () => {
      if (previous) Object.defineProperty(window, "innerHeight", previous);
      else delete window.innerHeight;
    };
  });
  await verify(200);
  await restoreHeight.evaluate((restore) => restore());
  await restoreHeight.dispose();
  await dismiss();

  // A late native scroll of the document is separate from a valid pan.
  await editor.tap();
  await page.evaluate(() => {
    Object.defineProperty(visualViewport, "height", { configurable: true, value: 540 });
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await verify(0);
  const shift = await page.evaluate(() => {
    document.body.style.height = "calc(100% + 416px)";
    document.documentElement.scrollTop = 416;
    return scrollY;
  });
  assert.equal(shift, 416);
  await verify(0);
  await dismiss();
  console.log(
    "Repeated keyboard, delayed pan, document scroll, editor hit target and draft passed",
  );
}
