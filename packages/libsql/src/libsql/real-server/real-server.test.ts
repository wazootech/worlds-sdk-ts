/**
 * Runs against a real libSQL server over HTTP. The other tests use one
 * in-memory database in this process, which can't show what happens when
 * several clients write at once. Set WORLDS_LIBSQL_URL to run these (CI does).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Client, createClient } from "@libsql/client";
import { DataFactory } from "n3";
import {
  checkConcurrentWriters,
  type ParityReport,
  runHistoryConformanceSuite,
  runProvenanceConformanceSuite,
} from "@wazootech/worlds-sdk/testing";
import { createLibsqlWorldsSdk } from "@/libsql/create-libsql-sdk.ts";
import { openSubject } from "@/libsql/provenance/provenance-test-subject.ts";

const url = process.env.WORLDS_LIBSQL_URL;
const skip = !url;
const WRITERS = 4;

const { quad, namedNode, literal } = DataFactory;
const fact = (subject: string, value: string) =>
  quad(namedNode(`urn:${subject}`), namedNode("urn:p"), literal(value));

const failures = (report: ParityReport) =>
  report.results.flatMap((r) => r.failures.map((f) => `${r.name}: ${f}`));

const rejections = (settled: PromiseSettledResult<unknown>[]) =>
  settled.flatMap((r) => (r.status === "rejected" ? [String(r.reason)] : []));

/** emptied drops every table on the server, so the next test starts clean. */
async function emptied(): Promise<Client> {
  const client = createClient({ url: url! });
  // Virtual tables go first: dropping one drops the shadow tables it owns.
  const { rows } = await client.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'" +
      " AND name NOT LIKE 'libsql_%' AND name NOT LIKE '\\_%' ESCAPE '\\'" +
      " ORDER BY sql LIKE 'CREATE VIRTUAL%' DESC",
  );
  for (const { name } of rows) {
    if (/_shadow$|^chunks_fts_/.test(String(name))) continue;
    await client.execute(`DROP TABLE IF EXISTS "${String(name)}"`);
  }
  return client;
}

const open = (client = createClient({ url: url! }), enabled = true) =>
  createLibsqlWorldsSdk({
    client,
    vectorDimensions: 32,
    provenance: { enabled },
  });

test(
  "real libSQL: passes the provenance and history suites",
  { skip },
  async () => {
    const create = async () => openSubject({ client: await emptied() });
    const options = { create, randomCommits: 60 };
    assert.deepEqual(
      [
        ...failures(await runProvenanceConformanceSuite(options)),
        ...failures(await runHistoryConformanceSuite(options)),
      ],
      [],
    );
  },
);

test(
  "real libSQL: many clients can open an empty database at once",
  { skip },
  async () => {
    await emptied();
    const opened = Array.from({ length: 8 }, () => open());
    assert.deepEqual(rejections(await Promise.allSettled(opened)), []);
  },
);

test("real libSQL: overlapping imports all succeed", { skip }, async () => {
  await emptied();
  const sdks = [];
  for (let i = 0; i < WRITERS; i++) sdks.push(await open());
  const quads = Array.from({ length: 200 }, (_, i) => fact(`s${i}`, "v"));
  const imports = sdks.flatMap((sdk) =>
    Array.from({ length: 5 }, () =>
      sdk.import({ source: { kind: "quads", quads } }),
    ),
  );
  assert.deepEqual(rejections(await Promise.allSettled(imports)), []);
});

test(
  "real libSQL: a fact imported while another client opens can still be found",
  { skip },
  async () => {
    const writer = await open(await emptied());
    let opening = true;
    const reopening = (async () => {
      for (let i = 0; i < 8; i++) await open();
    })().finally(() => (opening = false));
    const words: string[] = [];
    while (opening) {
      const word = `word${words.length}x`;
      const quads = [fact(`s${words.length}`, word)];
      await writer.import({ source: { kind: "quads", quads } });
      words.push(word);
    }
    await reopening;
    const missing: string[] = [];
    for (const word of words) {
      const { results } = await writer.search({ query: word });
      if (!results?.length) missing.push(word);
    }
    assert.deepEqual(missing, [], `of ${words.length} words`);
  },
);

test(
  "real libSQL: several clients keep one true history",
  { skip },
  async () => {
    await emptied();
    const writers = [];
    for (let i = 0; i < WRITERS; i++) {
      writers.push(await openSubject({ client: createClient({ url: url! }) }));
    }
    assert.deepEqual(await checkConcurrentWriters(writers), []);
  },
);
