import { fact } from "./provenance-conformance-support.ts";
import { randomCommit, seeded } from "./provenance-conformance-random-case.ts";
import {
  checkStateAt,
  type HistoryCaseContext,
  lastCommitId,
} from "./history-conformance-support.ts";
import type * as rdfjs from "@rdfjs/types";

/**
 * historyRandomCase makes many random commits with history on, some of them
 * replace imports and some failing when the backend can fail a write, then
 * reads the state at every commit back and compares it with what was stored.
 */
export async function historyRandomCase(
  ctx: HistoryCaseContext,
): Promise<void> {
  const subject = await ctx.create();
  await subject.commit({ insertions: [fact("s0", "v0")], deletions: [] });
  await subject.startHistory();
  const before = await lastCommitId(subject);
  const next = seeded(2210);
  const states = new Map<string, rdfjs.Quad[]>();
  const commits = ctx.randomCommits ?? 200;
  for (let step = 1; step <= commits; step++) {
    const [patch, context] = randomCommit(next);
    if (subject.failNextWrite && next() < 0.05) subject.failNextWrite();
    await subject.commit(patch, context).catch(() => {});
    const commitId = await lastCommitId(subject);
    if (commitId && commitId !== before) {
      states.set(commitId, await subject.storedQuads());
    }
  }
  for (const [commitId, stored] of states) {
    const when = `commit ${commitId}`;
    if (!(await checkStateAt(ctx, subject, { commitId }, stored, when))) return;
  }
}
