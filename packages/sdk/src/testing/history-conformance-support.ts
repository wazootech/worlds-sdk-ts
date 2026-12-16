import type * as rdfjs from "@rdfjs/types";
import type { HistoryRequest } from "@/client/quad-store/mod.ts";
import { hashQuad } from "@/client/quad-store/mod.ts";
import type { ConformanceCaseContext } from "./run-conformance-cases.ts";
import type {
  HistoryConformanceSubject,
  HistoryConformanceSuiteOptions,
} from "./history-conformance-types.ts";

/** HistoryCaseContext is what every history case receives. */
export type HistoryCaseContext =
  ConformanceCaseContext<HistoryConformanceSuiteOptions>;

/** stateKey is a sorted list of quad IDs, so two states compare as strings. */
export function stateKey(quads: readonly rdfjs.Quad[]): string {
  return quads.map(hashQuad).sort().join(" ");
}

/** lastCommitId returns the commit ID of the newest record, if there is one. */
export async function lastCommitId(
  subject: HistoryConformanceSubject,
): Promise<string | undefined> {
  return (await subject.records()).at(-1)?.commitId;
}

/**
 * checkStateAt fails unless the state `request` names holds exactly
 * `expected`. It returns false when it found a mismatch.
 */
export async function checkStateAt(
  ctx: HistoryCaseContext,
  subject: HistoryConformanceSubject,
  request: HistoryRequest,
  expected: readonly rdfjs.Quad[],
  when: string,
): Promise<boolean> {
  const { quads } = await subject.stateAt(request);
  if (stateKey(quads) === stateKey(expected)) return true;
  ctx.fail(`${when}: want ${expected.length} facts, got ${quads.length}`);
  return false;
}

/**
 * rejectsWith returns the error name `run` rejected with, or "resolved".
 * Names are compared, not classes, because a backend may load its own copy
 * of this package.
 */
export async function rejectsWith(
  run: () => Promise<unknown>,
): Promise<string> {
  try {
    await run();
    return "resolved";
  } catch (error) {
    return (error as Error)?.name ?? String(error);
  }
}

/** nextMillisecond waits until the clock has moved past the current millisecond. */
export async function nextMillisecond(): Promise<void> {
  const now = Date.now();
  while (Date.now() <= now) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}
