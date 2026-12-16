import { fact } from "./provenance-conformance-support.ts";
import {
  checkStateAt,
  type HistoryCaseContext,
  lastCommitId,
  nextMillisecond,
  rejectsWith,
} from "./history-conformance-support.ts";

const unavailable = "HistoryUnavailableError";

/**
 * stopCase: stopping history refuses every past state, and starting it again
 * reads states only from the new start on.
 */
export async function stopCase(ctx: HistoryCaseContext): Promise<void> {
  const subject = await ctx.create();
  const [a, b, c] = [fact("a", "1"), fact("b", "1"), fact("c", "1")];
  await subject.startHistory();
  await subject.commit({ insertions: [a], deletions: [] });
  const early = await lastCommitId(subject);
  await subject.commit({ insertions: [b], deletions: [a] });
  await subject.stopHistory();
  const off = await rejectsWith(() => subject.stateAt({ commitId: early }));
  if (off !== unavailable)
    ctx.fail(`with history stopped, want ${unavailable}, got ${off}`);
  await nextMillisecond();
  await subject.startHistory();
  const again = await rejectsWith(() => subject.stateAt({ commitId: early }));
  if (again !== unavailable)
    ctx.fail(
      `a commit from before the restart: want ${unavailable}, got ${again}`,
    );
  await subject.commit({ insertions: [c], deletions: [b] });
  await checkStateAt(
    ctx,
    subject,
    { commitId: await lastCommitId(subject) },
    [c],
    "after the restart",
  );
}
