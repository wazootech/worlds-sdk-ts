import type * as rdfjs from "@rdfjs/types";
import { hashQuad } from "@wazootech/worlds-sdk/quad-store";
import { DataFactory } from "@wazootech/sparql-engine/data-model";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import {
  buildMatchFewQuads,
  buildMatchQuadById,
  buildMatchQuadsAmong,
} from "@/cloudflare/quad-store/d1-quad-small-sql.ts";
import { buildD1QuadPatternWhereClause } from "@/cloudflare/quad-store/d1-quad-where-sql.ts";
import type {
  D1QuadPattern,
  QuadRow,
} from "@/cloudflare/quad-store/d1-quad-sql-types.ts";

/**
 * GRAPH_LOOK is how many quads of a term to look at before those of its graph.
 * Most subjects have fewer.
 */
const GRAPH_LOOK = 100;

/**
 * FIRST_LOOK is how many quads to look at first for a subject and object, and
 * GROWTH how many times more to look at next.
 */
const FIRST_LOOK = 10;
const GROWTH = 10;

/** SmallMatchRead says what to look for, and how much one query may look at and return. */
export interface SmallMatchRead {
  connection: D1ConnectionDriver;
  worldId?: string;
  pattern: D1QuadPattern;
  scanLimit: number;
  readBytes: number;
}

/**
 * readSmallMatch returns all the rows of a match, by quad id, if few rows need
 * to be read to find them, and undefined if not. A page can read the whole world
 * to find a few quads. It does not look for a predicate or graph alone, which
 * rarely has a small match, nor for what a world index finds without other rows.
 */
export async function readSmallMatch(
  read: SmallMatchRead,
): Promise<QuadRow[] | undefined> {
  const { subject, predicate, object, graph } = read.pattern;
  if (!subject && !object) return undefined;
  const stored = await readById(read);
  if (stored) return [stored];
  const most = Math.max(1, Math.floor(read.scanLimit));
  if (!(read.worldId && read.connection.worldIndexed)) {
    return await readFew(read, most);
  }
  if (!subject || !object) {
    // A page finds them by the term. A named graph can have far fewer quads.
    if (graph?.termType !== "NamedNode") return undefined;
    return (
      (await readTerm(read, subject ? "subject" : "object", GRAPH_LOOK)) ??
      (await readTerm(read, "graph", GRAPH_LOOK))
    );
  }
  // Any of these can have one quad or thousands: both terms together in all
  // worlds, and the subject or object in this one. So look at a few rows of
  // each, then at more, and stop at the first that ends. The first gets fewer
  // rows, since most of them would be of other worlds.
  for (let limit = Math.min(FIRST_LOOK, most); ; limit *= GROWTH) {
    limit = Math.min(limit, most);
    const inAll = limit === most ? most : Math.ceil(limit / 4);
    const rows =
      (await readAmong(read, { subject, predicate, object }, inAll)) ??
      (await readTerm(read, "subject", limit)) ??
      (await readTerm(read, "object", limit));
    if (rows || limit === most) return rows;
  }
}

/**
 * readById finds a whole quad by the id that it has as a hash. A row can have
 * another id, from an older version, so not finding it says nothing.
 */
async function readById(read: SmallMatchRead): Promise<QuadRow | undefined> {
  const id = wholeQuadId(read.pattern);
  if (!id) return undefined;
  const { rows } = await read.connection.execute<QuadRow>(
    buildMatchQuadById(read.pattern, id, read.readBytes, read.worldId),
  );
  return rows[0];
}

/** wholeQuadId is the id of a pattern without open positions. */
function wholeQuadId(pattern: D1QuadPattern): string | undefined {
  const { subject, predicate, object, graph } = pattern;
  if (!subject || !predicate || !object || !graph) return undefined;
  if (object.termType === "Literal" && object.language && !object.direction) {
    // A row from before directions were stored matches this too, under the id
    // of the literal with its direction.
    return undefined;
  }
  try {
    return hashQuad(
      DataFactory.quad(
        subject as rdfjs.Quad_Subject,
        predicate as rdfjs.Quad_Predicate,
        object as rdfjs.Quad_Object,
        graph as rdfjs.Quad_Graph,
      ),
    );
  } catch {
    return undefined; // Not a quad that can be stored, such as a literal subject.
  }
}

/** readFew looks the terms up in all worlds. */
async function readFew(
  { connection, pattern, readBytes, worldId }: SmallMatchRead,
  limit: number,
): Promise<QuadRow[] | undefined> {
  const { rows } = await connection.execute<QuadRow>(
    buildMatchFewQuads(
      pattern,
      { limit, maxRowBytes: readBytes / limit },
      worldId,
    ),
  );
  return Number(rows[0]?.scanned) < limit ? matched(rows) : undefined;
}

/** readTerm looks through the world's quads of the subject, object or graph. */
function readTerm(
  read: SmallMatchRead,
  by: "subject" | "object" | "graph",
  limit: number,
): Promise<QuadRow[] | undefined> {
  const { predicate, [by]: term } = read.pattern;
  return readAmong(read, { predicate, [by]: term }, limit, read.worldId);
}

/** readAmong looks through the quads with these terms, in one world or in all. */
async function readAmong(
  { connection, pattern, readBytes, worldId }: SmallMatchRead,
  terms: Partial<D1QuadPattern>,
  limit: number,
  inWorld?: string,
): Promise<QuadRow[] | undefined> {
  const { conditions, args } = buildD1QuadPatternWhereClause(pattern);
  const { rows } = await connection.execute<QuadRow>(
    buildMatchQuadsAmong(
      terms,
      {
        conditions: [...conditions, "world_id = ?"],
        args: [...args, worldId!],
      },
      { limit, maxRowBytes: readBytes / limit },
      inWorld,
    ),
  );
  return rows.length < limit ? matched(rows) : undefined;
}

/** matched are the rows that hold a quad, sorted as `ORDER BY quad_id` does. */
function matched(rows: QuadRow[]): QuadRow[] {
  return rows
    .filter((row) => row.id !== null)
    .sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
}
