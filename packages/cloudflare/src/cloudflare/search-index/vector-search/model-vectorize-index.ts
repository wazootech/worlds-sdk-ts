import type { VectorizeIndexLike } from "./vector-search-index.ts";

/** MODEL_KEY_PROPERTY is the metadata key that keeps each model's vectors apart. */
export const MODEL_KEY_PROPERTY = "model_key";

/** ModelVectorizeOptions place one embedding model in a shared Vectorize index. */
export interface ModelVectorizeOptions {
  /** modelKey is the model's `modelKey(id)`; it tags each vector and suffixes its id. */
  modelKey: string;

  /** dimensions is the model's width. */
  dimensions: number;

  /** indexDimensions is the Vectorize index's width; narrower vectors are padded with zeros. */
  indexDimensions: number;
}

/**
 * modelVectorizeIndex lets several embedding models share one Vectorize
 * index, which has a single fixed width. Each vector is padded with zeros to
 * that width, which leaves cosine similarity unchanged, and is tagged with
 * the model's key. Queries match only the model's own vectors, and ids get
 * the key as a suffix (45 + 15 characters, under Vectorize's 64), so two
 * models never overwrite each other. Reads return the model's own width.
 *
 * Filtering on `model_key` needs a metadata index on it, as `world_id` has.
 * Deleting by metadata stays world-wide: it removes every model's vectors.
 */
export function modelVectorizeIndex(
  index: VectorizeIndexLike,
  options: ModelVectorizeOptions,
): VectorizeIndexLike {
  const { modelKey, dimensions, indexDimensions } = options;
  if (dimensions > indexDimensions) {
    throw new RangeError(
      `embedding model width ${dimensions} is wider than the Vectorize index (${indexDimensions})`,
    );
  }
  const suffix = `.${modelKey}`;
  const toIndexId = (id: string) => `${id}${suffix}`;
  const fromIndexId = (id: string) =>
    id.endsWith(suffix) ? id.slice(0, -suffix.length) : id;
  const pad = (values: ArrayLike<number>) => {
    if (values.length !== dimensions) {
      throw new RangeError(
        `vector length ${values.length} does not match the model width ${dimensions}`,
      );
    }
    return Array.from({ length: indexDimensions }, (_, at) =>
      at < values.length ? values[at]! : 0,
    );
  };
  const adapted: VectorizeIndexLike = {
    query: async (vector, queryOptions) => {
      const result = await index.query(pad(vector), {
        ...queryOptions,
        filter: { ...queryOptions?.filter, [MODEL_KEY_PROPERTY]: modelKey },
      });
      return {
        ...result,
        matches: result.matches.map((match) => ({
          ...match,
          id: fromIndexId(match.id),
        })),
      };
    },
    upsert: (vectors) =>
      index.upsert(
        vectors.map((vector) => ({
          id: toIndexId(vector.id),
          values: pad(vector.values),
          metadata: { ...vector.metadata, [MODEL_KEY_PROPERTY]: modelKey },
        })),
      ),
    deleteByIds: (ids) => index.deleteByIds(ids.map(toIndexId)),
  };
  if (index.getByIds) {
    const read = index.getByIds.bind(index);
    adapted.getByIds = async (ids) =>
      (await read(ids.map(toIndexId))).map(({ id, values }) => ({
        id: fromIndexId(id),
        values: Array.from(values).slice(0, dimensions),
      }));
  }
  if (index.deleteByMetadataFilter) {
    adapted.deleteByMetadataFilter = index.deleteByMetadataFilter.bind(index);
  }
  return adapted;
}
