import type { EmbeddingService } from "./embedding-service.ts";

/**
 * FakeEmbeddingService is a deterministic embedder for tests, so they need no
 * key and no network. Every vector is `dimensions` long (32 by default) with a
 * 1 in its first position and zeros elsewhere.
 */
export class FakeEmbeddingService implements EmbeddingService {
  /**
   * @param dimensions the length of every vector, a positive integer.
   */
  public constructor(private readonly dimensions = 32) {
    if (!Number.isInteger(dimensions) || dimensions < 1) {
      throw new RangeError(
        `FakeEmbeddingService dimensions must be a positive integer, got ${dimensions}`,
      );
    }
  }

  /** embed returns one fixed vector per text. */
  public embed(texts: string[]): Promise<Array<Float32Array>> {
    return Promise.resolve(
      texts.map(() => {
        const data = new Float32Array(this.dimensions);
        data[0] = 1;
        return data;
      }),
    );
  }
}
