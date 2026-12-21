import { cosineSimilarity } from "@wazootech/worlds-sdk/search-index";
import type { VectorizeIndexLike } from "./vector-search-index.ts";

interface StoredVector {
  values: number[];
  metadata: Record<string, string>;
}

/**
 * CosineVectorize mimics one shared Vectorize index of a fixed width: ids
 * are global, a filter matches vectors whose metadata equals every key,
 * matches rank by cosine, and a vector of another width is refused, as the
 * real index refuses it.
 */
export class CosineVectorize implements VectorizeIndexLike {
  public readonly vectors = new Map<string, StoredVector>();

  public constructor(public readonly dimensions: number) {}

  public query(
    vector: number[],
    options?: { topK?: number; filter?: Record<string, string> },
  ) {
    this.checkWidth(vector);
    const matches = [...this.vectors.entries()]
      .filter(([, stored]) => this.matchesFilter(stored, options?.filter))
      .map(([id, stored]) => ({
        id,
        score: cosineSimilarity(vector, stored.values),
        metadata: stored.metadata,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, options?.topK ?? 10);
    return Promise.resolve({ matches, count: matches.length });
  }

  public upsert(
    vectors: Array<{
      id: string;
      values: number[];
      metadata?: Record<string, string>;
    }>,
  ) {
    for (const vector of vectors) {
      this.checkWidth(vector.values);
      if (vector.id.length > 64) throw new Error(`id too long: ${vector.id}`);
      this.vectors.set(vector.id, {
        values: [...vector.values],
        metadata: vector.metadata ?? {},
      });
    }
    return Promise.resolve();
  }

  public deleteByIds(ids: string[]) {
    for (const id of ids) this.vectors.delete(id);
    return Promise.resolve();
  }

  public getByIds(ids: string[]) {
    return Promise.resolve(
      ids.flatMap((id) => {
        const stored = this.vectors.get(id);
        return stored ? [{ id, values: stored.values }] : [];
      }),
    );
  }

  public deleteByMetadataFilter({
    filter,
  }: {
    filter: Record<string, string>;
  }) {
    for (const [id, stored] of this.vectors) {
      if (this.matchesFilter(stored, filter)) this.vectors.delete(id);
    }
    return Promise.resolve();
  }

  private matchesFilter(
    stored: StoredVector,
    filter: Record<string, string> = {},
  ): boolean {
    return Object.entries(filter).every(
      ([key, value]) => stored.metadata[key] === value,
    );
  }

  private checkWidth(values: ArrayLike<number>): void {
    if (values.length !== this.dimensions) {
      throw new Error(
        `vector width ${values.length} does not match the index (${this.dimensions})`,
      );
    }
  }
}
