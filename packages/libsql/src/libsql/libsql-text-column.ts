const utf8Decoder = new TextDecoder();

/**
 * blobTextColumn returns SQL that selects a TEXT column as a BLOB under the
 * same name. The local @libsql/client driver cuts TEXT values at the first
 * U+0000 when it reads them (worlds-libsql#91); a BLOB comes back whole, and
 * textColumnValue decodes it. Stored values, indexes and matches are unchanged.
 */
export function blobTextColumn(column: string, alias = column): string {
  return `CAST(${column} AS BLOB) AS ${alias}`;
}

/**
 * textColumnValue decodes a column read with blobTextColumn back to a string.
 * Any other value (a driver that returns TEXT, NULL) goes through String.
 */
export function textColumnValue(value: unknown): string {
  if (value instanceof ArrayBuffer) return utf8Decoder.decode(value);
  if (ArrayBuffer.isView(value)) return utf8Decoder.decode(value);
  return String(value);
}
