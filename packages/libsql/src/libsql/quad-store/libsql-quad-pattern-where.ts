import type * as rdfjs from "@rdfjs/types";
import { literalDirection } from "../literal-direction.ts";
import { fromRdfjsTerm } from "@wazootech/worlds-sdk/quad-store";

const rdfLangStringIri =
  "http://www.w3.org/1999/02/22-rdf-syntax-ns#langString";

const xsdStringIri = "http://www.w3.org/2001/XMLSchema#string";

/** LibsqlQuadPattern is a quad pattern; a null position matches any term. */
export interface LibsqlQuadPattern {
  subject: rdfjs.Term | null;

  predicate: rdfjs.Term | null;

  object: rdfjs.Term | null;

  graph: rdfjs.Term | null;
}

/** LibsqlQuadPatternWhereClause is the SQL conditions (joined with AND) and bind args for a pattern. */
export interface LibsqlQuadPatternWhereClause {
  conditions: string[];

  args: (string | null)[];
}

/**
 * buildLibsqlQuadPatternWhereClause turns a quad pattern into conditions on
 * the `quads` table columns.
 */
export function buildLibsqlQuadPatternWhereClause(
  pattern: LibsqlQuadPattern,
): LibsqlQuadPatternWhereClause {
  const conditions: string[] = [];
  const args: (string | null)[] = [];

  appendTermCondition(conditions, args, "s", "s_type", pattern.subject);
  appendTermCondition(conditions, args, "o", "o_type", pattern.object);

  if (pattern.predicate) {
    conditions.push("p = ?");
    args.push(pattern.predicate.value);
  }

  appendTermCondition(conditions, args, "g", "g_type", pattern.graph);

  return { conditions, args };
}

function appendTermCondition(
  conditions: string[],
  args: (string | null)[],
  valueColumn: string,
  typeColumn: string,
  term: rdfjs.Term | null,
): void {
  if (!term) return;

  conditions.push(`${valueColumn} = ?`);
  args.push(fromRdfjsTerm(term).value);

  conditions.push(`${typeColumn} = ?`);
  args.push(term.termType);

  if (term.termType === "Literal") {
    appendLiteralConditions(conditions, args, term);
  }
}

function appendLiteralConditions(
  conditions: string[],
  args: (string | null)[],
  literalTerm: rdfjs.Literal,
): void {
  if (literalTerm.language) {
    conditions.push(`o_lang = ?`);
    args.push(literalTerm.language);
    // `IS` also matches NULL, the stored direction of "x"@en.
    conditions.push(`o_dir IS ?`);
    args.push(literalDirection(literalTerm));
  }
  if (literalTerm.datatype) {
    const datatypeValue = literalTerm.datatype.value;
    if (datatypeValue === xsdStringIri) {
      conditions.push(
        `(o_datatype IS NULL OR o_datatype = '' OR o_datatype = '${xsdStringIri}')`,
      );
    } else if (datatypeValue === rdfLangStringIri) {
      conditions.push(
        `(o_datatype IS NULL OR o_datatype = '' OR o_datatype = '${rdfLangStringIri}')`,
      );
    } else {
      conditions.push(`o_datatype = ?`);
      args.push(datatypeValue);
    }
  }
}
