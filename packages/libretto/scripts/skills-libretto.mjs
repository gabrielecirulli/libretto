#!/usr/bin/env node

import { cpSync, mkdirSync, rmSync } from "node:fs";

/**
 * @typedef {{
 *   name: string,
 *   kind: "skill" | "agents",
 *   source: string,
 *   targets: string[],
 * }} SkillMirror
 *
 * kind "skill" entries carry a SKILL.md whose `metadata.version` is
 * kept in sync with the libretto package version. kind "agents"
 * entries hold generated subagent definitions and do not carry
 * SKILL.md files.
 */

/** @type {SkillMirror[]} */
export const SKILL_MIRRORS = [
  {
    name: "libretto",
    kind: "skill",
    source: "packages/libretto/skills/libretto",
    targets: [".agents/skills/libretto", ".claude/skills/libretto"],
  },
  {
    name: "libretto-readonly",
    kind: "skill",
    source: "packages/libretto/skills/libretto-readonly",
    targets: [
      ".agents/skills/libretto-readonly",
      ".claude/skills/libretto-readonly",
    ],
  },
  {
    name: "subagents-claude-code",
    kind: "agents",
    source: "packages/libretto/skills/agents/claude-code",
    targets: [".claude/agents"],
  },
  {
    name: "subagents-codex",
    kind: "agents",
    source: "packages/libretto/skills/agents/codex",
    targets: [".agents/agents"],
  },
];

export function syncSkillDir(sourceDir, destDir) {
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(destDir, { recursive: true });
  cpSync(sourceDir, destDir, { recursive: true });
}
