import assert from "node:assert/strict";
import { test } from "node:test";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import {
  type D1DatabaseLike,
  D1ConnectionDriver,
} from "@/cloudflare/d1/d1-connection-driver.ts";
import type { TestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  fact,
  failBatch,
  holdBatch,
  importOf,
} from "@/cloudflare/provenance/provenance-test-helpers.ts";
import { purgeWorld } from "@/cloudflare/purge-world.ts";
import { D1QuadStore } from "@/cloudflare/quad-store/mod.ts";
import { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
import {
  D1SearchIndexProjector,
  D1SearchQueryBuilder,
} from "@/cloudflare/search-index/mod.ts";
import { FakeVectorSearchIndex } from "@/cloudflare/search-index/vector-search/mod.ts";
import {
  dataRows,
  openWorld,
  PERSON_SHAPE,
  withD1,
} from "@/cloudflare/shacl/shacl-test-helpers.ts";
import { buildRaiseVersion } from "./world-version.ts";
import {
  ConcurrentWriteError,
  MAX_COMMIT_ATTEMPTS,
} from "./retry-on-conflict.ts";

const INFERENCE = { inference: { enabled: true } };

/** versions lists how many writes each world has had. */
async function versions(d1: TestD1): Promise<Record<string, number>> {
  const { rows } = await d1.connection.execute<{
    world_id: string;
    version: number;
  }>({ sql: "SELECT world_id, version FROM world_versions" });
  return Object.fromEntries(rows.map((row) => [row.world_id, row.version]));
}

/** beforeBatch runs `work` before each write batch, and counts them. */
function beforeBatch(database: D1DatabaseLike, work: () => Promise<unknown>) {
  const state = { sent: 0 };
  const changed: D1DatabaseLike = {
    prepare: (sql) => database.prepare(sql),
    exec: (sql) => database.exec(sql),
    batch: async (statements) => {
      state.sent++;
      await work();
      return await database.batch(statements);
    },
  };
  return { database: changed, state };
}

test("a commit that always meets another write gives up and writes nothing", () =>
  withD1(async (d1) => {
    const other = await openWorld(d1, INFERENCE);
    let n = 0;
    const { database, state } = beforeBatch(d1.database, () =>
      other.importTurtle(`ex:other ex:n ${n++} .`),
    );
    const world = await openWorld({ ...d1, database }, INFERENCE);
    await assert.rejects(world.importTurtle("ex:a ex:p ex:b ."), (error) => {
      assert.ok(error instanceof ConcurrentWriteError);
      assert.equal(error.name, "ConcurrentWriteError");
      assert.match(error.message, /Nothing was written\. Try again\./);
      assert.match(String(error.cause), /world_versions/);
      return true;
    });
    assert.equal(state.sent, MAX_COMMIT_ATTEMPTS);
    assert.ok(!(await dataRows(d1)).includes("a p b"));
  }));

test("a commit that fails for another reason is not tried again", () =>
  withD1(async (d1) => {
    const { database, state } = failBatch(d1.database, 0);
    const world = await openWorld({ ...d1, database }, INFERENCE);
    await assert.rejects(world.importTurtle("ex:a ex:p ex:b ."), /injected/);
    assert.equal(state.sent, 1);
  }));

test("writes don't wait for each other in a world without shapes or inference", () =>
  withD1(async (d1) => {
    const other = await openWorld(d1);
    let n = 0;
    const { database, state } = beforeBatch(d1.database, () =>
      other.importTurtle(`ex:other ex:n ${n++} .`),
    );
    const world = await openWorld({ ...d1, database });
    await world.importTurtle("ex:a ex:p ex:b .");
    assert.equal(state.sent, 1);
    assert.deepEqual(await versions(d1), { "": 2 });
  }));

test("a write relies only on its own world, and a replace import on nothing", () =>
  withD1(async (d1) => {
    const other = await openWorld(d1, { ...INFERENCE, worldId: "b" });
    const { database, state } = beforeBatch(d1.database, () =>
      other.importTurtle("ex:other ex:p ex:o .", "replace"),
    );
    const world = await openWorld(
      { ...d1, database },
      { ...INFERENCE, worldId: "a" },
    );
    await world.importTurtle("ex:a ex:p ex:b .");
    assert.equal(state.sent, 1);

    const busy = beforeBatch(d1.database, () =>
      world.importTurtle("ex:a ex:q ex:c ."),
    );
    const replacing = await openWorld(
      { ...d1, database: busy.database },
      { ...INFERENCE, worldId: "a" },
    );
    await replacing.importTurtle("ex:a ex:p ex:new .", "replace");
    assert.equal(busy.state.sent, 1);
    assert.deepEqual(
      (await dataRows(d1)).filter((row) => row.startsWith("a ")),
      ["a p new"],
    );
  }));

test("four writes sent at once all arrive, with every inferred fact", () =>
  withD1(async (d1) => {
    const names = Array.from({ length: 4 }, (_, i) => `x${i}`);
    const worlds = await Promise.all(names.map(() => openWorld(d1, INFERENCE)));
    await worlds[0]!.addShapes(PERSON_SHAPE);
    await worlds[0]!.importTurtle("ex:Dog rdfs:subClassOf ex:Animal .");
    await Promise.all(
      names.map((name, i) =>
        worlds[i]!.update(`INSERT DATA { ex:${name} a ex:Dog }`),
      ),
    );
    const rows = await dataRows(d1);
    for (const name of names) {
      assert.ok(rows.includes(`${name} type Dog`), name);
      assert.ok(rows.includes(`${name} type Animal`), name);
    }
  }));

test("a commit of several batches stops before its first one, and counts them all", () =>
  withD1(async (d1) => {
    const options = { ...INFERENCE, maxWriteBatchSize: 2 };
    const held = holdBatch(d1.database);
    const other = await openWorld(d1, INFERENCE);
    const world = await openWorld({ ...d1, database: held.database }, options);
    const quads = Array.from({ length: 60 }, (_, i) => fact("a", "p", `${i}`));
    const pending = world.sdk.import(importOf(quads));
    await held.reached;
    // The other write stores one of the same facts. A cleanup would remove it.
    await other.importTurtle('ex:a ex:p "0" .');
    held.release();
    await pending;
    assert.equal((await dataRows(d1)).length, quads.length);
    const { "": version } = await versions(d1);
    assert.ok(version! > 3, `${version} writes counted`);
  }));

test("a write adds one row, and none when it changes nothing", () =>
  withD1(async (d1) => {
    const world = await openWorld(d1);
    await world.importTurtle("ex:a ex:p ex:b .");
    await world.importTurtle("ex:a ex:p ex:b .");
    assert.deepEqual(await versions(d1), { "": 1 });
    await world.update("DELETE DATA { ex:a ex:p ex:b }");
    assert.deepEqual(await versions(d1), { "": 2 });
  }));

test("a database from before this gains the table when a world is opened", () =>
  withD1(async (d1) => {
    await (await openWorld(d1)).importTurtle("ex:a ex:p ex:b .");
    await d1.connection.execute({ sql: "DROP TABLE world_versions" });
    await (await openWorld(d1)).importTurtle("ex:a ex:p ex:c .");
    assert.deepEqual(await dataRows(d1), ["a p b", "a p c"]);
    assert.deepEqual(await versions(d1), { "": 1 });
  }));

test("purgeWorld removes the world's count, in an old database too", () =>
  withD1(async (d1) => {
    const connection = d1.connection;
    for (const worldId of ["a", "b"]) {
      await (await openWorld(d1, { worldId })).importTurtle("ex:a ex:p ex:b .");
    }
    await purgeWorld({ connection, worldId: "a" });
    assert.deepEqual(await versions(d1), { b: 1 });
    await connection.execute({ sql: "DROP TABLE world_versions" });
    await purgeWorld({ connection, worldId: "b" });
    assert.deepEqual(await dataRows(d1), []);
  }));

test("a commit that is planned again embeds each text once", () =>
  withD1(async (d1) => {
    const worldId = "a";
    const other = await openWorld(d1, { ...INFERENCE, worldId });
    const held = holdBatch(d1.database);
    const connection = new D1ConnectionDriver(held.database, { worldId });
    const fake = new FakeEmbeddingService();
    const embedded: string[] = [];
    const embeddingService = {
      embed: (texts: string[]) => {
        embedded.push(...texts);
        return fake.embed(texts);
      },
    };
    const vectorSearch = new FakeVectorSearchIndex(worldId);
    const shared = {
      connection,
      worldId,
      embeddingService,
      vectorSearch,
      searchQueryBuilder: new D1SearchQueryBuilder(32, { worldId }),
      textSplitter: new RecursiveCharacterTextSplitter({ chunkSize: 1000 }),
    };
    const store = new D1QuadStore({
      ...shared,
      ...INFERENCE,
      store: new D1RdfjsStore({ connection, worldId }),
      searchIndexProjector: new D1SearchIndexProjector(shared),
    });
    const pending = store.import(importOf([fact("a", "p", "one")]));
    await held.reached;
    await other.importTurtle("ex:other ex:p ex:o .");
    const before = [...embedded];
    held.release();
    await pending;
    assert.ok(before.length > 0);
    assert.deepEqual(embedded, before);
    assert.ok((await dataRows(d1)).includes("a p one"));
  }));

test("looking for shapes in the batch uses an index", () =>
  withD1(async (d1) => {
    for (const worldId of [undefined, "a"]) {
      await openWorld(d1, { worldId: "a" });
      const { sql, args } = buildRaiseVersion({ worldId }, "no shapes");
      const { rows } = await d1.connection.execute<{ detail: string }>({
        sql: `EXPLAIN QUERY PLAN ${sql}`,
        args,
      });
      const plan = rows.map((row) => row.detail).join("; ");
      assert.match(plan, /SEARCH quads USING (COVERING )?INDEX idx_quads_/);
      assert.doesNotMatch(plan, /SCAN quads/);
    }
  }));
