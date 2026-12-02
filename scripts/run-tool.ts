import { spawnSync } from "node:child_process";
import process from "node:process";

/**
 * runTool runs a command-line tool from PATH and returns its trimmed stdout. It
 * throws with the tool's full output when the tool fails.
 */
export function runTool(cwd: string, tool: string, args: string[]): string {
  // npm is a .cmd file on Windows, and those only start through a shell, which
  // needs its arguments quoted.
  const shell = process.platform === "win32";
  const result = spawnSync(
    tool,
    shell ? args.map((argument) => `"${argument}"`) : args,
    { cwd, shell, encoding: "utf8" },
  );
  if (result.status === 0) return result.stdout.trim();
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  throw new Error(
    `${tool} ${args.join(" ")} failed: ${result.error?.message ?? ""}\n${output}`,
  );
}
