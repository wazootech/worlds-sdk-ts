/**
 * Long local run of the model-based test against the in-memory store:
 *
 *   bun run test:fuzz [--runs 10000] [--seed 42] [--path "3:1:0"]
 *
 * Defaults to 2000 runs and a random seed. On a disagreement it prints the
 * shrunk sequence with the seed and path that replay it, and exits 1. Not part
 * of CI, which runs the small seeded test in model-fuzz.test.ts. A backend
 * runs the same thing with its own `candidate` factory.
 */
import process from "node:process";
import { createMemoryWorldsSdk } from "@/memory/create-memory-sdk.ts";
import {
  formatModelFuzzReport,
  runModelFuzz,
} from "@/testing/model-fuzz/mod.ts";

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function integer(name: string): number | undefined {
  const text = option(name);
  if (text === undefined) return undefined;
  const value = Number(text);
  if (!Number.isInteger(value)) throw new Error(`--${name} needs an integer`);
  return value;
}

const report = await runModelFuzz({
  candidate: () => createMemoryWorldsSdk(),
  runs: integer("runs") ?? 2000,
  seed: integer("seed"),
  path: option("path"),
});
console.log(formatModelFuzzReport(report));
if (!report.ok) process.exit(1);
