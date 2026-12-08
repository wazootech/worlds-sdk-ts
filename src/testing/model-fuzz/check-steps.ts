import type { WorldsSdkInterface } from "@/client/client.ts";
import { diffQuads } from "./canonical-quads.ts";
import {
  readQuery,
  requestFor,
  runOperation,
  storedQuads,
} from "./run-operation.ts";
import { writeQuery } from "./write-sparql.ts";
import { ModelState } from "./model-state.ts";
import type { ModelStep } from "./model-types.ts";

/** ModelFuzzSide names who disagreed: the backend under test, or the reference. */
export type ModelFuzzSide = "candidate" | "reference";

/**
 * ModelFuzzFailure is one disagreement. A "candidate" failure points at the
 * backend under test; a "reference" failure means the reference disagrees with
 * the model, so either the reference or the model is wrong.
 */
export class ModelFuzzFailure extends Error {
  constructor(
    readonly side: ModelFuzzSide,
    message: string,
  ) {
    super(`[${side}] ${message}`);
    this.name = "ModelFuzzFailure";
  }
}

/** ModelFuzzStats counts what one run saw. */
export interface ModelFuzzStats {
  cases: number;
  steps: number;
  /** expectedErrors counts operations both stores rightly refused. */
  expectedErrors: number;
  /** queryErrors counts queries both stores refused alike. */
  queryErrors: number;
  /** excluded counts cases skipped by an exclusion, by its reason. */
  excluded: Map<string, number>;
}

/** newModelFuzzStats starts empty counters. */
export function newModelFuzzStats(): ModelFuzzStats {
  return {
    cases: 0,
    steps: 0,
    expectedErrors: 0,
    queryErrors: 0,
    excluded: new Map(),
  };
}

async function attempt<T>(run: () => Promise<T>): Promise<T | Error> {
  try {
    return await run();
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/** Subjects is the pair of stores one case runs on. */
export interface Subjects {
  candidate: WorldsSdkInterface;
  reference: WorldsSdkInterface;
}

/** checkSteps runs a sequence on both stores and the model, comparing after each step. */
export async function checkSteps(
  steps: ModelStep[],
  subjects: Subjects,
  stats: ModelFuzzStats,
): Promise<void> {
  const model = new ModelState();
  const history: string[] = [];
  for (const [index, { operation, query }] of steps.entries()) {
    stats.steps++;
    history.push(`step ${index + 1}: ${requestFor(operation)}`);
    const fail = (side: ModelFuzzSide, what: string): never => {
      throw new ModelFuzzFailure(
        side,
        `${what}\n--- sequence ---\n${history.join("\n")}`,
      );
    };
    const expected = model.apply(operation, index);
    for (const side of ["reference", "candidate"] as const) {
      const outcome = await attempt(() =>
        runOperation(subjects[side], operation),
      );
      const threw = outcome instanceof Error;
      if (expected === "error" && !threw)
        fail(side, `step ${index + 1} should have thrown`);
      if (expected === "ok" && threw)
        fail(side, `step ${index + 1} threw: ${outcome.message}`);
      const diff = diffQuads(model.all(), await storedQuads(subjects[side]));
      if (diff) {
        fail(
          side,
          `stored quads disagree with the model after step ${index + 1}\n` +
            `  missing: ${diff.missing.join("\n           ")}\n  extra:   ${diff.extra.join("\n           ")}`,
        );
      }
    }
    if (expected === "error") stats.expectedErrors++;
    await compareQuery(subjects, query, stats, (what) =>
      fail("candidate", what),
    );
  }
}

async function compareQuery(
  subjects: Subjects,
  query: ModelStep["query"],
  stats: ModelFuzzStats,
  fail: (what: string) => never,
): Promise<void> {
  const candidate = await attempt(() => readQuery(subjects.candidate, query));
  const reference = await attempt(() => readQuery(subjects.reference, query));
  if (candidate instanceof Error && reference instanceof Error) {
    stats.queryErrors++;
    return;
  }
  const show = (answer: string[] | Error) =>
    answer instanceof Error
      ? `threw ${answer.message}`
      : answer.join("\n             ") || "(no rows)";
  if (show(candidate) !== show(reference)) {
    fail(
      `query answers differ\n  query: ${writeQuery(query)}\n  candidate: ${show(candidate)}\n  reference: ${show(reference)}`,
    );
  }
}
