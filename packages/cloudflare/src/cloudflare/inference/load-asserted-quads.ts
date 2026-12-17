import type * as rdfjs from "@rdfjs/types";
import type { D1ConnectionDriver } from "@/cloudflare/d1/d1-connection-driver.ts";
import { quadFromD1Row } from "@/cloudflare/d1/d1-quad-row.ts";
import { hashQuads } from "@wazootech/worlds-sdk/quad-store";
import {
  buildMeasureAssertedQuads,
  buildSelectAssertedQuadsPage,
} from "@/cloudflare/quad-store/d1-quad-query-builder.ts";
import {
  type InferenceLimits,
  InferenceSizeGuardError,
} from "./inference-limits.ts";
import { quadBytes } from "./quad-bytes.ts";

const PAGE_SIZE = 1000;

/** AssertedSize is how much a world holds that the reasoner has to read. */
export interface AssertedSize {
  quads: number;
  bytes: number;
}

/** measureQuads is the size of quads that are not stored yet. */
export function measureQuads(quads: readonly rdfjs.Quad[]): AssertedSize {
  let bytes = 0;
  for (const quad of quads) bytes += quadBytes(quad);
  return { quads: quads.length, bytes };
}

/** guardAssertedSize throws InferenceSizeGuardError when `size` is over a limit. */
export function guardAssertedSize(
  size: AssertedSize,
  limits: InferenceLimits,
): void {
  const { maxAssertedQuads, maxAssertedBytes } = limits;
  if (size.quads > maxAssertedQuads) {
    throw new InferenceSizeGuardError(size.quads, maxAssertedQuads);
  }
  if (size.bytes > maxAssertedBytes) {
    throw new InferenceSizeGuardError(
      size.quads,
      maxAssertedQuads,
      "maxAssertedBytes",
      maxAssertedBytes,
    );
  }
}

/**
 * loadAssertedQuads reads every asserted (derived = 0) quad of the world. It
 * fails with InferenceSizeGuardError before it reads any, when they alone are
 * over a limit, and after, when they and the `pending` quads not stored yet
 * are. Quads that another commit adds in the meantime are counted as they are
 * read.
 */
export async function loadAssertedQuads(
  connection: D1ConnectionDriver,
  options: {
    worldId?: string;
    limits: InferenceLimits;
    pending?: readonly rdfjs.Quad[];
  },
): Promise<rdfjs.Quad[]> {
  const { limits } = options;
  const pending = options.pending ?? [];
  const measured = await connection.execute<{ count: number; bytes: number }>(
    buildMeasureAssertedQuads(options.worldId),
  );
  const stored = {
    quads: Number(measured.rows[0]?.count ?? 0),
    bytes: Number(measured.rows[0]?.bytes ?? 0),
  };
  guardAssertedSize(stored, limits);
  const added = measureQuads(pending);
  // Over a limit only by counting pending quads that are stored already (an
  // import repeated, say), the ids read tell which ones are new.
  const ids = fits(plus(stored, added), limits) ? undefined : new Set<string>();
  const quads = await readPages(connection, options.worldId, limits, ids);
  const fresh = ids === undefined ? pending : notStored(pending, ids);
  guardAssertedSize(plus(measureQuads(quads), measureQuads(fresh)), limits);
  return quads;
}

function notStored(
  quads: readonly rdfjs.Quad[],
  ids: ReadonlySet<string>,
): rdfjs.Quad[] {
  const hashes = hashQuads([...quads]);
  return quads.filter((_, index) => !ids.has(hashes[index]!));
}

function plus(a: AssertedSize, b: AssertedSize): AssertedSize {
  return { quads: a.quads + b.quads, bytes: a.bytes + b.bytes };
}

function fits(size: AssertedSize, limits: InferenceLimits): boolean {
  return (
    size.quads <= limits.maxAssertedQuads &&
    size.bytes <= limits.maxAssertedBytes
  );
}

/** readPages reads the asserted quads, adding their ids to `ids` if given. */
async function readPages(
  connection: D1ConnectionDriver,
  worldId: string | undefined,
  limits: InferenceLimits,
  ids: Set<string> | undefined,
): Promise<rdfjs.Quad[]> {
  const quads: rdfjs.Quad[] = [];
  let bytes = 0;
  let afterQuadId: string | undefined;
  for (;;) {
    const page = await connection.execute<Record<string, unknown>>(
      buildSelectAssertedQuadsPage({ afterQuadId, limit: PAGE_SIZE }, worldId),
    );
    for (const row of page.rows) {
      const quad = quadFromD1Row(row);
      bytes += quadBytes(quad);
      quads.push(quad);
      ids?.add(String(row.id));
    }
    guardAssertedSize({ quads: quads.length, bytes }, limits);
    if (page.rows.length < PAGE_SIZE) return quads;
    afterQuadId = String(page.rows[page.rows.length - 1]!.id);
  }
}
