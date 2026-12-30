import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import { BilledConnection } from "@/cloudflare/rdfjs-store/billed-connection-test-helper.ts";
import { fixture, type Layout } from "./fixture.ts";
import { reads } from "./reads.ts";

const file = new URL("./baseline.tsv", import.meta.url);
const lines = ["database\tread\tqueries\trows_read"];

async function measure(layout: Layout) {
  const d1 = await createTestD1();
  try {
    const connection = new BilledConnection(d1.database);
    const store = await fixture(connection, layout);
    await reads(store, async (name, expected, run) => {
      connection.queries = connection.rowsRead = 0;
      assert.equal(await run(), expected, `${layout} / ${name}`);
      assert.ok(
        Number.isSafeInteger(connection.rowsRead),
        "Missing D1 rows_read",
      );
      lines.push(
        [layout, name, connection.queries, connection.rowsRead].join("\t"),
      );
    });
  } finally {
    await d1.dispose();
  }
}

for (const layout of ["standalone", "shared", "indexed"] as const)
  await measure(layout);
const current = lines.join("\n") + "\n";
if (process.argv.includes("--update")) {
  await writeFile(file, current);
  console.log("Updated D1 scorecard. Review the changes in baseline.tsv.");
} else {
  const baseline = await readFile(file, "utf8");
  const expected = baseline.trimEnd().split(/\r?\n/);
  const removed = expected.filter((line) => !lines.includes(line));
  const added = lines.filter((line) => !expected.includes(line));
  if (added.length || removed.length) {
    console.error(lines[0]);
    for (const line of removed) console.error("- " + line);
    for (const line of added) console.error("+ " + line);
    throw new Error(
      "D1 costs changed. Run bun run d1:update and review the diff.",
    );
  }
  console.log(`D1 scorecard passed (${lines.length - 1} reads).`);
}
