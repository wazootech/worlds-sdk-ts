import { cosineSimilarity } from "@wazootech/worlds-sdk/search-index";
import type {
  VectorSearchEntry,
  VectorSearchHit,
  VectorSearchIndex,
  VectorSearchQueryOptions,
} from "./vector-search-index.ts";

/**
 * FakeVectorSearchIndex is an in-memory cosine-similarity VectorSearchIndex
 * for tests. Deterministic and dependency-free: cosine is exact, equal scores
 * keep insertion order (stable sort), and filters match metadata exactly.
 */
export class FakeVectorSearchIndex implements VectorSearchIndex {
  private readonly entries = new Map<string, VectorSearchEntry>();

  public constructor(private readonly worldId?: string) {}

  public get size(): number {
    return this.entries.size;
  }

  public has(id: string): boolean {
    return this.entries.has(id);
  }

  public query(
    vector: number[],
    options: VectorSearchQueryOptions,
  ): Promise<VectorSearchHit[]> {
    const scored: Array<{ entry: VectorSearchEntry; score: number }> = [];
    for (const entry of this.entries.values()) {
      if (
        options.filter &&
        !hasMatchingFilter(entry.metadata, options.filter)
      ) {
        continue;
      }
      scored.push({ entry, score: cosineSimilarity(vector, entry.vector) });
    }
    scored.sort((a, b) => b.score - a.score);
    return Promise.resolve(
      scored.slice(0, options.topK).map(({ entry, score }) => ({
        id: entry.id,
        score,
        metadata: { ...entry.metadata },
      })),
    );
  }

  public upsert(entries: VectorSearchEntry[]): Promise<void> {
    for (const entry of entries) {
      this.entries.set(entry.id, entry);
    }
    return Promise.resolve();
  }

  public deleteByIds(ids: string[]): Promise<void> {
    for (const id of ids) {
      this.entries.delete(id);
    }
    return Promise.resolve();
  }

  public getByIds(ids: string[]): Promise<VectorSearchEntry[]> {
    return Promise.resolve(
      ids.flatMap((id) => {
        const entry = this.entries.get(id);
        return entry ? [entry] : [];
      }),
    );
  }

  /**
   * deleteAll clears the vectors this instance owns. With a worldId (matching
   * the world-scoped Vectorize implementation) only that world's entries go;
   * without one the fake holds a single world by convention, so all entries
   * go and upserts re-populate on the next projection.
   */
  public deleteAll(): Promise<void> {
    if (this.worldId === undefined) {
      this.entries.clear();
    } else {
      for (const [id, entry] of this.entries) {
        if (entry.metadata["world_id"] === this.worldId) {
          this.entries.delete(id);
        }
      }
    }
    return Promise.resolve();
  }
}

function hasMatchingFilter(
  metadata: Record<string, string>,
  filter: Record<string, string>,
): boolean {
  for (const [key, value] of Object.entries(filter)) {
    if (metadata[key] !== value) return false;
  }
  return true;
}
