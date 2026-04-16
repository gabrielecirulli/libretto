#!/usr/bin/env node

/**
 * Generator for Libretto subagent definitions.
 *
 * Canonical sources live as JSON under
 * `packages/libretto/skills/_sources/agents/<name>.json`. Two
 * per-harness formats are generated beside them:
 *
 *   - `packages/libretto/skills/agents/claude-code/<name>.md`   (YAML
 *     frontmatter + markdown body, consumed by Claude Code's Task
 *     tool via `.claude/agents/`)
 *   - `packages/libretto/skills/agents/codex/<name>.toml`        (TOML
 *     consumed by OpenAI Codex via `.codex/agents/` or
 *     `.agents/agents/`)
 *
 * The mirror system (see mirrors-libretto.mjs) then copies the
 * generated directories into `.claude/agents/`, `.agents/agents/`, and
 * `.codex/agents/` so users who run `npx libretto setup` pick up the
 * subagents alongside the existing skills.
 *
 * This script is idempotent: it reads canonical JSON, writes the two
 * target files, and is safe to re-run at any time.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const SOURCE_DIR = "packages/libretto/skills/_sources/agents";
const CLAUDE_CODE_OUT_DIR = "packages/libretto/skills/agents/claude-code";
const CODEX_OUT_DIR = "packages/libretto/skills/agents/codex";

const GENERATED_HEADER_MD = [
  "<!-- Generated from packages/libretto/skills/_sources/agents/<name>.json",
  "     by `pnpm sync:mirrors`. Do not edit directly. -->",
].join("\n");

const GENERATED_HEADER_TOML = [
  "# Generated from packages/libretto/skills/_sources/agents/<name>.json",
  "# by `pnpm sync:mirrors`. Do not edit directly.",
].join("\n");

/**
 * @typedef {{
 *   name: string,
 *   description: string,
 *   tools: string[],
 *   claudeCode?: { model?: string },
 *   codex?: { model?: string },
 *   body: string,
 * }} SubagentSource
 */

function readSource(absPath) {
  const raw = readFileSync(absPath, "utf-8");
  /** @type {SubagentSource} */
  const parsed = JSON.parse(raw);
  if (!parsed.name || typeof parsed.name !== "string") {
    throw new Error(`subagent source ${absPath}: missing name`);
  }
  if (!parsed.description || typeof parsed.description !== "string") {
    throw new Error(`subagent source ${absPath}: missing description`);
  }
  if (!Array.isArray(parsed.tools)) {
    throw new Error(`subagent source ${absPath}: tools must be an array`);
  }
  if (!parsed.body || typeof parsed.body !== "string") {
    throw new Error(`subagent source ${absPath}: missing body`);
  }
  return parsed;
}

