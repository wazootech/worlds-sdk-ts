import type { EmbeddingService } from "@wazootech/worlds-sdk/search-index/embedding-service";

/**
 * rememberEmbeddings embeds each text once, however often a commit is planned.
 * Embedding is the slow and paid part, and the longer an attempt takes, the likelier
 * another write gets in between.
 */
export function rememberEmbeddings(
  service: EmbeddingService,
): EmbeddingService {
  const known = new Map<string, Float32Array | number[]>();
  return {
    async embed(texts) {
      const unknown = texts.filter((text) => !known.has(text));
      if (unknown.length > 0) {
        const vectors = await service.embed(unknown);
        vectors.forEach((vector, i) => known.set(unknown[i]!, vector));
      }
      return texts.map((text) => known.get(text)!);
    },
  };
}
