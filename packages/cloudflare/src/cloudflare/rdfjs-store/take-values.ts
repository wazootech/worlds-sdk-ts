/**
 * MAX_VALUES_BYTES is how much JSON of values one query may get. D1 allows 2 MB for
 * a parameter.
 */
const MAX_VALUES_BYTES = 1_500_000;

/**
 * takeValues takes up to `most` values that fit in one query. It takes none if the
 * first is too long for that.
 */
export function takeValues(
  values: string[],
  from: number,
  most: number,
): string[] {
  let bytes = 0;
  let end = from;
  while (end < values.length && end - from < most) {
    bytes += jsonBytes(values[end]!);
    if (bytes > MAX_VALUES_BYTES) break;
    end++;
  }
  return values.slice(from, end);
}

/** jsonBytes is the size of a value in the JSON that a query gets. */
const jsonBytes = (value: string): number =>
  new TextEncoder().encode(JSON.stringify(value)).length + 1;
