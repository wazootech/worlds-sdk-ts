import type * as rdfjs from "@rdfjs/types";
import { quadFromRow } from "@wazootech/worlds-sdk/quad-store";
import { textColumnValue } from "./libsql-text-column.ts";

/**
 * quadFromLibsqlRow reconstructs an RDF/JS quad from a LibSQL `quads` table row
 * with the SDK's shared `quadFromRow`. Rows come from the LibsqlConnectionDriver
 * as plain column records; s, p, o and g are read as BLOBs (see blobTextColumn)
 * so a value containing U+0000 comes back whole.
 */
export function quadFromLibsqlRow(row: Record<string, unknown>): rdfjs.Quad {
  return quadFromRow({
    s: textColumnValue(row.s),
    sType: String(row.s_type),
    p: textColumnValue(row.p),
    o: textColumnValue(row.o),
    oType: String(row.o_type),
    oDatatype: optionalText(row.o_datatype),
    oLang: optionalText(row.o_lang),
    oDir: optionalText(row.o_dir),
    g: textColumnValue(row.g),
    gType: String(row.g_type),
  });
}

/** optionalText reads a nullable TEXT column; NULL stays null. */
function optionalText(value: unknown): string | null {
  return value == null ? null : String(value);
}
