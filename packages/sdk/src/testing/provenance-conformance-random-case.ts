import type { Patch, TransactionContext } from "@/client/quad-store/mod.ts";
import {
  checkRecordsMatchStore,
  fact,
  type ProvenanceCaseContext,
} from "./provenance-conformance-support.ts";

/** seeded is a small seeded generator, so a failure repeats. */
export function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/** randomCommit picks a few facts from a pool of eight, to add and to delete. */
export function randomCommit(next: () => number): [Patch, TransactionContext?] {
  const pick = () =>
    Array.from({ length: Math.floor(next() * 4) }, () => {
      const index = Math.floor(next() * 8);
      return fact(`s${index % 4}`, `v${index}`);
    });
  const patch = { insertions: pick(), deletions: pick() };
  return next() < 0.1 ? [patch, { importMode: "replace" }] : [patch];
}

/**
 * randomCase makes many random commits, some of them replace imports, and
 * checks after each one that the records still describe the store.
 */
export async function randomCase(ctx: ProvenanceCaseContext): Promise<void> {
  const subject = await ctx.create();
  const next = seeded(221);
  const commits = ctx.randomCommits ?? 200;
  for (let step = 1; step <= commits; step++) {
    const [patch, context] = randomCommit(next);
    await subject.commit(patch, context);
    if (!(await checkRecordsMatchStore(ctx, subject, `after commit ${step}`))) {
      return;
    }
  }
}
