import assert from "node:assert/strict";
import { test } from "node:test";
import { DataFactory } from "n3";
import { openSubject } from "./provenance-test-subject.ts";

const { quad, namedNode, literal } = DataFactory;

const fact = (value: string) =>
  quad(namedNode(`urn:${value}`), namedNode("urn:color"), literal(value));

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("libsql provenance: a past state leaves out a commit that landed after it, whenever it was planned", async () => {
  const subject = await openSubject();
  await subject.startHistory();
  // A is planned first but its write is held back; B is planned and written meanwhile.
  const hold = subject.connection.holdNext();
  const first = subject.commit({ insertions: [fact("red")], deletions: [] });
  await hold.reached;
  await pause(5);
  const between = new Date().toISOString();
  await pause(5);
  await subject.commit({ insertions: [fact("blue")], deletions: [] });
  hold.release();
  await first;
  const { quads } = await subject.stateAt({ at: between });
  assert.deepEqual(
    quads.map((q) => q.object.value),
    [],
  );
});

test("libsql provenance: a replace that fails partway keeps the text of the facts it lost", async () => {
  const subject = await openSubject({
    maxAtomicStatements: 1,
    maxWriteBatchSize: 1,
  });
  await subject.startHistory();
  await subject.commit({ insertions: [fact("red")], deletions: [] });
  const [{ commitId }] = await subject.records();
  // The wipe lands; the insert that would write red back fails.
  subject.connection.failWhen = (sql) =>
    sql.some((s) => /INSERT (OR \w+ )?INTO quads\b/.test(s));
  await assert.rejects(
    subject.commit(
      { insertions: [fact("red"), fact("blue")], deletions: [] },
      { importMode: "replace" },
    ),
  );
  assert.deepEqual(await subject.storedQuads(), []);
  const { quads } = await subject.stateAt({ commitId });
  assert.deepEqual(
    quads.map((q) => q.object.value),
    ["red"],
  );
});
