import type * as rdfjs from "@rdfjs/types";
import {
  checkEmbeddingModels,
  type EmbeddingModel,
} from "../embedding-service/embedding-model.ts";
import type { EmbeddingService } from "../embedding-service/embedding-service.ts";
import {
  chunkQuads,
  type ChunkRowPayload,
  type TextSplitterInterface,
} from "./chunk-quads.ts";

/** EmbeddedChunk is a chunk row ready to write, with its vector when one was computed. */
export interface EmbeddedChunk {
  /** chunk is the chunk row payload from chunkQuads. */
  chunk: ChunkRowPayload;

  /** ftsValue is the text the keyword index stores; today the chunk's own text. */
  ftsValue: string;

  /**
   * vector is the embedding of `ftsValue`, absent when none was computed. With
   * `embeddingModels`, it is the first model's vector.
   */
  vector?: Float32Array | number[];

  /** vectors holds one embedding of `ftsValue` per model id, with `embeddingModels`. */
  vectors?: Record<string, Float32Array | number[]>;
}

/** ChunkAndEmbedOptions configures chunking and the optional embedding pass. */
export interface ChunkAndEmbedOptions {
  /** textSplitter slices long literals into chunks. */
  textSplitter: TextSplitterInterface;

  /** embeddingService computes vectors; without one, rows carry no vectors. */
  embeddingService?: EmbeddingService;

  /**
   * embeddingModels embeds every chunk once per model, into `vectors`. Each
   * vector must be its model's width. Set it or `embeddingService`, not both.
   */
  embeddingModels?: readonly EmbeddingModel[];

  /**
   * ftsValueOf derives the keyword-index text (and the text that is embedded)
   * from a chunk. Defaults to the chunk's own text, which is what the SQL
   * backends store; `@wazootech/worlds-indexeddb` lowercases it.
   */
  ftsValueOf?: (chunk: ChunkRowPayload) => string;

  /** vectorDimensions rejects an embedding of any other length. Unchecked when omitted. */
  vectorDimensions?: number;
}

/** ChunkAndEmbedResult is what a backend writes for a set of novel quads. */
export interface ChunkAndEmbedResult {
  /** rows are the chunk rows to write; empty when no quad has textual content. */
  rows: EmbeddedChunk[];
}

/**
 * chunkAndEmbedQuads chunks the textual literals of `quads` and embeds them,
 * entirely before the caller opens a write. Chunking and embedding call out to
 * a splitter and an external service, so doing them first means a failure
 * writes nothing. An embedding failure always rejects, so the caller can retry;
 * there is no keyword-only fallback. The embedding call receives the de-duplicated chunk texts, as
 * in `@wazootech/worlds-libsql`, the reference backend.
 */
export async function chunkAndEmbedQuads(
  quads: rdfjs.Quad[],
  quadIds: string[],
  options: ChunkAndEmbedOptions,
): Promise<ChunkAndEmbedResult> {
  let chunks: ChunkRowPayload[];
  try {
    chunks = await chunkQuads(quads, options.textSplitter, quadIds);
  } catch (cause) {
    throw new Error("failed to chunk novel textual facts", { cause });
  }
  const rows: EmbeddedChunk[] = chunks.map((chunk) => ({
    chunk,
    ftsValue: options.ftsValueOf?.(chunk) ?? chunk.value,
  }));
  if (options.embeddingService && options.embeddingModels) {
    throw new RangeError("set embeddingService or embeddingModels, not both");
  }
  if (options.embeddingModels) checkEmbeddingModels(options.embeddingModels);
  if (rows.length === 0) return { rows };
  if (options.embeddingModels?.length) {
    return { rows: await embedPerModel(rows, options.embeddingModels) };
  }
  if (!options.embeddingService) return { rows };

  try {
    const vectors = await embedUnique(
      rows,
      options.embeddingService,
      options.vectorDimensions,
    );
    return {
      rows: rows.map((row) => ({ ...row, vector: vectors.get(row.ftsValue) })),
    };
  } catch (cause) {
    throw new Error("failed to vectorize literal chunk blocks", { cause });
  }
}

/** embedPerModel embeds the rows with every model, one call per model. */
async function embedPerModel(
  rows: EmbeddedChunk[],
  models: readonly EmbeddingModel[],
): Promise<EmbeddedChunk[]> {
  const byModel = await Promise.all(
    models.map(async (model) => {
      try {
        return await embedUnique(rows, model.service, model.dimensions);
      } catch (cause) {
        throw new Error(
          `failed to vectorize literal chunk blocks with model ${model.id}`,
          { cause },
        );
      }
    }),
  );
  return rows.map((row) => {
    const vectors = Object.fromEntries(
      models.map((model, i) => [model.id, byModel[i]!.get(row.ftsValue)!]),
    );
    return { ...row, vector: vectors[models[0]!.id], vectors };
  });
}

async function embedUnique(
  rows: EmbeddedChunk[],
  service: EmbeddingService,
  dimensions: number | undefined,
): Promise<Map<string, Float32Array | number[]>> {
  const texts = [
    ...new Set(rows.flatMap(({ chunk, ftsValue }) => [ftsValue, chunk.value])),
  ];
  const vectors = await service.embed(texts);
  for (const vector of vectors) {
    if (dimensions !== undefined && vector.length !== dimensions) {
      throw new Error(
        `embedding length ${vector.length} does not match configured vectorDimensions ${dimensions}`,
      );
    }
  }
  return new Map(texts.map((text, i) => [text, vectors[i]!]));
}
