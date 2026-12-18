import { cosineSimilarity } from "@wazootech/worlds-sdk/search-index";
import type { VectorizeIndexLike } from "./vector-search/mod.ts";

type Stored = Parameters<VectorizeIndexLike["upsert"]>[0][number];

/**
 * LimitedVectorize ranks by cosine after its metadata filter, as Vectorize does,
 * and rejects what Vectorize rejects: over 50 results with metadata, over 20 ids
 * per read. It counts the calls.
 */
export class LimitedVectorize implements VectorizeIndexLike {
  public readonly calls = { query: 0, getByIds: 0 };
  private readonly stored = new Map<string, Stored>();

  public query: VectorizeIndexLike["query"] = async (vector, options) => {
    this.calls.query++;
    const topK = options?.topK ?? 5;
    if (topK > 50) throw new Error(`topK ${topK} is over 50`);
    const matches = [...this.stored.values()]
      .filter(({ metadata }) =>
        Object.entries(options?.filter ?? {}).every(
          ([key, value]) => metadata?.[key] === value,
        ),
      )
      .map(({ id, values, metadata }) => ({
        id,
        metadata,
        score: cosineSimilarity(vector, values),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
    return { matches, count: matches.length };
  };

  public async upsert(vectors: Stored[]) {
    for (const vector of vectors) this.stored.set(vector.id, vector);
  }

  public async deleteByIds(ids: string[]) {
    for (const id of ids) this.stored.delete(id);
  }

  public getByIds: VectorizeIndexLike["getByIds"] = async (ids) => {
    this.calls.getByIds++;
    if (ids.length > 20) throw new Error("too many ids in payload");
    // Not in the order asked for.
    return [...this.stored.values()].filter(({ id }) => ids.includes(id));
  };
}
