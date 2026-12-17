import { RE2JS } from "re2js";
import type { PatternCompiler } from "@wazootech/sparql-engine";
import { LinearPattern } from "./linear-pattern.ts";

/** MAX_KEPT_PATTERNS is how many compiled patterns a compiler keeps. */
const MAX_KEPT_PATTERNS = 100;

/** MAX_PATTERN_LENGTH is how many characters a pattern may have. */
const MAX_PATTERN_LENGTH = 4_000;

/**
 * MAX_PATTERN_STEPS is how large a compiled pattern may be. Matching takes up to
 * this many steps for each character of the text, and `a{500}` alone has 500.
 */
const MAX_PATTERN_STEPS = 1_000;

const FLAGS: Record<string, number | undefined> = {
  i: RE2JS.CASE_INSENSITIVE,
  m: RE2JS.MULTILINE,
  s: RE2JS.DOTALL,
  // JavaScript accepts these, and they don't change what REGEX and REPLACE find.
  d: 0,
  g: 0,
  u: 0,
};

/**
 * createPatternCompiler prepares the patterns of REGEX and REPLACE for a service
 * that runs other people's queries. They are written like JavaScript's regular
 * expressions, without look-ahead, look-behind and back-references. A query with a
 * pattern that isn't supported fails with an error that says so, and a malformed
 * pattern is an evaluation error, as it is by default.
 */
export function createPatternCompiler(): PatternCompiler {
  const kept = new Map<string, LinearPattern | undefined>();
  return (pattern, flags) => {
    const key = `${flags}/${pattern}`;
    if (kept.has(key)) return kept.get(key);
    const compiled = compile(pattern, flags);
    if (kept.size >= MAX_KEPT_PATTERNS) kept.clear();
    kept.set(key, compiled);
    return compiled;
  };
}

function compile(pattern: string, flags: string): LinearPattern | undefined {
  if (pattern.length > MAX_PATTERN_LENGTH)
    throw unsupported(pattern, "too long");
  try {
    // This checks how the pattern is written and never runs it.
    new RegExp(pattern, flags);
  } catch {
    return undefined;
  }
  let options = 0;
  for (const flag of flags) {
    const option = FLAGS[flag];
    if (option === undefined) throw unsupported(pattern, `flag "${flag}"`);
    options |= option;
  }
  let compiled: RE2JS;
  try {
    compiled = RE2JS.compile(RE2JS.translateRegExp(pattern), options);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw unsupported(pattern, reason.replace("error parsing regexp: ", ""));
  }
  if (compiled.programSize() > MAX_PATTERN_STEPS) {
    throw unsupported(pattern, "too complex");
  }
  return new LinearPattern(compiled);
}

function unsupported(pattern: string, reason: string): Error {
  const start = pattern.length > 50 ? `${pattern.slice(0, 50)}…` : pattern;
  return new Error(
    `The pattern "${start}" is not supported: ${reason.slice(0, 100)}`,
  );
}
