import type { SearchRequest } from "@wazootech/worlds-sdk/search-index";
import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";
import type {
  VectorSearchEntry,
  VectorSearchHit,
  VectorSearchIndex,
  VectorSearchQueryOptions,
} from "./vector-search-index.ts";

/** ModelVectorSpace is one embedding model and the vector index holding its vectors. */
export interface ModelVectorSpace {
  /** modelId is the model's id, which search requests and results use. */
  modelId: string;

  /** service embeds text with the model. */
  service: EmbeddingService;

  /** index holds the model's vectors only. */
  index: VectorSearchIndex;
}

/**
 * MultiModelVectorSearchIndex keeps one vector index per embedding model in
 * step. An upsert sends each entry's vector for a model (`entry.vectors`) to
 * that model's index; deletes reach every model. `query` and `getByIds` use
 * the first model; search picks models with `select`.
 */
export class MultiModelVectorSearchIndex implements VectorSearchIndex {
  /** getByIds is missing when the first model's index cannot read vectors. */
  public readonly getByIds?: VectorSearchIndex["getByIds"];

  public constructor(public readonly spaces: readonly ModelVectorSpace[]) {
    if (spaces.length === 0) {
      throw new RangeError("MultiModelVectorSearchIndex needs a model");
    }
    const first = spaces[0]!.index;
    if (first.getByIds) this.getByIds = (ids) => first.getByIds!(ids);
  }

  /**
   * select picks the spaces a search uses: every model in `request.models`,
   * else `request.model`, else the first model. A repeated model is searched
   * once, so it never counts twice in fusion. An unknown model is a
   * RangeError, so a typo never silently searches nothing.
   */
  public select(request: SearchRequest): ModelVectorSpace[] {
    const wanted =
      request.models ?? (request.model ? [request.model] : undefined);
    if (!wanted) return [this.spaces[0]!];
    return [...new Set(wanted)].map((modelId) => {
      const space = this.spaces.find((entry) => entry.modelId === modelId);
      if (!space) {
        const known = this.spaces.map((entry) => entry.modelId).join(", ");
        throw new RangeError(
          `unknown embedding model ${modelId}; this world has: ${known}`,
        );
      }
      return space;
    });
  }

  public query(
    vector: number[],
    options: VectorSearchQueryOptions,
  ): Promise<VectorSearchHit[]> {
    return this.spaces[0]!.index.query(vector, options);
  }

  public async upsert(entries: VectorSearchEntry[]): Promise<void> {
    await Promise.all(
      this.spaces.map(({ modelId, index }) => {
        const own = entries.flatMap((entry) => {
          const vector = entry.vectors?.[modelId];
          return vector ? [{ ...entry, vector, vectors: undefined }] : [];
        });
        return own.length > 0 ? index.upsert(own) : undefined;
      }),
    );
  }

  public async deleteByIds(ids: string[]): Promise<void> {
    await Promise.all(this.spaces.map(({ index }) => index.deleteByIds(ids)));
  }

  public async deleteAll(): Promise<void> {
    await Promise.all(this.spaces.map(({ index }) => index.deleteAll()));
  }
}
