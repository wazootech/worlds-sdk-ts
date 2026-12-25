import type * as rdfjs from "@rdfjs/types";
import { Reasoner, ReasonerLimitError } from "@wazootech/reasoner";
import type { Inconsistency } from "@wazootech/reasoner";
import { ConcurrentWriteError } from "@/cloudflare/commit/retry-on-conflict.ts";
import {
  type InferenceLimits,
  InferenceSizeGuardError,
} from "./inference-limits.ts";
import { quadKey } from "@/cloudflare/quad-key.ts";
import { atDerivedGraphs } from "./derived-graphs.ts";
import { DELETION_FACTOR, type SharedWork } from "./shared-work.ts";

/** DELETION_LISTING is how many times the inferred quads a deletion may list. */
const DELETION_LISTING = 2;

/** InferencePlanInput describes one patch against a world's asserted quads. */
export interface InferencePlanInput {
  /** assertedBefore is every asserted (not inferred) quad before the patch. */
  assertedBefore: readonly rdfjs.Quad[];

  /** deletions are the asserted quads the patch removes. */
  deletions: readonly rdfjs.Quad[];

  /** insertions are the asserted quads the patch adds. */
  insertions: readonly rdfjs.Quad[];

  /** graphs is the reasoner's named-graph mode (default `"per-graph"`). */
  graphs?: "per-graph" | "union";

  /** limits bound the reasoning. There are none by default. */
  limits?: InferenceLimits;

  /** shared is the work of the commit's attempts so far. This plan adds its own. */
  shared?: SharedWork;
}

/** InferencePlan is the change to the inferred rows that a patch causes. */
export interface InferencePlan {
  /**
   * derivedToAdd are the quads the insertions newly entail. It can include the
   * inserted quads themselves; write them with INSERT OR IGNORE so an asserted
   * row is never replaced by a derived one.
   */
  derivedToAdd: rdfjs.Quad[];

  /**
   * derivedToRemove are the quads no longer entailed after the deletions. It
   * can include the deleted quads; delete them as `derived = 1` rows only. A
   * quad of the derived graph is listed at both of its addresses, because the
   * row can be at either.
   */
  derivedToRemove: rdfjs.Quad[];

  /**
   * entailedDeletions are deleted quads that the remaining data still
   * entails. They stop being asserted but must stay stored, as derived. A quad
   * of the derived graph is listed at the address the reasoner writes.
   */
  entailedDeletions: rdfjs.Quad[];

  /** inconsistencies are the OWL 2 RL `false` rules the new closure violates. */
  inconsistencies: Inconsistency[];
}

/**
 * planInference reasons about one patch.
 *
 * It rebuilds a Reasoner from the asserted quads (the reasoner has no
 * serialize/restore, so there is no persisted state to resume), runs it, then
 * uses `update` to get exactly the inferred quads the patch removes and adds. The result is correct only
 * if the stored inferred rows equal the closure of `assertedBefore`; a world
 * that had data before inference was enabled needs a one-time rebuild.
 *
 * It throws InferenceSizeGuardError when it reaches one of `limits`, and
 * ConcurrentWriteError when only the work of earlier attempts made it do so.
 */
export function planInference(input: InferencePlanInput): InferencePlan {
  const { limits } = input;
  if (limits === undefined) return plan(input, new Reasoner(mode(input)));
  // A deletion can reason over the whole world a second time, after finding what
  // to take back. Measured, that is up to 2.7 times the work of the write that the
  // world was accepted with, and it should still be possible then.
  const runs = input.deletions.length > 0 ? DELETION_FACTOR : 1;
  const own = limits.maxWork * runs;
  // Taking quads back can move what they inferred to the derived graph, which
  // lists more. A patch that only deletes infers nothing new, so it may.
  const listed = input.insertions.length === 0 ? DELETION_LISTING : 1;
  const maxWork = Math.min(own, input.shared?.left(limits.maxWork) ?? own);
  let reasoner: Reasoner | undefined;
  try {
    // Starting a reasoner takes work too, so it can reach the limit already.
    reasoner = new Reasoner({
      ...mode(input),
      limits: {
        maxDerivedFacts: limits.maxDerivedQuads * listed,
        maxDerivedSize: limits.maxDerivedSize * listed,
        maxWork,
      },
    });
    return plan(input, reasoner);
  } catch (error) {
    if (!(error instanceof ReasonerLimitError)) throw error;
    if (error.limit === "maxWork" && maxWork < own) {
      throw new ConcurrentWriteError({ cause: error });
    }
    const limit =
      error.limit === "maxDerivedFacts" ? "maxDerivedQuads" : error.limit;
    throw new InferenceSizeGuardError(
      input.assertedBefore.length + input.insertions.length,
      limits.maxAssertedQuads,
      limit,
      error.maximum,
    );
  } finally {
    input.shared?.add(reasoner?.statistics.work ?? maxWork);
  }
}

function mode(input: InferencePlanInput): { graphs: "per-graph" | "union" } {
  return { graphs: input.graphs ?? "per-graph" };
}

function plan(input: InferencePlanInput, reasoner: Reasoner): InferencePlan {
  const deletions = dedupe(input.deletions);
  const insertions = dedupe(input.insertions);
  const asserted = storedAmong(input.assertedBefore, [
    ...deletions,
    ...insertions,
  ]);
  reasoner.add(input.assertedBefore);
  reasoner.run();

  // Only what is stored can be taken back.
  const stored = deletions.filter((quad) => asserted.has(quadKey(quad)));
  for (const quad of deletions) asserted.delete(quadKey(quad));
  // A quad already asserted would be counted twice by the reasoner.
  const fresh = insertions.filter((quad) => !asserted.has(quadKey(quad)));
  // One update lists the quads that only move to another graph, too.
  const { removed, added: derivedToAdd } = reasoner.update(
    stored,
    fresh,
    "application",
  );
  const isEntailed = (quad: rdfjs.Quad) =>
    quad.predicate.termType === "NamedNode" &&
    reasoner.has(quad.subject, quad.predicate, quad.object, quad.graph);

  // The other address is also a graph of its own, which can entail the quad alone.
  const derivedToRemove = removed.flatMap((quad) =>
    atDerivedGraphs(quad).filter((at) => at === quad || !isEntailed(at)),
  );
  const entailedDeletions = deletions
    .filter((quad) => !asserted.has(quadKey(quad)))
    .flatMap((quad) => atDerivedGraphs(quad).filter(isEntailed));

  return {
    derivedToAdd,
    derivedToRemove,
    entailedDeletions,
    inconsistencies: reasoner.inconsistencies(),
  };
}

/**
 * storedAmong returns the keys of the `quads` that `stored` holds. It keys only
 * those, so it doesn't keep a copy of the text of everything stored.
 */
function storedAmong(
  stored: readonly rdfjs.Quad[],
  quads: readonly rdfjs.Quad[],
): Set<string> {
  const wanted = new Set(quads.map(quadKey));
  const found = new Set<string>();
  if (wanted.size === 0) return found;
  for (const quad of stored) {
    const key = quadKey(quad);
    if (wanted.has(key)) found.add(key);
  }
  return found;
}

function dedupe(quads: readonly rdfjs.Quad[]): rdfjs.Quad[] {
  const seen = new Map<string, rdfjs.Quad>();
  for (const quad of quads) seen.set(quadKey(quad), quad);
  return [...seen.values()];
}
