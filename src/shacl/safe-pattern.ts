import { RE2JS } from "re2js";

const FLAGS: Record<string, number> = {
  i: RE2JS.CASE_INSENSITIVE,
  s: RE2JS.DOTALL,
  m: RE2JS.MULTILINE,
};

/**
 * compilePattern prepares an `sh:pattern` for matching in time that grows with
 * the length of the text only. JavaScript's own matcher can take hours on a short
 * text with a pattern such as `^(a+)+$`, and nothing can interrupt it. In return,
 * look-ahead, look-behind and back-references are not supported.
 *
 * @throws when the pattern or a flag isn't supported.
 */
export function compilePattern(
  pattern: string,
  flags = "",
): (text: string) => boolean {
  let options = 0;
  for (const flag of flags) {
    const option = FLAGS[flag];
    if (option === undefined) {
      throw new Error(`the flag "${flag}" is not supported`);
    }
    options |= option;
  }
  const compiled = RE2JS.compile(RE2JS.translateRegExp(pattern), options);
  return (text) => compiled.matcher(text).find();
}
