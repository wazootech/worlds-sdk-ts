import { hashQuad } from "@/client/quad-store/mod.ts";
import {
  checkRecordsMatchStore,
  describe,
  fact,
  newRecords,
  type ProvenanceCaseContext,
} from "./provenance-conformance-support.ts";

const by = { provenance: { writer: "agent-1", source: "feed-1" } };

/** newQuadCase: a new quad gets one write record, stamped with writer and source. */
export async function newQuadCase(ctx: ProvenanceCaseContext): Promise<void> {
  const subject = await ctx.create();
  const added = fact("a", "one");
  await subject.commit({ insertions: [added], deletions: [] }, by);
  const records = await subject.records();
  const [record] = records;
  if (records.length !== 1 || record?.quadId !== hashQuad(added)) {
    return ctx.fail(`want one record for the quad, got ${describe(records)}`);
  }
  if ((record.type ?? "write") !== "write") ctx.fail("record is not a write");
  if (record.writer !== "agent-1" || record.source !== "feed-1") {
    ctx.fail("record does not carry the commit's writer and source");
  }
  if (Number.isNaN(Date.parse(record.recordedAt))) ctx.fail("bad recordedAt");
}

/** rewriteCase: writing a stored quad again records nothing. */
export async function rewriteCase(ctx: ProvenanceCaseContext): Promise<void> {
  const subject = await ctx.create();
  const added = fact("a", "one");
  await subject.commit({ insertions: [added], deletions: [] });
  await subject.commit({ insertions: [added, added], deletions: [] });
  const records = await subject.records();
  if (records.length !== 1) ctx.fail(`want 1 record, got ${describe(records)}`);
}

/** deleteCase: deleting a stored quad records one remove; a missing one, nothing. */
export async function deleteCase(ctx: ProvenanceCaseContext): Promise<void> {
  const subject = await ctx.create();
  const stored = fact("a", "one");
  await subject.commit({ insertions: [stored], deletions: [] });
  await subject.commit({ insertions: [], deletions: [stored, fact("b", "x")] });
  const records = await newRecords(subject, 1);
  if (records.length !== 1 || records[0]?.type !== "remove") {
    ctx.fail(`want one remove record, got ${describe(records)}`);
  } else if (records[0].quadId !== hashQuad(stored)) {
    ctx.fail("the remove record names the wrong quad");
  }
}

/** deleteAndReAddCase: deleting and re-adding a stored quad in one commit records nothing. */
export async function deleteAndReAddCase(
  ctx: ProvenanceCaseContext,
): Promise<void> {
  const subject = await ctx.create();
  const stored = fact("a", "one");
  await subject.commit({ insertions: [stored], deletions: [] });
  await subject.commit({ insertions: [stored], deletions: [stored] });
  const records = await newRecords(subject, 1);
  if (records.length > 0) ctx.fail(`want no records, got ${describe(records)}`);
}

/** correctionCase: a new value at the same subject, predicate and graph links to the one it replaced, and only that one. */
export async function correctionCase(
  ctx: ProvenanceCaseContext,
): Promise<void> {
  const subject = await ctx.create();
  const before = fact("a", "old");
  const after = fact("a", "new");
  const elsewhere = fact("b", "new");
  await subject.commit({ insertions: [before], deletions: [] });
  await subject.commit({ insertions: [after, elsewhere], deletions: [before] });
  const records = await newRecords(subject, 1);
  const writeOf = (quad: typeof after) =>
    records.find((record) => record.quadId === hashQuad(quad));
  if (writeOf(after)?.supersedesQuadId !== hashQuad(before)) {
    ctx.fail("the new value's write record does not link to the old value");
  }
  if (writeOf(elsewhere)?.supersedesQuadId !== undefined) {
    ctx.fail("a write at another subject links to the replaced value");
  }
}

/** replaceCase: a replace import records removes and writes for the difference only. */
export async function replaceCase(ctx: ProvenanceCaseContext): Promise<void> {
  const subject = await ctx.create();
  const [kept, dropped, added] = [
    fact("k", "1"),
    fact("d", "2"),
    fact("n", "3"),
  ];
  await subject.commit({ insertions: [kept, dropped], deletions: [] });
  await subject.commit(
    { insertions: [kept, added], deletions: [] },
    { importMode: "replace" },
  );
  const got = (await newRecords(subject, 2))
    .map((record) => `${record.type ?? "write"} ${record.quadId}`)
    .sort();
  const want = [
    `remove ${hashQuad(dropped)}`,
    `write ${hashQuad(added)}`,
  ].sort();
  if (got.join() !== want.join()) {
    ctx.fail(`want ${want.join(", ")}, got ${got.join(", ") || "none"}`);
  }
  await checkRecordsMatchStore(ctx, subject, "after the replace import");
}

/** failedWriteCase: a commit whose write fails leaves records that still match the store. */
export async function failedWriteCase(
  ctx: ProvenanceCaseContext,
): Promise<void> {
  const subject = await ctx.create();
  if (!subject.failNextWrite) {
    return ctx.skip("the subject has no failNextWrite hook");
  }
  await subject.commit({ insertions: [fact("a", "one")], deletions: [] });
  subject.failNextWrite();
  await subject
    .commit({ insertions: [fact("b", "two")], deletions: [fact("a", "one")] })
    .catch(() => {});
  await checkRecordsMatchStore(ctx, subject, "after the failed write");
}
