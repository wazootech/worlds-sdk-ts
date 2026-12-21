import type { SearchRequest } from "@wazootech/worlds-sdk/search-index";
import type { CloudflareSearchIndexOptions } from "./cloudflare-search-index-options.ts";
import type { RankedVectorList } from "./cloudflare-search-index-fusion.ts";
import { searchVectors } from "./search-vectors.ts";
import {
  type ModelVectorSpace,
  MultiModelVectorSearchIndex,
} from "./vector-search/mod.ts";

/** UNNAMED_MODEL_ID is what search requests may call a world's one `embeddingService`. */
const UNNAMED_MODEL_ID = "default";

/**
 * selectModels returns the model spaces a search uses, or undefined for a
 * world without `embeddingModels`, which searches its one `embeddingService`
 * as before. A model the world does not have is a RangeError.
 */
export function selectModels(
  options: CloudflareSearchIndexOptions,
  request: SearchRequest,
): ModelVectorSpace[] | undefined {
  const { vectorSearch } = options;
  if (vectorSearch instanceof MultiModelVectorSearchIndex) {
    return vectorSearch.select(request);
  }
  const known = options.embeddingModels?.length
    ? options.embeddingModels.map((model) => model.id)
    : options.embeddingService
      ? [UNNAMED_MODEL_ID]
      : [];
  const wanted = request.models ?? (request.model ? [request.model] : []);
  const unknown = wanted.find((modelId) => !known.includes(modelId));
  if (unknown !== undefined) {
    throw new RangeError(
      `unknown embedding model ${unknown}; this world has: ${known.join(", ") || "none"}`,
    );
  }
  return undefined;
}

/**
 * searchModelVectors returns one ranked vector list per model searched. A
 * model whose embedding or index fails is logged and comes back empty, so
 * search degrades to the other lists instead of failing.
 */
export async function searchModelVectors(
  options: CloudflareSearchIndexOptions,
  request: SearchRequest,
  topK: number,
): Promise<RankedVectorList[]> {
  const spaces = selectModels(options, request);
  if (!spaces) return [{ hits: await searchOrWarn(options, request, topK) }];
  return await Promise.all(
    spaces.map(async (space) => ({
      modelId: space.modelId,
      hits: await searchOrWarn(
        {
          ...options,
          embeddingService: space.service,
          vectorSearch: space.index,
        },
        request,
        topK,
      ),
    })),
  );
}

async function searchOrWarn(
  options: CloudflareSearchIndexOptions,
  request: SearchRequest,
  topK: number,
) {
  try {
    return await searchVectors(options, request, topK);
  } catch (error) {
    console.warn(
      "[Search Warning] vector query failed; falling back to keyword-only",
      error,
    );
    return [];
  }
}
