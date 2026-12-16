import { RE2JS } from "re2js";

const FLAGS: Record<string, number> = {
  i: RE2JS.CASE_INSENSITIVE,
  s: RE2JS.DOTALL,
  m: RE2JS.MULTILINE,
};

/** MAX_PATTERN_LENGTH is how many characters a pattern may have. */
const MAX_PATTERN_LENGTH = 4_000;

/**
 * MAX_PATTERN_STEPS is how large a compiled pattern may be. Matching takes up to
 * this many steps for each character of the text, and `a{500}` alone has 500.
 */
const MAX_PATTERN_STEPS = 1_000;

/**
 * compilePattern prepares an `sh:pattern` for matching in time that grows with
 * the length of the text only. JavaScript's own matcher can take hours on a short
 * text with a pattern such as `^(a+)+$`, and nothing can interrupt it. In return,
 * look-ahead, look-behind and back-references are not supported.
 *
 * @throws when the pattern is too large, or when it or a flag isn't supported.
 */
export function compilePattern(
  pattern: string,
  flags = "",
): (text: string) => boolean {
  if (pattern.length > MAX_PATTERN_LENGTH) throw new Error("it is too long");
  let options = 0;
  for (const flag of flags) {
    const option = FLAGS[flag];
    if (option === undefined) {
      throw new Error(`the flag "${flag}" is not supported`);
    }
    options |= option;
  }
  const compiled = RE2JS.compile(RE2JS.translateRegExp(pattern), options);
  if (compiled.programSize() > MAX_PATTERN_STEPS) {
    throw new Error("it is too complex");
  }
  return (text) => compiled.matcher(text).find();
}
