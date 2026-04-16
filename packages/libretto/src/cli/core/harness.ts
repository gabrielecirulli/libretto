/**
 * Detection of parent coding-agent harnesses (Claude Code, Codex).
 *
 * Libretto's setup flow and analyzer resolution both need to know
 * which coding agent the user is running inside. Detection is
 * best-effort: we look at environment variables and repo directories,
 * not at process parents, so the signal is coarse but matches the
 * layout the harnesses themselves create.
 */

import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { homedir } from "node:os";

export type HarnessId = "claude-code" | "codex";

export type HarnessDetection = {
  id: HarnessId;
  reason: string;
};

function isExecutableOnPath(
  command: string,
  env: NodeJS.ProcessEnv,
): boolean {
  const pathValue = env.PATH ?? "";
  if (!pathValue) return false;
  for (const dir of pathValue.split(delimiter)) {
    if (!dir) continue;
    const candidate = join(dir, command);
    if (existsSync(candidate)) return true;
  }
  return false;
}

function resolveHome(env: NodeJS.ProcessEnv): string | null {
  // Prefer HOME / USERPROFILE from the provided env map so tests can
  // simulate a clean home directory without touching process env.
  const fromEnv = env.HOME ?? env.USERPROFILE;
  if (fromEnv) return fromEnv;
  if (env === process.env) {
    try {
      return homedir();
    } catch {
      return null;
    }
  }
  return null;
}

function detectClaudeCode(
  repoRoot: string,
  env: NodeJS.ProcessEnv,
): HarnessDetection | null {
  if (env.CLAUDECODE === "1") {
    return { id: "claude-code", reason: "CLAUDECODE=1 in environment" };
  }
  if (existsSync(join(repoRoot, ".claude"))) {
    return { id: "claude-code", reason: `.claude/ present in ${repoRoot}` };
  }
  const home = resolveHome(env);
  if (home && existsSync(join(home, ".claude"))) {
    return {
      id: "claude-code",
      reason: "~/.claude/ present",
    };
  }
  if (isExecutableOnPath("claude", env)) {
    return { id: "claude-code", reason: "`claude` found on PATH" };
  }
  return null;
}

function detectCodex(
  repoRoot: string,
  env: NodeJS.ProcessEnv,
): HarnessDetection | null {
  if (env.AGENT === "codex") {
    return { id: "codex", reason: "AGENT=codex in environment" };
  }
  if (existsSync(join(repoRoot, ".codex"))) {
    return { id: "codex", reason: `.codex/ present in ${repoRoot}` };
  }
  const home = resolveHome(env);
  if (home && existsSync(join(home, ".codex"))) {
    return {
      id: "codex",
      reason: "~/.codex/ present",
    };
  }
  if (isExecutableOnPath("codex", env)) {
    return { id: "codex", reason: "`codex` found on PATH" };
  }
  return null;
}

export function detectHarnesses(
  repoRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): HarnessDetection[] {
  const found: HarnessDetection[] = [];
  const claude = detectClaudeCode(repoRoot, env);
  if (claude) found.push(claude);
  const codex = detectCodex(repoRoot, env);
  if (codex) found.push(codex);
  return found;
}

/**
 * Pick the best default handoff strategy from a list of detected
 * harnesses. Claude Code wins ties because its subagent support is
 * the more mature integration point, but the function respects the
 * caller's ordering when Claude Code is absent.
 */
export function defaultStrategyForHarnesses(
  detections: HarnessDetection[],
): "handoff:claude-code" | "handoff:codex" | null {
  const claude = detections.find((d) => d.id === "claude-code");
  if (claude) return "handoff:claude-code";
  const codex = detections.find((d) => d.id === "codex");
  if (codex) return "handoff:codex";
  return null;
}
