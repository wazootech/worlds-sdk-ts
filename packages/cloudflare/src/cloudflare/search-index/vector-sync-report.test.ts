import assert from "node:assert/strict";
import test from "node:test";
import { rejected } from "../../../test/thrown.ts";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { CloudflareSearchIndex } from "@/cloudflare/search-index/mod.ts";
import { D1SearchIndexProjector } from "@/cloudflare/search-index/d1-search-index-projector.ts";
import { D1SearchQueryBuilder } from "@/cloudflare/search-index/d1-search-query-builder.ts";
import { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
import { D1QuadStore } from "@/cloudflare/quad-store/mod.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  FakeVectorSearchIndex,
  type VectorSearchEntry,
} from "@/cloudflare/search-index/vector-search/mod.ts";

const { namedNode, literal, quad: createQuad } = DataFactory;

/** FlakyVectorSearchIndex fails upserts or deletes on demand. */
class FlakyVectorSearchIndex extends FakeVectorSearchIndex {
  public failUpsert = false;
  public failDelete = false;
  public override upsert(entries: VectorSearchEntry[]): Promise<void> {
    if (this.failUpsert) return Promise.reject(new Error("vectorize 503"));
    return super.upsert(entries);
  }
  /** deleted is every id a successful delete was asked for. */
  public readonly deleted: string[] = [];
  public override deleteByIds(ids: string[]): Promise<void> {
    if (this.failDelete) return Promise.reject(new Error("vectorize 503"));
    this.deleted.push(...ids);
    return super.deleteByIds(ids);
  }
}

/** FlakyEmbeddingService fails embedding on demand. */
class FlakyEmbeddingService extends FakeEmbeddingService {
  public fail = false;
  public override embed(texts: string[]): Promise<Float32Array[]> {
    if (this.fail) return Promise.reject(new Error("embeddings down"));
    return super.embed(texts);
  }
}

async function createContext(wireVectors = true) {
  const substrate = await createTestD1();
  const store = new D1RdfjsStore({ connection: substrate.connection });
  await store.ensureSchema();
  const searchQueryBuilder = new D1SearchQueryBuilder(32);
  const textSplitter = new RecursiveCharacterTextSplitter({ chunkSize: 1000 });
  const vectorSearch = new FlakyVectorSearchIndex();
  const embeddingService = new FlakyEmbeddingService();
  const vectorOptions = wireVectors ? { vectorSearch, embeddingService } : {};
  const projector = new D1SearchIndexProjector({
    connection: substrate.connection,
    searchQueryBuilder,
    textSplitter,
    ...vectorOptions,
  });
  const quadStore = new D1QuadStore({
    connection: substrate.connection,
    store,
    searchQueryBuilder,
    searchIndexProjector: projector,
    searchIndexOnImport: "incremental",
  });
  const searchIndex = new CloudflareSearchIndex({
    connection: substrate.connection,
    searchQueryBuilder,
    textSplitter,
    ...vectorOptions,
  });
  const importText = (subject: string, text: string) =>
    quadStore.import({
      source: {
        kind: "quads",
        quads: [
          createQuad(namedNode(subject), namedNode("urn:p"), literal(text)),
        ],
      },
    });
  const chunkCount = async () =>
    Number(
      (
        await substrate.connection.execute({
          sql: "SELECT COUNT(*) AS n FROM chunks",
          args: [],
        })
      ).rows[0]["n"],
    );
  /** orphan adds a chunk row with no quad behind it, as a vector a reindex must remove. */
  const orphan = (text: string) =>
    substrate.connection.execute({
      sql: "INSERT INTO chunks (quad_id, subject, predicate, graph, value, fts_value) VALUES (?, ?, ?, ?, ?, ?)",
      args: ["gone", "urn:gone", "urn:p", "", text, text],
    });
  return {
    searchIndex,
    vectorSearch,
    embeddingService,
    importText,
    chunkCount,
    orphan,
    dispose: substrate.dispose,
  };
}

/** captureErrors records console.error output for the duration of fn. */
async function captureErrors(fn: () => Promise<unknown>): Promise<string> {
  const original = console.error;
  const lines: string[] = [];
  console.error = (...args: unknown[]) =>
    lines.push(args.map(String).join(" "));
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return lines.join("\n");
}

