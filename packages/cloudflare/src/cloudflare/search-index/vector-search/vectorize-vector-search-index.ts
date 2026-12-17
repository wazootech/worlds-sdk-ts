import type {
  VectorizeIndexLike,
  VectorSearchEntry,
  VectorSearchHit,
  VectorSearchIndex,
  VectorSearchQueryOptions,
} from "./vector-search-index.ts";
import { physicalVectorId } from "./physical-vector-id.ts";
import { VECTORIZE_FILTERABLE_PROPERTY } from "./vectorize-provisioning.ts";

/** RESULT_ID_KEY is the metadata key carrying the contract search-result id. */
const RESULT_ID_KEY = "result_id";

/** WORLD_ID_KEY is the filterable metadata key that scopes vectors per world. */
const WORLD_ID_KEY = VECTORIZE_FILTERABLE_PROPERTY;

/**
 * MAX_IDS_PER_READ is the most ids one `getByIds` call accepts. Cloudflare's
 * limits page leaves it out; the API rejects more with error 40007, "max id count
 * is 20".
 */
const MAX_IDS_PER_READ = 20;

/**
 * MAX_TOP_K_WITH_METADATA is the most results one query returns with metadata,
 * per Cloudflare's Vectorize limits (100 without it). A query needs the
 * metadata to map each hit back to its fact, so it asks for at most this many.
 */
const MAX_TOP_K_WITH_METADATA = 50;

/**
 * VectorizeVectorSearchIndex implements VectorSearchIndex over a Cloudflare
 * Vectorize binding.
 *
 * One Vectorize index is shared by every world, so this class is where world
 * isolation is enforced rather than left to callers (worlds-cloudflare#41):
 *
 * - it cannot be constructed without a `worldId`;
 * - every upserted vector carries `world_id`, and a conflicting one is refused;
 * - every query is filtered on `world_id`, ANDed with any caller filter;
 * - physical vector ids are namespaced by world. Contract search-result ids
 *   are derived from the chunk quad alone, so two worlds holding the same
 *   triple text would otherwise share an id and overwrite or delete each
 *   other's vectors. The contract id travels in `result_id` metadata and is
 *   what callers see in hits and pass to `deleteByIds`.
 *
 * The underlying index must be provisioned with `world_id` registered as a
 * filterable metadata property (wrangler `vectorize create` with a metadata
 * index config).
 */
export class VectorizeVectorSearchIndex implements VectorSearchIndex {
  private readonly worldId: string;

  /** getByIds is missing when the binding cannot read vectors. */
  public readonly getByIds?: VectorSearchIndex["getByIds"];

  public constructor(
    private readonly options: {
      index: VectorizeIndexLike;
      /** worldId scopes every write, query and delete; required. */
      worldId: string;
    },
  ) {
    if (typeof options.worldId !== "string" || options.worldId.length === 0) {
      throw new Error(
        "VectorizeVectorSearchIndex requires a worldId: the Vectorize index is shared across worlds",
      );
    }
    this.worldId = options.worldId;
    if (options.index.getByIds) this.getByIds = (ids) => this.readByIds(ids);
  }

  public async query(
    vector: number[],
    options: VectorSearchQueryOptions,
  ): Promise<VectorSearchHit[]> {
    const requested = options.filter?.[WORLD_ID_KEY];
    if (requested !== undefined && requested !== this.worldId) {
      throw new Error(
        `Vector query filter targets world ${requested}, but this index is scoped to ${this.worldId}`,
      );
    }
    const result = await this.options.index.query(vector, {
      topK: Math.min(options.topK, MAX_TOP_K_WITH_METADATA),
      filter: { ...options.filter, [WORLD_ID_KEY]: this.worldId },
      returnValues: false,
      returnMetadata: true,
    });
    return result.matches.map((match) => {
      const metadata = metadataToRecord(match.metadata);
      return {
        id: metadata?.[RESULT_ID_KEY] ?? match.id,
        score: typeof match.score === "number" ? match.score : 0,
        metadata,
      };
    });
  }

  public async upsert(entries: VectorSearchEntry[]): Promise<void> {
    if (entries.length === 0) return;
    const vectors = [];
    for (const entry of entries) {
      const stated = entry.metadata[WORLD_ID_KEY];
      if (stated !== undefined && stated !== this.worldId) {
        throw new Error(
          `Vector ${entry.id} is labelled for world ${stated}, but this index is scoped to ${this.worldId}`,
        );
      }
      vectors.push({
        id: await physicalVectorId(this.worldId, entry.id),
        values: Array.from(entry.vector),
        metadata: {
          ...entry.metadata,
          [WORLD_ID_KEY]: this.worldId,
          [RESULT_ID_KEY]: entry.id,
        },
      });
    }
    await this.options.index.upsert(vectors);
  }

  public async deleteByIds(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.options.index.deleteByIds(
      await Promise.all(ids.map((id) => physicalVectorId(this.worldId, id))),
    );
  }

  /** readByIds reads vectors with as many calls at once as the ids need. */
  private async readByIds(ids: string[]) {
    const resultIds = new Map<string, string>();
    for (const id of ids)
      resultIds.set(await physicalVectorId(this.worldId, id), id);
    const physicalIds = [...resultIds.keys()];
    const reads = [];
    for (let at = 0; at < physicalIds.length; at += MAX_IDS_PER_READ) {
      const page = physicalIds.slice(at, at + MAX_IDS_PER_READ);
      reads.push(this.options.index.getByIds!(page));
    }
    return (await Promise.all(reads))
      .flat()
      .map(({ id, values }) => ({ id: resultIds.get(id)!, vector: values }));
  }

  public async deleteAll(): Promise<void> {
    const deleter = this.options.index.deleteByMetadataFilter;
    if (typeof deleter !== "function") {
      throw new Error(
        "deleteAll requires a Vectorize binding with deleteByMetadataFilter (and a metadata index on world_id); upgrade the binding and re-provision the metadata index",
      );
    }
    // Vectorize processes deletes asynchronously; an upsert of the same id
    // racing a pending delete is resolved by last-write-wins per id, so a
    // deleteAll followed immediately by a reindex re-upsert is safe. The
    // eventual window means removed content can still surface for a short
    // period — the same window the stale-vector bug (worlds-cloudflare#71
    // item 3) had, but now bounded by the reindex instead of unbounded.
    await deleter.call(this.options.index, {
      filter: { [WORLD_ID_KEY]: this.worldId },
    });
  }
}

function metadataToRecord(
  metadata: unknown,
): Record<string, string> | undefined {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    return undefined;
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(
    metadata as Record<string, unknown>,
  )) {
    result[key] = String(value);
  }
  return result;
}
