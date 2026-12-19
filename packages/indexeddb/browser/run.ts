/**
 * Runs the IndexedDB store in real browsers, with real tabs. fake-indexeddb,
 * which the other tests use, has no tabs, no disk and no browser's own timing.
 *
 *   bun run test:browser                  your installed Chrome
 *   bun run test:browser chromium webkit  browsers Playwright installed
 */
import {
  type BrowserContext,
  chromium,
  firefox,
  type Page,
  webkit,
} from "playwright-core";
import type { WorldsTests } from "./page.ts";

const launchers = {
  chrome: () => chromium.launch({ channel: "chrome" }),
  chromium: () => chromium.launch(),
  firefox: () => firefox.launch(),
  webkit: () => webkit.launch(),
};

/** BrowserName is a browser this script can start. */
type BrowserName = keyof typeof launchers;

const built = await Bun.build({
  entrypoints: [`${import.meta.dir}/page.ts`],
  target: "browser",
});
if (!built.success) throw new AggregateError(built.logs, "build failed");
const script = await built.outputs[0]!.text();

const server = Bun.serve({
  port: 0,
  fetch: (request) =>
    new URL(request.url).pathname === "/page.js"
      ? new Response(script, { headers: { "content-type": "text/javascript" } })
      : new Response('<script type="module" src="/page.js"></script>', {
          headers: { "content-type": "text/html" },
        }),
});

/** openTab opens a tab with the test code loaded. */
async function openTab(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto(server.url.href);
  await page.waitForFunction(() => "worldsTests" in globalThis);
  return page;
}

/** call runs one step in a tab. */
async function call(
  page: Page,
  step: keyof WorldsTests,
  ...args: unknown[]
): Promise<string[]> {
  return await page.evaluate(
    ([name, rest]) => {
      const { worldsTests } = globalThis as unknown as {
        worldsTests: Record<string, (...a: unknown[]) => Promise<string[]>>;
      };
      return worldsTests[name]!(...rest);
    },
    [step, args] as const,
  );
}

/** cases are the checks, each in a fresh browser profile. They return what went wrong. */
const cases: Record<string, (context: BrowserContext) => Promise<string[]>> = {
  "passes the provenance and history suites": async (context) =>
    await call(await openTab(context), "suites"),

  "several connections in one tab keep one true history": async (context) =>
    await call(await openTab(context), "connections", "connections"),

  "several tabs keep one true history, also after a reload": async (
    context,
  ) => {
    const tabs = [];
    for (let i = 0; i < 3; i++) tabs.push(await openTab(context));
    const [first] = tabs;
    await call(first!, "startHistory", "tabs");
    await Promise.all(tabs.map((tab, i) => call(tab, "write", "tabs", 50 + i)));
    const before = await call(first!, "historyAgrees", "tabs");
    const fresh = await openTab(context);
    await Promise.all(tabs.map((tab) => tab.close()));
    return [...before, ...(await call(fresh, "historyAgrees", "tabs"))];
  },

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

  "a tab closed while it writes leaves the database whole": async (context) => {
    const [writer, reader] = [await openTab(context), await openTab(context)];
    await call(reader, "startHistory", "closed");
    const writing = call(writer, "write", "closed", 7).catch(() => []);
    await Promise.race([writing, reader.waitForTimeout(40)]);
    await writer.close();
    await writing;
    return await call(reader, "historyAgrees", "closed");
  },

  "an open tab does not block a later release's upgrade": async (context) => {
    const [old, next] = [await openTab(context), await openTab(context)];
    await call(old, "importFact", "upgrade", "kept");
    return await call(next, "openNewer", "upgrade");
  },
};

const names = process.argv.slice(2);
let failed = 0;
for (const name of (names.length ? names : ["chrome"]) as BrowserName[]) {
  const browser = await launchers[name]();
  console.log(`${name} ${browser.version()}`);
  for (const [title, run] of Object.entries(cases)) {
    const context = await browser.newContext();
    const problems = await run(context).catch((error: unknown) => [
      String(error),
    ]);
    await context.close();
    if (problems.length) failed++;
    console.log(`  ${problems.length ? "FAIL" : "ok  "} ${title}`);
    for (const problem of problems.slice(0, 5))
      console.log(`       ${problem}`);
  }
  await browser.close();
}
await server.stop(true);
process.exit(failed ? 1 : 0);
