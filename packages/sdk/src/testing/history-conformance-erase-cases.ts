import { hashQuad } from "@/client/quad-store/mod.ts";
import {
  checkRecordsMatchStore,
  describe,
  fact,
} from "./provenance-conformance-support.ts";
import {
  checkStateAt,
  type HistoryCaseContext,
  lastCommitId,
  nextMillisecond,
  stateKey,
} from "./history-conformance-support.ts";

/**
 * eraseCase: erasing takes a fact out of the store, its records, the links to
 * it, and every past state, and records nothing. It covers a stored fact, a
 * removed one, and one the world never had.
 */
export async function eraseCase(ctx: HistoryCaseContext): Promise<void> {
  const subject = await ctx.create();
  await subject.startHistory();
  const [a, a2, b, c] = [
    fact("a", "1"),
    fact("a", "2"),
    fact("b", "1"),
    fact("c", "1"),
  ];
  await subject.commit({ insertions: [a, b, c], deletions: [] });
  const first = await lastCommitId(subject);
  await subject.commit({ insertions: [a2], deletions: [a] });
  const second = await lastCommitId(subject);
  await subject.erase([a, b, fact("z", "never")]);
  const records = await subject.records();
  const gone = new Set([hashQuad(a), hashQuad(b)]);
  if (records.some((record) => gone.has(record.quadId))) {
    ctx.fail(`records of erased facts remain: ${describe(records)}`);
  }
  if (records.some((record) => gone.has(record.supersedesQuadId ?? ""))) {
    ctx.fail("a record still links to an erased fact");
  }
  if (records.length !== 2) {
    ctx.fail(`want the 2 writes of a2 and c left, got ${describe(records)}`);
  }
  if (stateKey(await subject.storedQuads()) !== stateKey([a2, c])) {
    ctx.fail("erasing must take a stored fact out of the store");
  }
  await checkRecordsMatchStore(ctx, subject, "after erasing");
  await checkStateAt(ctx, subject, { commitId: first }, [c], "first commit");
  await checkStateAt(ctx, subject, { commitId: second }, [a2, c], "second");
}

/** eraseWithoutHistoryCase: erasing works with history off. */
export async function eraseWithoutHistoryCase(
  ctx: HistoryCaseContext,
): Promise<void> {
  const subject = await ctx.create();
  const [a, b] = [fact("a", "1"), fact("b", "1")];
  await subject.commit({ insertions: [a, b], deletions: [] });
  await subject.erase([a]);
  const records = await subject.records();
  if (records.length !== 1 || records[0]?.quadId !== hashQuad(b)) {
    ctx.fail(`want only b's record left, got ${describe(records)}`);
  }
  await checkRecordsMatchStore(ctx, subject, "after erasing");
}

/**
 * eraseBeforeStartCase: erasing a fact recorded before history started leaves
 * every state since then readable and right. The start mark must not count the
 * erased records.
 */
export async function eraseBeforeStartCase(
  ctx: HistoryCaseContext,
): Promise<void> {
  const subject = await ctx.create();
  const [a, b] = [fact("a", "1"), fact("b", "1")];
  const [c, d] = [fact("c", "1"), fact("d", "1")];
  await subject.commit({ insertions: [a, b], deletions: [] });
  const { startedAt } = await subject.startHistory();
  await nextMillisecond();
  await subject.commit({ insertions: [c], deletions: [] });
  const first = await lastCommitId(subject);
  await subject.commit({ insertions: [d], deletions: [b] });
  await subject.erase([a]);
  await checkStateAt(ctx, subject, { at: startedAt }, [b], "at the start");
  await checkStateAt(ctx, subject, { commitId: first }, [b, c], "first commit");
}