test("#40 - a failed vector upsert keeps the import, logs drift, and reindex reports then repairs it", async () => {
  const ctx = await createContext();
  try {
    ctx.vectorSearch.failUpsert = true;
    const logged = await captureErrors(() => ctx.importText("urn:a", "alpha"));
    assert.deepStrictEqual(
      await ctx.chunkCount(),
      1,
      "D1 write still committed",
    );
    assert.deepStrictEqual(
      ctx.vectorSearch.size,
      0,
      "vector never reached the index",
    );
    assert.ok(logged.includes("vector index drifted from D1"), logged);
    assert.ok(logged.includes('"failedUpserts":1'), logged);

    let response;
    const reindexLog = await captureErrors(async () => {
      response = await ctx.searchIndex.reindex();
    });
    assert.deepStrictEqual(response!.vectorSync.failedUpserts, 1);
    assert.deepStrictEqual(response!.vectorSync.upserted, 0);
    assert.ok(response!.vectorSync.errors[0].includes("vectorize 503"));
    assert.ok(reindexLog.includes('"operation":"reindex"'), reindexLog);

    ctx.vectorSearch.failUpsert = false;
    const repaired = await ctx.searchIndex.reindex();
    assert.deepStrictEqual(repaired.vectorSync.failedUpserts, 0);
    assert.deepStrictEqual(repaired.vectorSync.upserted, 1);
    assert.deepStrictEqual(
      ctx.vectorSearch.size,
      1,
      "reindex repaired the drift",
    );
  } finally {
    await ctx.dispose();
  }
});

test("#40 - an embedding outage throws: an import and a reindex write nothing new, and a retry succeeds", async () => {
  const ctx = await createContext();
  try {
    ctx.embeddingService.fail = true;
    await rejected(
      () => ctx.importText("urn:b", "beta"),
      Error,
      "failed to vectorize literal chunk blocks",
    );
    assert.deepStrictEqual(
      await ctx.chunkCount(),
      0,
      "the failed import wrote nothing",
    );

    ctx.embeddingService.fail = false;
    await ctx.importText("urn:b", "beta");
    assert.deepStrictEqual(await ctx.chunkCount(), 1);
    assert.deepStrictEqual(ctx.vectorSearch.size, 1);

    ctx.embeddingService.fail = true;
    await rejected(
      () => ctx.searchIndex.reindex(),
      Error,
      "failed to vectorize literal chunk blocks",
    );
    assert.deepStrictEqual(
      await ctx.chunkCount(),
      1,
      "the failed reindex kept the chunk",
    );

    ctx.embeddingService.fail = false;
    const repaired = await ctx.searchIndex.reindex();
    assert.deepStrictEqual(repaired.vectorSync.embeddingFailures, 0);
    assert.deepStrictEqual(ctx.vectorSearch.size, 1);
  } finally {
    await ctx.dispose();
  }
});

test("#40 - a failed stale-vector delete is reported by reindex", async () => {
  const ctx = await createContext();
  try {
    await ctx.importText("urn:c", "gamma");
    await ctx.orphan("left behind");
    ctx.vectorSearch.failDelete = true;
    let response;
    await captureErrors(async () => {
      response = await ctx.searchIndex.reindex();
    });
    assert.ok(response!.vectorSync.staleDeleteFailures > 0);
    const errors: string[] = response!.vectorSync.errors;
    assert.ok(errors.some((error) => error.startsWith("purge-world:")));
  } finally {
    await ctx.dispose();
  }
});

test("#168 - an unchanged reindex deletes no vectors, and one that is no longer backed is deleted", async () => {
  const ctx = await createContext();
  try {
    await ctx.importText("urn:e", "epsilon");
    await captureErrors(() => ctx.searchIndex.reindex());
    assert.deepStrictEqual(ctx.vectorSearch.deleted, []);

    await ctx.orphan("left behind");
    await captureErrors(() => ctx.searchIndex.reindex());
    assert.strictEqual(ctx.vectorSearch.deleted.length, 1);
  } finally {
    await ctx.dispose();
  }
});

test("#40 - a healthy reindex reports a clean, complete vector sync", async () => {
  const ctx = await createContext();
  try {
    await ctx.importText("urn:d", "delta");
    const logged = await captureErrors(async () => {
      const response = await ctx.searchIndex.reindex();
      assert.deepStrictEqual(response.vectorSync, {
        enabled: true,
        attempted: 1,
        upserted: 1,
        failedUpserts: 0,
        embeddingFailures: 0,
        staleDeleteFailures: 0,
        errors: [],
      });
    });
    assert.deepStrictEqual(logged, "", "no drift logged when nothing failed");
  } finally {
    await ctx.dispose();
  }
});

test("#40 - without a vector index, vector sync is reported as disabled", async () => {
  const ctx = await createContext(false);
  try {
    await ctx.importText("urn:e", "epsilon");
    const response = await ctx.searchIndex.reindex();
    assert.deepStrictEqual(response.vectorSync.enabled, false);
    assert.deepStrictEqual(response.vectorSync.attempted, 0);
    assert.deepStrictEqual(response.chunkRowCount, 1);
  } finally {
    await ctx.dispose();
  }
});
