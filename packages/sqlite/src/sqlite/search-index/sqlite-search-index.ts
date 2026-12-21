import type {
  ReindexRequest,
  ReindexResponse,
  SearchIndexInterface,
  SearchRequest,
  SearchResponse,
} from "@wazootech/worlds-sdk/search-index";
import type { SqliteConnectionDriver } from "@/sqlite/sqlite-connection-driver.ts";
import type { SqliteCommitCoreOptions } from "@/sqlite/commit/create-sqlite-commit.ts";
import type { SqliteSearchQueryBuilder } from "./sqlite-search-query-builder.ts";
import type { SqliteSearchPlan } from "./sqlite-search-query-builder.ts";
import { rebuildSqliteSearchIndexFromQuads } from "./rebuild-sqlite-search-index-from-quads.ts";
import {
  fuseSearchRows,
  type RankedRows,
  type SearchRow,
} from "./fuse-search-rows.ts";
import {
  embedQueryVectors,
  selectVectorSpaces,
} from "./sqlite-query-vectors.ts";
import {
  sqliteVectorSpaces,
  type SqliteVectorSpace,
} from "./sqlite-vector-tables.ts";

/** SqliteSearchIndexOptions configures the sqlite search engine. */
export interface SqliteSearchIndexOptions extends SqliteCommitCoreOptions {
  /** connection is the SqliteConnectionDriver wrapping the SQLite handle. */
  connection: SqliteConnectionDriver;

  /** searchQueryBuilder must match the schema and commit path used when materializing chunk vectors. */
  searchQueryBuilder: SqliteSearchQueryBuilder;

  /** limit establishes optional page sizing constraints for search result sets, defaulting to 100. */
  limit?: number;
}

/**
 * SqliteSearchIndex implements the query pathway of the L2 search surface:
 * FTS5 keyword search and sqlite-vec vector search in each model's table,
 * merged by rank with `fuseRanks`. `request.model` or `request.models` picks
 * the models; the first model is the default.
 *
 * Search degrades instead of failing: a model whose query embedding fails is
 * left out, and without the sqlite-vec extension no vec0 SQL is emitted.
 */
export class SqliteSearchIndex implements SearchIndexInterface {
  private readonly spaces: SqliteVectorSpace[];

  public constructor(private readonly options: SqliteSearchIndexOptions) {
    this.spaces = sqliteVectorSpaces({
      embeddingModels: options.embeddingModels,
      embeddingService: options.embeddingService,
      vectorDimensions: options.searchQueryBuilder.vectorDimensions,
    });
  }

  /**
   * search executes a keyword and vector hybrid query against the current
   * index.
   */
  public async search(request: SearchRequest): Promise<SearchResponse> {
    const spaces = selectVectorSpaces(this.spaces, request);
    const vectors = this.options.connection.hasVectorSupport()
      ? await embedQueryVectors(spaces, request.query)
      : [];
    const limit = request.topK ?? this.options.limit ?? 100;
    const plan = this.options.searchQueryBuilder.buildSearchQuery(request, {
      vectors,
      limit,
    });
    return await fuseSearchRows(await this.executePlan(plan), {
      limit,
      minScore: request.minScore ?? 0,
    });
  }

  /**
   * reindex rebuilds FTS/vector chunk rows from durable quads without
   * re-importing graph data. Every model is rebuilt; `request.model` only has
   * to name one of the store's models.
   */
  public async reindex(request?: ReindexRequest): Promise<ReindexResponse> {
    const textSplitter = this.options.textSplitter;
    if (!textSplitter) {
      throw new Error(
        "SqliteSearchIndex reindex requires textSplitter in SqliteSearchIndexOptions",
      );
    }
    if (request?.model)
      selectVectorSpaces(this.spaces, { query: "", model: request.model });

    return await rebuildSqliteSearchIndexFromQuads({
      ...this.options,
      textSplitter,
      include: request?.include ?? this.options.include,
      exclude: request?.exclude ?? this.options.exclude,
      readPageSize: request?.readPageSize,
    });
  }

  private async executePlan(plan: SqliteSearchPlan): Promise<RankedRows[]> {
    const { connection } = this.options;
    const run = async (statement: SqliteSearchPlan["keyword"]) =>
      (await connection.execute(statement!)).rows as unknown as SearchRow[];
    const lists: RankedRows[] = [];
    if (plan.keyword) lists.push({ rows: await run(plan.keyword) });
    for (const vector of plan.vectors) {
      lists.push({
        modelId: vector.modelId,
        table: vector.table,
        rows: await run(vector.statement),
      });
    }
    return lists;
  }
}
