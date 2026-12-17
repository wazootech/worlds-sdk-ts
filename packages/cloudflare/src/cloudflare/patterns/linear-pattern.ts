import type { PatternMatcher } from "@wazootech/sparql-engine";
import type { Matcher, RE2JS } from "re2js";

/** LinearPattern matches in time that grows with the length of the text only. */
export class LinearPattern implements PatternMatcher {
  public constructor(private readonly compiled: RE2JS) {}

  public test(text: string): boolean {
    return this.compiled.matcher(text).find();
  }

  public replace(text: string, replacement: string): string {
    const match = this.compiled.matcher(text);
    let result = "";
    let end = 0;
    while (match.find()) {
      result += text.slice(end, match.start());
      result += expandReplacement(replacement, match);
      end = match.end();
    }
    return result + text.slice(end);
  }
}

/**
 * expandReplacement fills in a replacement as JavaScript does: `$&` is the match,
 * `$1` to `$99` are its groups, and `$$` is a dollar sign. A number without a
 * group stays as it is written.
 */
function expandReplacement(replacement: string, match: Matcher): string {
  return replacement.replace(
    /\$(?:([$&])|(\d\d?))/g,
    (written: string, symbol?: string, digits = "") => {
      if (symbol === "$") return "$";
      if (symbol === "&") return match.group() ?? "";
      for (const length of [2, 1]) {
        const index = Number(digits.slice(0, length));
        if (index > 0 && index <= match.groupCount()) {
          return (match.group(index) ?? "") + digits.slice(length);
        }
      }
      return written;
    },
  );
}
