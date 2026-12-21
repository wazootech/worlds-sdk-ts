import { checkEmbeddingModels } from "@wazootech/worlds-sdk/search-index/embedding-service";
import type { EmbeddingModel } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { modelKey } from "@wazootech/worlds-sdk/search-index/embedding-service";
import { modelVectorizeIndex } from "./model-vectorize-index.ts";
import { MultiModelVectorSearchIndex } from "./multi-model-vector-search-index.ts";
import type {
  VectorizeIndexLike,
  VectorSearchIndex,
} from "./vector-search-index.ts";
import { DEFAULT_VECTORIZE_DIMENSIONS } from "./vectorize-provisioning.ts";
import { VectorizeVectorSearchIndex } from "./vectorize-vector-search-index.ts";

/**
 * vectorizeSearchIndex returns a world's vector index over a Vectorize
 * binding: one model's vectors as before, or, with `embeddingModels`, one
 * index per model inside the same binding, padded to its width
 * (`vectorizeDimensions`, default 1536) and kept apart by model key.
 */
export function vectorizeSearchIndex(
  index: VectorizeIndexLike,
  worldId: string,
  options: {
    embeddingModels?: readonly EmbeddingModel[];
    embeddingService?: unknown;
    vectorizeDimensions?: number;
  },
): VectorSearchIndex {
  const { embeddingModels } = options;
  if (embeddingModels?.length && options.embeddingService) {
    throw new RangeError("set embeddingService or embeddingModels, not both");
  }
  if (!embeddingModels?.length) {
    return new VectorizeVectorSearchIndex({ index, worldId });
  }
  checkEmbeddingModels(embeddingModels);
  const indexDimensions =
    options.vectorizeDimensions ?? DEFAULT_VECTORIZE_DIMENSIONS;
  return new MultiModelVectorSearchIndex(
    embeddingModels.map((model) => ({
      modelId: model.id,
      service: model.service,
      index: new VectorizeVectorSearchIndex({
        index: modelVectorizeIndex(index, {
          modelKey: modelKey(model.id),
          dimensions: model.dimensions,
          indexDimensions,
        }),
        worldId,
      }),
    })),
  );
}
