import { hashQuad } from "@/client/quad-store/mod.ts";
import { fact } from "./provenance-conformance-support.ts";
import { randomCommit, seeded } from "./provenance-conformance-random-case.ts";
import { lastCommitId, stateKey } from "./history-conformance-support.ts";
import type { HistoryConformanceSubject } from "./history-conformance-types.ts";
import type { ProvenanceRecord } from "@/client/quad-store/mod.ts";

/** ConcurrentWritersOptions configures one run of checkConcurrentWriters. */
export interface ConcurrentWritersOptions {
  /** commits is how many random commits each writer makes (default 20). */
  commits?: number;
}

/** writeRandomCommits makes `commits` random commits, one after another. The same seed makes the same ones. */
export async function writeRandomCommits(
  subject: HistoryConformanceSubject,
  seed: number,
  commits: number,
): Promise<void> {
  const next = seeded(seed);
  for (let step = 0; step < commits; step++) {
    await subject.commit(...randomCommit(next));
  }
}

/**
 * checkConcurrentWriters writes one world from several connections at once,
 * while another reads past states, then checks the result as checkHistoryAgrees
 * does. Each of `subjects` is its own connection to the same empty world, with
 * history off. It returns what went wrong; an empty list is a pass.
 */
export async function checkConcurrentWriters(
  subjects: readonly HistoryConformanceSubject[],
  options: ConcurrentWritersOptions = {},
): Promise<string[]> {
  const [reader] = subjects;
  if (!reader) throw new Error("checkConcurrentWriters needs a subject.");
  await reader.startHistory();
  const failures: string[] = [];
  const reads = new Map<string, string>();
  let writing = true;
  const readPastStates = async () => {
    while (writing) {
      const commitId = await lastCommitId(reader);
      if (commitId) {
        reads.set(
          commitId,
          stateKey((await reader.stateAt({ commitId })).quads),
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  };
  const reading = readPastStates().catch((error: unknown) => {
    failures.push(`reading while others write: ${String(error)}`);
  });
  const writes = subjects.map((subject, index) =>
    writeRandomCommits(subject, 1000 + index, options.commits ?? 20),
  );
  for (const [index, result] of (await Promise.allSettled(writes)).entries()) {
    if (result.status === "rejected") {
      failures.push(`writer ${index}: ${String(result.reason)}`);
    }
  }
  writing = false;
  await reading;
  if (failures.length === 0) failures.push(...(await checkLastWrite(subjects)));
  const states = statesByCommit(await reader.records(), []);
  for (const [commitId, read] of reads) {
    if (read !== states.get(commitId)) {
      failures.push(`commit ${commitId} read wrong while others wrote`);
    }
  }
  return [...failures, ...(await checkHistoryAgrees(reader))];
}

/**
 * checkHistoryAgrees checks a world whose history started while it was empty:
 * its records only write facts that were absent and remove facts that were
 * there, their times never go back, and both the stored facts and the state at
 * every commit are what the records say. It returns what went wrong.
 */
export async function checkHistoryAgrees(
  subject: HistoryConformanceSubject,
): Promise<string[]> {
  const failures: string[] = [];
  const states = statesByCommit(await subject.records(), failures);
  const last = [...states.values()].at(-1) ?? "";
  if (stateKey(await subject.storedQuads()) !== last) {
    failures.push("the stored facts are not what the records say");
  }
  for (const [commitId, state] of states) {
    const { quads } = await subject.stateAt({ commitId });
    if (stateKey(quads) !== state)
      failures.push(`commit ${commitId} reads wrong`);
  }
  return failures;
}

/** statesByCommit replays the records forward and maps each commit ID to the state after it. */
function statesByCommit(
  records: readonly ProvenanceRecord[],
  failures: string[],
): Map<string, string> {
  const stored = new Set<string>();
  const states = new Map<string, string>();
  let time = "";
  for (const { quadId, type = "write", recordedAt, commitId } of records) {
    if (stored.has(quadId) === (type === "write")) {
      failures.push(`a ${type} of ${quadId} changed nothing`);
    }
    if (recordedAt < time) failures.push(`${recordedAt} comes after ${time}`);
    time = recordedAt;
    if (type === "write") stored.add(quadId);
    else stored.delete(quadId);
    states.set(commitId ?? "", [...stored].sort().join(" "));
  }
  return states;
}

/** checkLastWrite makes one more commit, which must be there after it resolves. */
async function checkLastWrite(
  subjects: readonly HistoryConformanceSubject[],
): Promise<string[]> {
  const last = fact("last", "kept");
  await subjects.at(-1)!.commit({ insertions: [last], deletions: [] });
  const quadId = hashQuad(last);
  const stored = (await subjects[0]!.storedQuads()).map(hashQuad);
  const records = await subjects[0]!.records();
  return [
    ...(stored.includes(quadId) ? [] : ["a finished commit is not stored"]),
    ...(records.some((r) => r.quadId === quadId)
      ? []
      : ["a finished commit has no record"]),
  ];
}
