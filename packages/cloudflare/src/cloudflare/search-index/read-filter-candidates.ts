import type { QuadFilter } from "@wazootech/worlds-sdk/quad-store";
import { buildIncludeExcludeFilterClauses } from "@wazootech/worlds-sqlite/sql-core";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  buildFilterCandidatesStatement,
  filterScans,
} from "./filter-candidates-sql.ts";

/**
 * MAX_EXACT_CANDIDATES is the most chunks a filter may leave for the search to
 * score each one. Vectorize returns at most 20 vectors per `getByIds` call, so
 * 100 is five calls at once, within the six connections a Worker can open at the
 * same time. 100 vectors of 1,536 dimensions are about 3 MB of JSON.
 */
export const MAX_EXACT_CANDIDATES = 100;

/** MAX_SCANNED_QUADS is the most quads one query checks to find those chunks. */
export const MAX_SCANNED_QUADS = 5000;

/** FilterCandidate is the text of one chunk that a filter lets through. */
export interface FilterCandidate {
  subject: string;
  predicate: string;
  graph: string;
  value: string;
}

/**
 * readFilterCandidates returns every chunk that `filter` lets through. It
 * returns undefined when there is no filter, when there are more than
 * MAX_EXACT_CANDIDATES chunks, or when finding them takes too much reading: at
 * most one query per included criterion and one over the world.
 */
export async function readFilterCandidates(
  options: { connection: D1ConnectionDriver; worldId?: string },
  filter: QuadFilter,
): Promise<FilterCandidate[] | undefined> {
  const { whereClauses } = buildIncludeExcludeFilterClauses(filter, {
    subjects: "s",
    predicates: "p",
    graphs: "g",
  });
  if (whereClauses.length === 0) return undefined;

  for (const scan of filterScans(filter)) {
    const { rows } = await options.connection.execute<
      { scanned: number } & { [K in keyof FilterCandidate]: string | null }
    >(
      buildFilterCandidatesStatement({
        filter,
        scan,
        worldId: options.worldId,
        maxScanned: MAX_SCANNED_QUADS,
        maxCandidates: MAX_EXACT_CANDIDATES,
      }),
    );
    if (rows.length > MAX_EXACT_CANDIDATES) return undefined;
    if (Number(rows[0]?.scanned) > MAX_SCANNED_QUADS) continue;
    return rows
      .filter((row) => row.subject !== null)
      .map(({ subject, predicate, graph, value }) => ({
        subject: String(subject),
        predicate: String(predicate),
        graph: String(graph),
        value: String(value),
      }));
  }
  return undefined;
}
