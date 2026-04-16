import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  readAnalyzerStrategy,
  readLibrettoConfig,
  writeAnalyzerStrategy,
  writeLibrettoConfig,
} from "../src/cli/core/config.js";

describe("analyzer.strategy config field", () => {
  let configPath: string;

  beforeEach(() => {
    const dir = mkdtempSync(join(tmpdir(), "libretto-strategy-config-"));
    configPath = join(dir, "config.json");
  });

  afterEach(() => {
    rmSync(configPath, { force: true });
  });

  it("returns null when no strategy is set", () => {
    expect(readAnalyzerStrategy(configPath)).toBeNull();
  });

  it("round-trips handoff:claude-code through the config", () => {
    writeAnalyzerStrategy("handoff:claude-code", configPath);
    expect(readAnalyzerStrategy(configPath)).toBe("handoff:claude-code");
  });

  it("persists analyzer.strategy alongside existing fields", () => {
    writeLibrettoConfig(
      { version: 1, snapshotModel: "openai/gpt-5.4" },
      configPath,
    );
    writeAnalyzerStrategy("handoff:codex", configPath);

    const persisted = readLibrettoConfig(configPath);
    expect(persisted.snapshotModel).toBe("openai/gpt-5.4");
    expect(persisted.analyzer?.strategy).toBe("handoff:codex");

    // Confirm the serialized layout stays stable.
    const raw = JSON.parse(readFileSync(configPath, "utf-8")) as {
      analyzer?: { strategy?: string };
      snapshotModel?: string;
    };
    expect(raw.snapshotModel).toBe("openai/gpt-5.4");
    expect(raw.analyzer?.strategy).toBe("handoff:codex");
  });

  it("rejects unknown strategy values", () => {
    expect(() =>
      writeLibrettoConfig(
        { version: 1, analyzer: { strategy: "bogus" as never } },
        configPath,
      ),
    ).toThrow();
  });
});
