/** escapeLike escapes backslashes and wildcards in the literal part of a LIKE pattern. */
export function escapeLike(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
}
