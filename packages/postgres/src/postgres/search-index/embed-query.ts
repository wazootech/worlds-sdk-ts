import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";

/** embedQuery returns a pgvector literal or undefined for keyword-only fallback. */
export async function embedQuery(
  query: string,
  embeddingService: EmbeddingService,
  vectorDimensions: number,
): Promise<string | undefined> {
  try {
    const [vector] = await embeddingService.embed([query]);
    if (vector.length !== vectorDimensions) {
      throw new Error(
        `query embedding length ${vector.length} does not match ` +
          `vectorDimensions ${vectorDimensions}`,
      );
    }
    return JSON.stringify(Array.from(vector));
  } catch (error) {
    // Gracefully degrade to keyword-only search if the embedding
    // service fails, mirroring @wazootech/worlds-libsql.
    console.warn(
      `[Search Warning] Embedding service failure. Degrading to ` +
        `keyword-only search fallback. Reason: ${(error as Error).message}`,
    );
  }
}
