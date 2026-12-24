import type { QuadFilter } from "@wazootech/worlds-sdk/quad-store";
import {
  buildIncludeExcludeFilterClauses,
  type SqlStatement,
} from "@wazootech/worlds-sqlite/sql-core";

/** FilterScan names the one condition that finds the quads a candidate read checks. */
export type FilterScan = "subjects" | "predicates" | "graphs" | "world";

/**
 * filterScans lists the ways to find a filter's facts, usually the narrowest
 * first. Reading the world's own quads comes last and works for any filter.
 */
export function filterScans({ include }: QuadFilter): FilterScan[] {
  const keys = ["subjects", "predicates", "graphs"] as const;
  return [...keys.filter((key) => include?.[key]?.length), "world"];
}

/**
 * buildFilterCandidatesStatement selects the distinct chunks of the facts that
 * match `filter`, at most `maxCandidates + 1` of them. It checks at most
 * `maxScanned + 1` quads, which `scan` alone finds: with more conditions, D1
 * could read any number of quads to find a few matches. Every row has the number
 * of quads checked as `scanned`, and one row of NULLs says nothing matched.
 */
export function buildFilterCandidatesStatement(options: {
  filter: QuadFilter;
  scan: FilterScan;
  worldId?: string;
  maxScanned: number;
  maxCandidates: number;
}): SqlStatement {
  const { scan, worldId } = options;
  const { include, exclude } = options.filter;
  const inWorld = {
    whereClauses: worldId ? ["world_id = ?"] : [],
    filterArgs: worldId ? [worldId] : [],
  };
  const first =
    scan === "world"
      ? inWorld
      : buildIncludeExcludeFilterClauses(
          { include: { [scan]: include?.[scan] } },
          { subjects: "s", predicates: "p", graphs: "g" },
        );
  // Without the condition above: D1 allows 100 parameters, and a long list of
  // subjects would count twice.
  const rest = buildIncludeExcludeFilterClauses(
    { include: { ...include, [scan]: undefined }, exclude },
    { subjects: "scanned.s", predicates: "scanned.p", graphs: "scanned.g" },
  );
  if (worldId && scan !== "world") {
    rest.whereClauses.push("scanned.world_id = ?");
    rest.filterArgs.push(worldId);
  }
  // Else SQLite may begin with an index that puts quads without chunks first.
  const byId = worldId && scan === "world" ? " ORDER BY quad_id" : "";
  return {
    sql: `
      WITH scanned AS MATERIALIZED (
        SELECT quad_id, s, p, g${worldId ? ", world_id" : ""}
        FROM quads ${where(first.whereClauses)}${byId}
        LIMIT ${options.maxScanned + 1}
      )
      SELECT total.scanned, matched.*
      FROM (SELECT COUNT(*) AS scanned FROM scanned) AS total
      LEFT JOIN (
        SELECT DISTINCT chunks.subject, chunks.predicate, chunks.graph, chunks.value
        FROM scanned CROSS JOIN chunks ON chunks.quad_id = scanned.quad_id${
          worldId ? " AND chunks.world_id = scanned.world_id" : ""
        }
        ${where(rest.whereClauses)}
        LIMIT ${options.maxCandidates + 1}
      ) AS matched ON TRUE
    `,
    args: [...first.filterArgs, ...rest.filterArgs],
  };
}

function where(clauses: string[]): string {
  return clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
}
