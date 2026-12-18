/**
 * cosineSimilarity scores two vectors from -1 to 1, as a Vectorize index with the
 * `cosine` metric does, and 0 when either has no length. Vectors of different
 * lengths cannot be compared and throw.
 */
export function cosineSimilarity(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
): number {
  if (a.length !== b.length) {
    throw new Error(
      `cannot compare vectors of ${a.length} and ${b.length} dimensions`,
    );
  }
  let dot = 0;
  let squaresA = 0;
  let squaresB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    squaresA += a[i]! * a[i]!;
    squaresB += b[i]! * b[i]!;
  }
  const length = Math.sqrt(squaresA) * Math.sqrt(squaresB);
  return length === 0 ? 0 : dot / length;
}
