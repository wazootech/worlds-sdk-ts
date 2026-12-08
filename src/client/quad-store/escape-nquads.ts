/**
 * escapeNQuadsString escapes a literal's lexical form for the N-Quads
 * STRING_LITERAL_QUOTE production: backslash, quote, and the C escapes, with
 * other control characters as \u escapes.
 */
export function escapeNQuadsString(value: string): string {
  let out = "";
  for (const ch of value) {
    switch (ch) {
      case "\\":
        out += "\\\\";
        break;
      case '"':
        out += '\\"';
        break;
      case "\n":
        out += "\\n";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\t":
        out += "\\t";
        break;
      default: {
        const code = ch.codePointAt(0) ?? 0;
        out += code < 0x20 || code === 0x7f ? escapeControlChar(ch) : ch;
      }
    }
  }
  return out;
}

/**
 * escapeIri escapes an IRI for the N-Quads IRIREF production: backslash, and
 * control characters and the characters IRIREF forbids as \u escapes.
 */
export function escapeIri(value: string): string {
  let out = "";
  for (const ch of value) {
    if (ch === "\\") {
      out += "\\\\";
      continue;
    }
    const code = ch.codePointAt(0) ?? 0;
    if (
      code < 0x20 ||
      code === 0x7f ||
      ch === "<" ||
      ch === ">" ||
      ch === '"' ||
      ch === "{" ||
      ch === "}" ||
      ch === "|" ||
      ch === "^" ||
      ch === "\u0060"
    ) {
      out += escapeControlChar(ch);
    } else {
      out += ch;
    }
  }
  return out;
}

function escapeControlChar(ch: string): string {
  const code = ch.codePointAt(0) ?? 0;
  if (code <= 0xffff) {
    return "\\u" + code.toString(16).toUpperCase().padStart(4, "0");
  }
  return "\\U" + code.toString(16).toUpperCase().padStart(8, "0");
}
