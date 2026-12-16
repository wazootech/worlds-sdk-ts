import type * as rdfjs from "@rdfjs/types";
import type { Patch, TransactionContext } from "@/client/quad-store/mod.ts";
import { fact } from "./provenance-conformance-support.ts";
import {
  checkStateAt,
  type HistoryCaseContext,
  lastCommitId,
  nextMillisecond,
  rejectsWith,
} from "./history-conformance-support.ts";

const unavailable = "HistoryUnavailableError";
const now = () => new Date().toISOString();

/** commitStatesCase: the state at each commit is what was stored right after it. */
export async function commitStatesCase(ctx: HistoryCaseContext): Promise<void> {
  const subject = await ctx.create();
  await subject.startHistory();
  const [a, a2, b, c] = [
    fact("a", "1"),
    fact("a", "2"),
    fact("b", "x"),
    fact("c", "y"),
  ];
  const steps: [Patch, TransactionContext?][] = [
    [{ insertions: [a, b], deletions: [] }],
    [{ insertions: [a2], deletions: [a] }],
    [{ insertions: [], deletions: [b] }],
    [{ insertions: [c], deletions: [] }, { importMode: "replace" }],
  ];
  const seen: [string | undefined, rdfjs.Quad[]][] = [];
  for (const [patch, context] of steps) {
    await subject.commit(patch, context);
    seen.push([await lastCommitId(subject), await subject.storedQuads()]);
  }
  if (new Set(seen.map(([id]) => id)).size !== steps.length) {
    return ctx.fail("each commit needs a commit ID of its own");
  }
  for (const [index, [commitId, stored]] of seen.entries()) {
    await checkStateAt(
      ctx,
      subject,
      { commitId },
      stored,
      `commit ${index + 1}`,
    );
  }
}

/** timeStatesCase: the state at a time includes every commit recorded by then. */
export async function timeStatesCase(ctx: HistoryCaseContext): Promise<void> {
  const subject = await ctx.create();
  const { startedAt } = await subject.startHistory();
  const [a, b] = [fact("a", "1"), fact("b", "1")];
  await nextMillisecond();
  await subject.commit({ insertions: [a], deletions: [] });
  await nextMillisecond();
  const between = now();
  await nextMillisecond();
  await subject.commit({ insertions: [b], deletions: [a] });
  await checkStateAt(ctx, subject, { at: startedAt }, [], "at the start");
  await checkStateAt(ctx, subject, { at: between }, [a], "between commits");
  await checkStateAt(ctx, subject, { at: now() }, [b], "now");
}

/**
 * beforeStartCase: facts stored before history started are in later past
 * states, but states and commits from before the start cannot be read.
 */
export async function beforeStartCase(ctx: HistoryCaseContext): Promise<void> {
  const subject = await ctx.create();
  if (
    (await rejectsWith(() => subject.stateAt({ at: now() }))) !== unavailable
  ) {
    ctx.fail(
      `reading a state with history off must reject with ${unavailable}`,
    );
  }
  const [a, b] = [fact("a", "1"), fact("b", "1")];
  await subject.commit({ insertions: [a], deletions: [] });
  const early = await lastCommitId(subject);
  await nextMillisecond();
  const { startedAt } = await subject.startHistory();
  await nextMillisecond();
  await subject.commit({ insertions: [b], deletions: [a] });
  await checkStateAt(ctx, subject, { at: startedAt }, [a], "at the start");
  if ((await subject.startHistory()).startedAt !== startedAt) {
    ctx.fail("starting history again must keep the first start mark");
  }
  const before = new Date(Date.parse(startedAt) - 1000).toISOString();
  const refused: [string, () => Promise<unknown>][] = [
    [
      "a commit from before the start",
      () => subject.stateAt({ commitId: early }),
    ],
    ["a time before the start", () => subject.stateAt({ at: before })],
    [
      "an unknown commit",
      () => subject.stateAt({ commitId: "no-such-commit" }),
    ],
  ];
  for (const [what, run] of refused) {
    const got = await rejectsWith(run);
    if (got !== unavailable)
      ctx.fail(`${what}: want ${unavailable}, got ${got}`);
  }
}

/** badRequestCase: a request that does not name exactly one state rejects with RangeError. */
export async function badRequestCase(ctx: HistoryCaseContext): Promise<void> {
  const subject = await ctx.create();
  await subject.startHistory();
  const requests = [
    {},
    { commitId: "x", at: now() },
    { at: "not a time" },
    { commitId: "" },
  ];
  for (const request of requests) {
    const got = await rejectsWith(() => subject.stateAt(request));
    if (got !== "RangeError") {
      ctx.fail(`${JSON.stringify(request)}: want RangeError, got ${got}`);
    }
  }
}
