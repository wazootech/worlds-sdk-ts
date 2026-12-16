import type {
  ImportTextOperation,
  ModelObject,
  ModelQuad,
} from "./model-types.ts";

/** SyntaxOptions controls how terms are written. */
export interface SyntaxOptions {
  /** escape writes every non-ASCII character as a \u or \U escape (UCHAR). */
  escape?: boolean;
  /** blankPrefix is put before every blank node label. */
  blankPrefix?: string;
}

function uchar(char: string): string {
  const code = char.codePointAt(0) ?? 0;
  return code > 0xffff
    ? `\\U${code.toString(16).padStart(8, "0")}`
    : `\\u${code.toString(16).padStart(4, "0")}`;
}

const ECHAR: Record<string, string> = {
  "\\": "\\\\",
  '"': '\\"',
  "\n": "\\n",
  "\r": "\\r",
};

function escapeString(value: string, options: SyntaxOptions): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (ECHAR[char]) out += ECHAR[char];
    else if (code < 0x20 || code === 0x7f) out += uchar(char);
    else out += options.escape && code > 0x7e ? uchar(char) : char;
  }
  return out;
}

function escapeIri(value: string, options: SyntaxOptions): string {
  return options.escape
    ? [...value]
        .map((char) => ((char.codePointAt(0) ?? 0) > 0x7e ? uchar(char) : char))
        .join("")
    : value;
}

/** writeTerm writes a term in N-Quads, Turtle and SPARQL syntax (they agree on terms). */
export function writeTerm(
  term: ModelObject,
  options: SyntaxOptions = {},
): string {
  switch (term.kind) {
    case "iri":
      return `<${escapeIri(term.value, options)}>`;
    case "blank":
      return `_:${options.blankPrefix ?? ""}${term.label}`;
    case "triple":
      return `<<( ${writeTerm(term.subject, options)} ${writeTerm(term.predicate, options)} ${writeTerm(term.object, options)} )>>`;
    case "literal": {
      const text = `"${escapeString(term.value, options)}"`;
      if (term.language) {
        return `${text}@${term.language}${term.direction ? `--${term.direction}` : ""}`;
      }
      return term.datatype
        ? `${text}^^<${escapeIri(term.datatype, options)}>`
        : text;
    }
  }
}

/** writeTriple writes subject, predicate and object, without a graph or a dot. */
export function writeTriple(
  quad: ModelQuad,
  options: SyntaxOptions = {},
): string {
  return [quad.subject, quad.predicate, quad.object]
    .map((term) => writeTerm(term, options))
    .join(" ");
}

/** writeDocument writes quads as an N-Quads, N-Triples or TriG document. */
export function writeDocument(
  quads: ModelQuad[],
  trig: boolean,
  options: SyntaxOptions,
): string {
  if (!trig) {
    return quads
      .map(
        (quad) =>
          `${writeTriple(quad, options)}${quad.graph ? ` ${writeTerm(quad.graph, options)}` : ""} .\n`,
      )
      .join("");
  }
  return quads
    .map((quad) => {
      const line = `${writeTriple(quad, options)} .`;
      return quad.graph
        ? `${writeTerm(quad.graph, options)} { ${line} }\n`
        : `${line}\n`;
    })
    .join("");
}

/** documentText is the exact text an importText operation sends. */
export function documentText(operation: ImportTextOperation): string {
  const trig = operation.format === "text/turtle";
  return writeDocument(operation.quads, trig, operation);
}
