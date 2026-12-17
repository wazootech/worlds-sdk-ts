import type * as rdfjs from "@rdfjs/types";
import { encodeTripleTerm } from "@wazootech/worlds-sdk/quad-store";

/**
 * quadBytes is how many bytes of UTF-8 a quad's text takes in its row. It adds up
 * the columns that `buildMeasureAssertedQuads` adds up.
 */
export function quadBytes(quad: rdfjs.Quad): number {
  const { subject, predicate, object, graph } = quad;
  return (
    utf8Bytes(subject.value) +
    utf8Bytes(predicate.value) +
    utf8Bytes(
      object.termType === "Quad" ? encodeTripleTerm(object) : object.value,
    ) +
    (object.termType === "Literal"
      ? utf8Bytes(object.datatype.value) + utf8Bytes(object.language)
      : 0) +
    utf8Bytes(graph.value)
  );
}

/** utf8Bytes counts without making a copy of `text`, which can be megabytes. */
function utf8Bytes(text: string): number {
  let bytes = text.length;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) continue;
    // Each half of a surrogate pair is two of its character's four bytes.
    bytes += unit < 0x800 || (unit >= 0xd800 && unit < 0xe000) ? 1 : 2;
  }
  return bytes;
}