function escapeYamlScalar(value) {
  // Claude Code's YAML frontmatter for subagents uses simple single-line
  // scalars. We always quote with double quotes and escape as needed.
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function renderClaudeCodeMd(source) {
  const model = source.claudeCode?.model ?? "inherit";
  const lines = [
    GENERATED_HEADER_MD,
    "",
    "---",
    `name: ${source.name}`,
    `description: ${escapeYamlScalar(source.description)}`,
    `tools: ${source.tools.join(", ")}`,
    `model: ${model}`,
    "---",
    "",
    source.body.trimEnd(),
    "",
  ];
  return lines.join("\n");
}

function renderCodexToml(source) {
  const model = source.codex?.model ?? "gpt-5.3-codex";
  const tools = source.tools
    .map((tool) => `"${tool.replace(/"/g, '\\"')}"`)
    .join(", ");
  const bodyEscaped = source.body
    .replace(/\\/g, "\\\\")
    .replace(/"""/g, '""\\"');
  const lines = [
    GENERATED_HEADER_TOML,
    "",
    `name = "${source.name}"`,
    `description = ${JSON.stringify(source.description)}`,
    `tools = [${tools}]`,
    `model = "${model}"`,
    "",
    "developer_instructions = \"\"\"",
    bodyEscaped.trimEnd(),
    "\"\"\"",
    "",
  ];
  return lines.join("\n");
}

function ensureEmptyDir(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

function listSourceFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort();
}

function renderAllSubagents(sourceDir) {
  const files = listSourceFiles(sourceDir);
  /** @type {Array<{ name: string, mdPath: string, mdContent: string, tomlPath: string, tomlContent: string }>} */
  const rendered = [];
  for (const file of files) {
    const source = readSource(join(sourceDir, file));
    const baseName = file.replace(/\.json$/, "");
    rendered.push({
      name: baseName,
      mdPath: `${baseName}.md`,
      mdContent: renderClaudeCodeMd(source),
      tomlPath: `${baseName}.toml`,
      tomlContent: renderCodexToml(source),
    });
  }
  return rendered;
}

export function generateSubagents(repoRoot) {
  const sourceDir = resolve(repoRoot, SOURCE_DIR);
  const claudeCodeDir = resolve(repoRoot, CLAUDE_CODE_OUT_DIR);
  const codexDir = resolve(repoRoot, CODEX_OUT_DIR);

  ensureEmptyDir(claudeCodeDir);
  ensureEmptyDir(codexDir);

  const rendered = renderAllSubagents(sourceDir);
  for (const entry of rendered) {
    writeFileSync(
      join(claudeCodeDir, entry.mdPath),
      entry.mdContent,
      "utf-8",
    );
    writeFileSync(
      join(codexDir, entry.tomlPath),
      entry.tomlContent,
      "utf-8",
    );
  }

  return { count: rendered.length };
}

/**
 * Re-renders every subagent from its canonical JSON and compares the
 * result with the checked-in generated files. Returns an array of
 * human-readable issue strings (empty when everything is in sync).
 */
export function verifySubagentsUpToDate(repoRoot) {
  const sourceDir = resolve(repoRoot, SOURCE_DIR);
  const claudeCodeDir = resolve(repoRoot, CLAUDE_CODE_OUT_DIR);
  const codexDir = resolve(repoRoot, CODEX_OUT_DIR);
  const issues = [];

  if (!existsSync(sourceDir)) {
    // No canonical sources yet; treat as a clean slate.
    return issues;
  }

  const rendered = renderAllSubagents(sourceDir);
  const expectedClaude = new Set(rendered.map((r) => r.mdPath));
  const expectedCodex = new Set(rendered.map((r) => r.tomlPath));

  const actualClaude = existsSync(claudeCodeDir)
    ? readdirSync(claudeCodeDir)
        .filter((name) => name.endsWith(".md"))
        .sort()
    : [];
  const actualCodex = existsSync(codexDir)
    ? readdirSync(codexDir)
        .filter((name) => name.endsWith(".toml"))
        .sort()
    : [];

  for (const name of actualClaude) {
    if (!expectedClaude.has(name)) {
      issues.push(
        `subagents: ${CLAUDE_CODE_OUT_DIR}/${name} has no canonical source; run pnpm sync:mirrors`,
      );
    }
  }
  for (const name of actualCodex) {
    if (!expectedCodex.has(name)) {
      issues.push(
        `subagents: ${CODEX_OUT_DIR}/${name} has no canonical source; run pnpm sync:mirrors`,
      );
    }
  }

  for (const entry of rendered) {
    const claudePath = join(claudeCodeDir, entry.mdPath);
    if (!existsSync(claudePath)) {
      issues.push(
        `subagents: missing ${CLAUDE_CODE_OUT_DIR}/${entry.mdPath}; run pnpm sync:mirrors`,
      );
    } else {
      const actual = readFileSync(claudePath, "utf-8");
      if (actual !== entry.mdContent) {
        issues.push(
          `subagents: ${CLAUDE_CODE_OUT_DIR}/${entry.mdPath} is stale; run pnpm sync:mirrors`,
        );
      }
    }

    const codexPath = join(codexDir, entry.tomlPath);
    if (!existsSync(codexPath)) {
      issues.push(
        `subagents: missing ${CODEX_OUT_DIR}/${entry.tomlPath}; run pnpm sync:mirrors`,
      );
    } else {
      const actual = readFileSync(codexPath, "utf-8");
      if (actual !== entry.tomlContent) {
        issues.push(
          `subagents: ${CODEX_OUT_DIR}/${entry.tomlPath} is stale; run pnpm sync:mirrors`,
        );
      }
    }
  }

  return issues;
}

// Allow direct invocation: `node packages/dev-tools/scripts/gen-subagents.mjs`
const invokedDirectly = import.meta.url === `file://${process.argv[1]}`;
if (invokedDirectly) {
  const repoRoot = resolve(new URL("../../..", import.meta.url).pathname);
  const { count } = generateSubagents(repoRoot);
  console.log(
    `libretto: generated ${count} subagent${count === 1 ? "" : "s"} under ${CLAUDE_CODE_OUT_DIR} and ${CODEX_OUT_DIR}`,
  );
}
