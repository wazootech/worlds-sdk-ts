import {
  fuseRanks,
  type SearchMode,
  type SearchResult,
} from "@wazootech/worlds-sdk/search-index";
import { buildSearchResultId } from "@/sql-core/mod.ts";
import { LEGACY_VECTOR_TABLE } from "./sqlite-vector-tables.ts";

/** SearchRow is one result row of a keyword or vector statement. */
export interface SearchRow {
  chunk_id: unknown;
  subject: unknown;
  predicate: unknown;
  graph: unknown;
  value: unknown;
}

/** RankedRows are the rows one statement returned, best first. */
export interface RankedRows {
  /** modelId is the model whose vector table ranked the rows; absent for keyword rows. */
  modelId?: string;

  /** table is that model's vec0 table; `chunks_vec` holds the unnamed `embeddingService` model. */
  table?: string;
  rows: SearchRow[];
}

/** FusedSearch is the merged result list and the mode that produced it. */
export interface FusedSearch {
  results: SearchResult[];
  mode?: SearchMode;
}

/**
 * fuseSearchRows merges ranked lists with `fuseRanks`, so every score is on
 * the contract's [0, 1] scale with `scoreType: "rrf"`, whether one list ran
 * or several. Ties keep a stable order by subject. A hit names its model
 * when exactly one vector list ran and ranked it, unless the store has only
 * the unnamed `embeddingService` model.
 */
export async function fuseSearchRows(
  lists: readonly RankedRows[],
  options: { limit: number; minScore: number },
): Promise<FusedSearch> {
  const rowsById = new Map<string, SearchRow>();
  for (const { rows } of lists) {
    for (const row of rows) rowsById.set(String(row.chunk_id), row);
  }
  const scores = fuseRanks(
    lists.map(({ rows }) => rows.map((row) => String(row.chunk_id))),
  );
  const vectorLists = lists.filter((list) => list.modelId !== undefined);
  const soleModel =
    vectorLists.length === 1 && vectorLists[0]!.table !== LEGACY_VECTOR_TABLE
      ? vectorLists[0]
      : undefined;
  const soleModelIds = new Set(
    soleModel?.rows.map((row) => String(row.chunk_id)),
  );
  const ranked = [...scores]
    .filter(([, score]) => score >= options.minScore)
    .sort(
      ([a, scoreA], [b, scoreB]) =>
        scoreB - scoreA ||
        String(rowsById.get(a)!.subject).localeCompare(
          String(rowsById.get(b)!.subject),
        ),
    )
    .slice(0, options.limit);
  const results = await Promise.all(
    ranked.map(async ([chunkId, score]) => {
      const row = rowsById.get(chunkId)!;
      const base = {
        subject: String(row.subject),
        predicate: String(row.predicate),
        graph: String(row.graph),
        text: String(row.value),
      };
      const model = soleModelIds.has(chunkId) ? soleModel?.modelId : undefined;
      return {
        id: await buildSearchResultId(base),
        ...base,
        score,
        scoreType: "rrf" as const,
        ...(model === undefined ? {} : { model }),
      };
    }),
  );
  return { results, mode: modeOf(lists) };
}

function modeOf(lists: readonly RankedRows[]): SearchMode | undefined {
  const keyword = lists.some((list) => list.modelId === undefined);
  const vector = lists.some((list) => list.modelId !== undefined);
  if (keyword && vector) return "hybrid";
  if (vector) return "semantic";
  return keyword ? "keyword" : undefined;
}
