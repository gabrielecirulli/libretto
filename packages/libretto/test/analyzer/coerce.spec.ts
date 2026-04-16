import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { LanguageModel } from "ai";
import {
  coerceAnalyzer,
  VercelAiAnalyzer,
  type Analyzer,
  type AnalyzerRequest,
} from "../../src/shared/analyzer/index.js";

function makeStubModel(): LanguageModel {
  return {} as LanguageModel;
}

function makeStubAnalyzer(): Analyzer {
  return {
    name: "stub",
    async analyze<T extends z.ZodType>(
      _request: AnalyzerRequest<T>,
    ): Promise<z.infer<T>> {
      throw new Error("not implemented");
    },
  };
}

describe("coerceAnalyzer", () => {
  it("returns the explicit analyzer when both analyzer and model are provided", () => {
    const analyzer = makeStubAnalyzer();
    const coerced = coerceAnalyzer(analyzer, makeStubModel());
    expect(coerced).toBe(analyzer);
  });

  it("returns the explicit analyzer when only analyzer is provided", () => {
    const analyzer = makeStubAnalyzer();
    const coerced = coerceAnalyzer(analyzer, undefined);
    expect(coerced).toBe(analyzer);
  });

  it("wraps the model in a VercelAiAnalyzer when only model is provided", () => {
    const coerced = coerceAnalyzer(undefined, makeStubModel());
    expect(coerced).toBeInstanceOf(VercelAiAnalyzer);
    expect(coerced?.name).toBe("vercel-ai");
  });

  it("returns undefined when neither analyzer nor model is provided", () => {
    const coerced = coerceAnalyzer(undefined, undefined);
    expect(coerced).toBeUndefined();
  });
});
