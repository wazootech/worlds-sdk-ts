import type { EmbeddingService } from "./embedding-service.ts";

/**
 * EmbeddingModel is one vector space a world can search: a model's id, the
 * width of its vectors, and the service that embeds text with it. A world can
 * use several models, of any widths, including several of the same width.
 */
export interface EmbeddingModel {
  /**
   * id names the model, such as `openai/text-embedding-3-small`. Vectors from
   * two models never compare, so each id is its own vector space.
   */
  id: string;

  /** dimensions is the length of every vector `service` returns. */
  dimensions: number;

  /** service embeds text with this model. */
  service: EmbeddingService;
}

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK_64 = 0xffffffffffffffffn;

/**
 * modelKey returns a short key for a model id that stores can write next to
 * each vector: "m" and 13 base-36 digits of the id's 64-bit FNV-1a hash. It is
 * stable across runtimes and releases, because stored vectors are found by it.
 * It is not a secret and not collision-proof; `checkEmbeddingModels` rejects
 * two models of one world whose keys collide.
 */
export function modelKey(id: string): string {
  let hash = FNV_OFFSET;
  for (const byte of new TextEncoder().encode(id)) {
    hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & MASK_64;
  }
  return `m${hash.toString(36).padStart(13, "0")}`;
}

/**
 * checkEmbeddingModels throws a RangeError when a world's models cannot be
 * used together: an empty id, a width that is not a positive integer, or two
 * models with the same id or the same key.
 */
export function checkEmbeddingModels(models: readonly EmbeddingModel[]): void {
  const keys = new Map<string, string>();
  for (const { id, dimensions } of models) {
    if (id.trim() === "") {
      throw new RangeError("embedding model id must not be empty");
    }
    if (!Number.isInteger(dimensions) || dimensions < 1) {
      throw new RangeError(
        `embedding model ${id} has dimensions ${dimensions}; expected a positive integer`,
      );
    }
    const key = modelKey(id);
    const other = keys.get(key);
    if (other !== undefined) {
      throw new RangeError(
        other === id
          ? `embedding model ${id} is listed twice`
          : `embedding models ${other} and ${id} have the same key ${key}`,
      );
    }
    keys.set(key, id);
  }
}
