/**
 * TOKEN matches, in N-Quads text, a quoted literal, an IRI, or a blank node
 * label. Literals and IRIs are matched only so that `_:` inside them is not
 * read as a label.
 */
const TOKEN = /"(?:[^"\\]|\\.)*"|<[^<>"\s]*>|_:[^\s()<>"]+/g;

/** Statement is one N-Quads line with its blank node labels taken out. */
interface Statement {
  /** parts is the line split around its labels; labels go between parts. */
  parts: string[];
  /** labels are the line's blank node labels, scoped to their document. */
  labels: string[];
}

/** parseStatements splits a document into statements, scoping its labels. */
function parseStatements(nquads: string, scope: string): Statement[] {
  return nquads
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => {
      const parts: string[] = [];
      const labels: string[] = [];
      let rest = 0;
      for (const match of line.matchAll(TOKEN)) {
        if (!match[0].startsWith("_:")) continue;
        parts.push(line.slice(rest, match.index));
        labels.push(`${scope}${match[0]}`);
        rest = match.index + match[0].length;
      }
      parts.push(line.slice(rest));
      return { parts, labels };
    });
}

/** Colors maps each scoped blank node label to its current color. */
type Colors = Map<string, number>;

/** render writes a statement with each label replaced by its color. */
function render(statement: Statement, colors: Colors, self?: string): string {
  return statement.parts
    .map((part, index) => {
      const label = statement.labels[index];
      if (label === undefined) return part;
      return `${part}_:${label === self ? "self" : colors.get(label)}`;
    })
    .join("");
}

/**
 * refineColors colors every label by its neighborhood, round after round,
 * until the number of colors stops growing (1-dimensional Weisfeiler-Leman).
 * Both documents share one color table, so equal neighborhoods get equal
 * colors whatever the labels or the line order.
 */
function refineColors(statements: Statement[]): Colors {
  const touching = new Map<string, Statement[]>();
  for (const statement of statements) {
    for (const label of new Set(statement.labels)) {
      touching.set(label, [...(touching.get(label) ?? []), statement]);
    }
  }
  let colors: Colors = new Map([...touching.keys()].map((label) => [label, 0]));
  let count = 1;
  for (;;) {
    const signatures = new Map<string, string>();
    for (const [label, around] of touching) {
      const neighborhood = around.map((s) => render(s, colors, label)).sort();
      signatures.set(label, `${colors.get(label)}|${neighborhood.join("\n")}`);
    }
    const sorted = [...new Set(signatures.values())].sort();
    const ids = new Map(sorted.map((signature, id) => [signature, id]));
    const next: Colors = new Map();
    for (const [label, signature] of signatures) {
      next.set(label, ids.get(signature) ?? 0);
    }
    colors = next;
    if (sorted.length <= count) return colors;
    count = sorted.length;
  }
}

/**
 * sameNquadsDataset reports whether two N-Quads documents hold the same
 * quads, ignoring line order and blank node labels. It compares the
 * documents' statements after coloring blank nodes by their neighborhoods, so
 * a lost, added, duplicated or changed quad, or a quad moved to another blank
 * node, makes them differ. Like any 1-dimensional Weisfeiler-Leman test, it
 * can call a rare pair of differently shaped, highly symmetric blank node
 * graphs the same; it never calls the same dataset different.
 */
export function sameNquadsDataset(left: string, right: string): boolean {
  const leftStatements = parseStatements(left, "L");
  const rightStatements = parseStatements(right, "R");
  if (leftStatements.length !== rightStatements.length) return false;
  const colors = refineColors([...leftStatements, ...rightStatements]);
  const canonical = (statements: Statement[]): string =>
    statements
      .map((statement) => render(statement, colors))
      .sort()
      .join("\n");
  return canonical(leftStatements) === canonical(rightStatements);
}
