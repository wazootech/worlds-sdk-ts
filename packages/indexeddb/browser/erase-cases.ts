/** The cases where tabs erase while others write. */
import type { BrowserContext, Page } from "playwright-core";
import type { WorldsTests } from "./page.ts";

/** BrowserCases are checks by title. Each returns what went wrong. */
export type BrowserCases = Record<
  string,
  (context: BrowserContext) => Promise<string[]>
>;

/** eraseCases are the erase checks, over run.ts's way to open a tab and run a step in it. */
export const eraseCases = (
  openTab: (context: BrowserContext) => Promise<Page>,
  call: (
    page: Page,
    step: keyof WorldsTests,
    ...args: unknown[]
  ) => Promise<string[]>,
): BrowserCases => ({
  "tabs that erase while others write leave nothing of an erased fact": async (
    context,
  ) => {
    const tabs = [];
    for (let i = 0; i < 4; i++) tabs.push(await openTab(context));
    const [first] = tabs;
    await call(first!, "storeDoomed", "erase");
    const steps = ["writeIndexed", "writeIndexed", "eraseOften", "eraseOften"];
    const problems = await Promise.all(
      tabs.map((tab, i) =>
        call(tab, steps[i] as keyof WorldsTests, "erase", 70 + i),
      ),
    );
    const fresh = await openTab(context);
    await Promise.all(tabs.map((tab) => tab.close()));
    return [...problems.flat(), ...(await call(fresh, "checkErased", "erase"))];
  },

  "a tab closed while it erases leaves every fact whole or gone": async (
    context,
  ) => {
    const [eraser, reader] = [await openTab(context), await openTab(context)];
    await call(reader, "storeDoomed", "half");
    await call(reader, "writeIndexed", "half", 90);
    const erasing = call(eraser, "eraseOften", "half", 91).catch(() => []);
    await Promise.race([erasing, reader.waitForTimeout(40)]);
    await eraser.close();
    await erasing;
    return await call(reader, "checkWhole", "half");
  },
});
