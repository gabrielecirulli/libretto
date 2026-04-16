import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  defaultStrategyForHarnesses,
  detectHarnesses,
} from "../src/cli/core/harness.js";

describe("detectHarnesses", () => {
  let repoRoot: string;

  beforeEach(() => {
    repoRoot = mkdtempSync(join(tmpdir(), "libretto-harness-test-"));
  });

  afterEach(() => {
    rmSync(repoRoot, { recursive: true, force: true });
  });

  it("returns no harnesses for an empty repo with no env hints", () => {
    const detected = detectHarnesses(repoRoot, { HOME: repoRoot, PATH: "" });
    expect(detected).toEqual([]);
  });

  it("detects Claude Code from the CLAUDECODE env var", () => {
    const detected = detectHarnesses(repoRoot, {
      CLAUDECODE: "1",
      HOME: repoRoot,
      PATH: "",
    });
    expect(detected.map((d) => d.id)).toContain("claude-code");
  });

  it("detects Claude Code from a .claude/ directory", () => {
    mkdirSync(join(repoRoot, ".claude"));
    const detected = detectHarnesses(repoRoot, { HOME: repoRoot, PATH: "" });
    expect(detected.some((d) => d.id === "claude-code")).toBe(true);
  });

  it("detects Codex from the AGENT env var", () => {
    const detected = detectHarnesses(repoRoot, {
      AGENT: "codex",
      HOME: repoRoot,
      PATH: "",
    });
    expect(detected.map((d) => d.id)).toContain("codex");
  });

  it("detects Codex from a .codex/ directory", () => {
    mkdirSync(join(repoRoot, ".codex"));
    const detected = detectHarnesses(repoRoot, { HOME: repoRoot, PATH: "" });
    expect(detected.some((d) => d.id === "codex")).toBe(true);
  });

  it("detects both harnesses when both are present", () => {
    mkdirSync(join(repoRoot, ".claude"));
    mkdirSync(join(repoRoot, ".codex"));
    const detected = detectHarnesses(repoRoot, { HOME: repoRoot, PATH: "" });
    expect(detected.map((d) => d.id).sort()).toEqual(["claude-code", "codex"]);
  });
});

describe("defaultStrategyForHarnesses", () => {
  it("returns null when no harnesses are detected", () => {
    expect(defaultStrategyForHarnesses([])).toBeNull();
  });

  it("prefers Claude Code over Codex", () => {
    const result = defaultStrategyForHarnesses([
      { id: "codex", reason: ".codex/ present" },
      { id: "claude-code", reason: ".claude/ present" },
    ]);
    expect(result).toBe("handoff:claude-code");
  });

  it("falls back to Codex when Claude Code is absent", () => {
    const result = defaultStrategyForHarnesses([
      { id: "codex", reason: ".codex/ present" },
    ]);
    expect(result).toBe("handoff:codex");
  });
});
