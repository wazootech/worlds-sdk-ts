import {
  checkEmbeddingModels,
  type EmbeddingModel,
  type EmbeddingService,
  modelKey,
} from "@wazootech/worlds-sdk/search-index/embedding-service";

/** LEGACY_VECTOR_TABLE is the vec0 table of a store configured with one `embeddingService`. */
export const LEGACY_VECTOR_TABLE = "chunks_vec";

/** LEGACY_MODEL_ID names that store's one model in search requests and results. */
export const LEGACY_MODEL_ID = "default";

/** SQLITE_MAX_VECTOR_DIMENSIONS is the widest vector sqlite-vec's vec0 accepts. */
export const SQLITE_MAX_VECTOR_DIMENSIONS = 8192;

const TABLE_NAME = /^chunks_vec(_m[0-9a-z]{13})?$/;

/** SqliteVectorTable is one vec0 table: its name, width and distance. */
export interface SqliteVectorTable {
  /** table is `chunks_vec`, or `chunks_vec_<model key>` for a model of `embeddingModels`. */
  table: string;

  /** dimensions is the width of every vector in the table. */
  dimensions: number;

  /** cosine ranks by cosine distance; false keeps vec0's default (L2), as `chunks_vec` always has. */
  cosine: boolean;
}

/** SqliteVectorSpace is a vec0 table together with the model that fills it. */
export interface SqliteVectorSpace extends SqliteVectorTable {
  /** modelId is the model's id, which search requests and results use. */
  modelId: string;

  /** service embeds text with the model. */
  service: EmbeddingService;
}

/** SqliteVectorSpaceOptions are the store options that decide its vector spaces. */
export interface SqliteVectorSpaceOptions {
  /** embeddingModels gives each model its own table, at its own width. */
  embeddingModels?: readonly EmbeddingModel[];

  /** embeddingService is the older one-model form, stored in `chunks_vec`. */
  embeddingService?: EmbeddingService;

  /** vectorDimensions is the width of `chunks_vec`. */
  vectorDimensions: number;
}

/** vectorTableFor returns the vec0 table name of a model of `embeddingModels`. */
export function vectorTableFor(modelId: string): string {
  return `chunks_vec_${modelKey(modelId)}`;
}

/**
 * checkVectorTable throws a RangeError for a table name the store did not
 * make, or a width vec0 refuses. Table names are interpolated into SQL, so
 * only the names this module builds are allowed.
 */
export function checkVectorTable({
  table,
  dimensions,
}: SqliteVectorTable): void {
  if (!TABLE_NAME.test(table)) {
    throw new RangeError(`not a vector table name: ${table}`);
  }
  if (
    !Number.isInteger(dimensions) ||
    dimensions < 1 ||
    dimensions > SQLITE_MAX_VECTOR_DIMENSIONS
  ) {
    throw new RangeError(
      `vector table ${table} has dimensions ${dimensions}; expected an integer in [1, ${SQLITE_MAX_VECTOR_DIMENSIONS}]`,
    );
  }
}

/**
 * sqliteVectorSpaces lists a store's vector spaces: one table per model of
 * `embeddingModels`, ranked by cosine distance, or `chunks_vec` for the older
 * `embeddingService` form, which stays as it was so existing stores need no
 * migration. A store with neither has none.
 */
export function sqliteVectorSpaces(
  options: SqliteVectorSpaceOptions,
): SqliteVectorSpace[] {
  const { embeddingModels, embeddingService } = options;
  if (embeddingModels && embeddingService) {
    throw new RangeError("set embeddingService or embeddingModels, not both");
  }
  if (embeddingModels) {
    checkEmbeddingModels(embeddingModels);
    return embeddingModels.map((model) => ({
      modelId: model.id,
      service: model.service,
      table: vectorTableFor(model.id),
      dimensions: model.dimensions,
      cosine: true,
    }));
  }
  if (!embeddingService) return [];
  return [
    {
      modelId: LEGACY_MODEL_ID,
      service: embeddingService,
      table: LEGACY_VECTOR_TABLE,
      dimensions: options.vectorDimensions,
      cosine: false,
    },
  ];
}

/** legacyVectorTables is the one `chunks_vec` table a builder makes when given no tables. */
export function legacyVectorTables(dimensions: number): SqliteVectorTable[] {
  return [{ table: LEGACY_VECTOR_TABLE, dimensions, cosine: false }];
}

/**
 * configuredVectorTables returns the vec0 tables a store's builders need: one
 * per model of `embeddingModels`, or undefined for the builders' default
 * `chunks_vec`.
 */
export function configuredVectorTables(
  options: SqliteVectorSpaceOptions,
): SqliteVectorTable[] | undefined {
  return options.embeddingModels ? sqliteVectorSpaces(options) : undefined;
}
