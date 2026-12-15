import assert from "node:assert/strict";
import test from "node:test";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { FakeEmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { D1RdfjsStore } from "@/cloudflare/rdfjs-store/mod.ts";
import { D1QuadStore } from "@/cloudflare/quad-store/mod.ts";
import { D1SearchQueryBuilder } from "@/cloudflare/search-index/d1-search-query-builder.ts";
import { D1SearchIndexProjector } from "@/cloudflare/search-index/d1-search-index-projector.ts";
import {
  type VectorizeIndexLike,
  VectorizeVectorSearchIndex,
} from "@/cloudflare/search-index/vector-search/mod.ts";
import { createTestD1 } from "@/cloudflare/d1-test-substrate.ts";
import {
  createQuad,
  literal,
  namedNode,
} from "@/cloudflare/search-index/cloudflare-search-index-hybrid-test-helpers.ts";
import { purgeWorld } from "@/cloudflare/purge-world.ts";

const WORLD = "w-vectorize";

/**
 * VectorizeLike is shaped like Cloudflare's real Vectorize binding: it can
 * delete only by id, with no deleteByMetadataFilter (worlds-cloudflare#165).
 */
class VectorizeLike implements VectorizeIndexLike {
  public readonly vectors = new Map<string, Record<string, string>>();

  public query() {
    return Promise.resolve({ matches: [], count: 0 });
  }

  public upsert(
    vectors: Array<{ id: string; metadata?: Record<string, string> }>,
  ) {
    for (const { id, metadata } of vectors)
      this.vectors.set(id, metadata ?? {});
    return Promise.resolve();
  }

  public deleteByIds(ids: string[]) {
    for (const id of ids) this.vectors.delete(id);
    return Promise.resolve();
  }

  /** values lists the stored chunk texts, which is what a stale vector would leak. */
  public values(): string[] {
    return [...this.vectors.values()].map((metadata) => metadata.value!).sort();
  }
}

async function createWorld() {
  const substrate = await createTestD1();
  const store = new D1RdfjsStore({
    connection: substrate.connection,
    worldId: WORLD,
  });
  await store.ensureSchema();
  const binding = new VectorizeLike();
  const vectorSearch = new VectorizeVectorSearchIndex({
    index: binding,
    worldId: WORLD,
  });
  const searchQueryBuilder = new D1SearchQueryBuilder(32, { worldId: WORLD });
  const projector = new D1SearchIndexProjector({
    connection: substrate.connection,
    searchQueryBuilder,
    textSplitter: new RecursiveCharacterTextSplitter({ chunkSize: 1000 }),
    embeddingService: new FakeEmbeddingService(),
    vectorSearch,
    worldId: WORLD,
  });
  const quadStore = new D1QuadStore({
    connection: substrate.connection,
    store,
    searchQueryBuilder,
    searchIndexProjector: projector,
    searchIndexOnImport: "incremental",
    worldId: WORLD,
  });
  return { substrate, binding, vectorSearch, quadStore };
}

const says = (subject: string, text: string) =>
  createQuad(namedNode(subject), namedNode("urn:says"), literal(text));

test("#165 - purgeWorld deletes a world's vectors from a binding that can only delete by id", async () => {
  const { substrate, binding, vectorSearch, quadStore } = await createWorld();
  try {
    await quadStore.import({
      source: {
        kind: "quads",
        quads: [says("urn:a", "alpha"), says("urn:b", "beta")],
      },
    });
    assert.deepStrictEqual(binding.values(), ["alpha", "beta"]);
    const result = await purgeWorld({
      connection: substrate.connection,
      worldId: WORLD,
      vectorSearch,
    });
    assert.deepStrictEqual(result, {
      vectorsPurged: true,
      vectorsSkipped: false,
    });
    assert.deepStrictEqual(binding.values(), []);
  } finally {
    await substrate.dispose();
  }
});

test("#165 - a replace import removes the replaced content's vectors and keeps the new ones", async () => {
  const { substrate, binding, quadStore } = await createWorld();
  try {
    await quadStore.import({
      source: { kind: "quads", quads: [says("urn:a", "old text")] },
    });
    await quadStore.import({
      mode: "replace",
      source: { kind: "quads", quads: [says("urn:b", "new text")] },
    });
    assert.deepStrictEqual(binding.values(), ["new text"]);
  } finally {
    await substrate.dispose();
  }
});
