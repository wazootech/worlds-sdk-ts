// Loads every export of the installed package, runs package-scenario.mjs on a
// D1 stand-in, and prints what it saw as one line of JSON. check-package.ts runs
// this same file on Node.js, Bun and Deno and compares the lines.
//
// Usage: <runtime> package-probe.mjs <package specifier> <subpath,subpath,…>
import { deepStrictEqual } from "node:assert/strict";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { createVectorize, readWorld, writeWorld } from "./scenario.mjs";

/** createDatabase is the part of a D1 binding this package uses, over node:sqlite. */
function createDatabase() {
  const sqlite = new DatabaseSync(":memory:");
  const prepare = (sql, values = []) => ({
    bind: (...bound) => prepare(sql, bound),
    all: async () => ({ results: sqlite.prepare(sql).all(...values) }),
    first: async () => sqlite.prepare(sql).get(...values) ?? null,
    run: async () => {
      sqlite.prepare(sql).run(...values);
      return { success: true };
    },
  });
  return {
    prepare,
    exec: async (sql) => sqlite.exec(sql),
    // D1 runs a batch as one transaction.
    batch: async (statements) => {
      const results = [];
      sqlite.exec("BEGIN");
      try {
        for (const statement of statements) results.push(await statement.all());
        sqlite.exec("COMMIT");
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
      return results;
    },
  };
}

const [base, subpaths] = process.argv.slice(2);
const exports = {};
for (const subpath of subpaths.split(",")) {
  const module = await import(base + subpath.slice(1));
  exports[subpath] = Object.keys(module).sort();
}

const module = await import(base);
const database = createDatabase();
const vectorize = createVectorize();
await writeWorld(module, database, vectorize);
const world = await readWorld(module, database, vectorize);
// A failed vector write is only logged, so this makes it a failure.
deepStrictEqual(
  [world.search.mode, world.vectors.length, world.size],
  ["hybrid", 2, 9],
);
console.log(JSON.stringify({ exports, ...world }));
