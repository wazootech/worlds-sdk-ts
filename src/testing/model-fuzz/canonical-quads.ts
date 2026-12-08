import { keyOf, normalizeQuad } from "./normalize-quad.ts";
import type { ModelObject, ModelQuad } from "./model-types.ts";

/** cyrb53 is a fast 53-bit string hash; collisions are negligible at this size. */
function cyrb53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Colors maps each blank node label to its current color. */
type Colors = Map<string, string>;

function render(
  term: ModelObject | undefined,
  colors: Colors,
  self?: string,
): string {
  if (term?.kind !== "blank") return keyOf(term);
  return term.label === self ? "@self" : `_:${colors.get(term.label) ?? ""}`;
}

function renderQuad(quad: ModelQuad, colors: Colors, self?: string): string {
  return [quad.subject, quad.predicate, quad.object, quad.graph]
    .map((term) => render(term, colors, self))
    .join(" ");
}

function blankLabels(quad: ModelQuad): string[] {
  return [quad.subject, quad.object].flatMap((term) =>
    term.kind === "blank" ? [term.label] : [],
  );
}

/**
 * canonicalQuads renders a quad list so that two lists differing only in
 * blank node labels render the same. It refines blank node colors by their
 * neighborhoods (1-dimensional Weisfeiler-Leman). Isomorphic lists always
 * render equal; a pair of non-isomorphic lists with symmetric blank node
 * structure could too, which can hide a bug but never reports a false one.
 * Duplicates are kept, so a backend that returns a quad twice fails.
 */
export function canonicalQuads(input: ModelQuad[]): string[] {
  const quads = input.map(normalizeQuad);
  const touching = new Map<string, ModelQuad[]>();
  for (const quad of quads) {
    for (const label of blankLabels(quad)) {
      touching.set(label, [...(touching.get(label) ?? []), quad]);
    }
  }
  let colors: Colors = new Map(
    [...touching.keys()].map((label) => [label, ""]),
  );
  for (let round = 0; round <= touching.size && round < 6; round++) {
    const next: Colors = new Map();
    for (const [label, around] of touching) {
      const signature = around
        .map((quad) => renderQuad(quad, colors, label))
        .sort();
      next.set(label, cyrb53(`${colors.get(label)}|${signature.join("\n")}`));
    }
    colors = next;
  }
  return quads.map((quad) => renderQuad(quad, colors)).sort();
}

/** QuadDiff lists what one side has that the other lacks, by canonical line. */
export interface QuadDiff {
  missing: string[];
  extra: string[];
}

/** diffQuads compares an actual quad list with the expected one. */
export function diffQuads(
  expected: ModelQuad[],
  actual: ModelQuad[],
): QuadDiff | undefined {
  const want = canonicalQuads(expected);
  const got = canonicalQuads(actual);
  if (want.join("\n") === got.join("\n")) return undefined;
  const remaining = [...got];
  const missing: string[] = [];
  for (const line of want) {
    const index = remaining.indexOf(line);
    if (index === -1) missing.push(line);
    else remaining.splice(index, 1);
  }
  return { missing, extra: remaining };
}
