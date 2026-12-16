import {
  describe,
  fact,
  type ProvenanceCaseContext,
} from "./provenance-conformance-support.ts";

/**
 * commitIdCase: every record of one commit carries the same commit ID, and two
 * commits never share one. A commit with removes and writes is one commit.
 */
export async function commitIdCase(ctx: ProvenanceCaseContext): Promise<void> {
  const subject = await ctx.create();
  const first = fact("a", "one");
  const second = fact("a", "two");
  await subject.commit({ insertions: [first, fact("b", "x")], deletions: [] });
  await subject.commit({ insertions: [second], deletions: [first] });
  const records = await subject.records();
  if (records.length !== 4) {
    return ctx.fail(`want 4 records, got ${describe(records)}`);
  }
  const ids = records.map((record) => record.commitId);
  if (ids.some((id) => typeof id !== "string" || id.length === 0)) {
    return ctx.fail(`every record needs a commit ID, got ${ids.join(", ")}`);
  }
  if (ids[0] !== ids[1] || ids[2] !== ids[3]) {
    ctx.fail(`records of one commit have different IDs: ${ids.join(", ")}`);
  }
  if (ids[1] === ids[2]) ctx.fail("two commits share one commit ID");
}
