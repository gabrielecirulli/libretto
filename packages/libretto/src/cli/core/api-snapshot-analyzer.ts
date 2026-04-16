/**
 * API-based snapshot analyzer.
 *
 * Sends the DOM snapshot (condensed or full depending on sizing) and screenshot
 * directly to a supported API provider via the Vercel AI SDK, without spawning
 * a CLI process.
 */

import { readFileSync } from "node:fs";
import type { LoggerApi } from "../../shared/logger/index.js";
import { VercelAiAnalyzer } from "../../shared/analyzer/index.js";
import { resolveModel } from "./resolve-model.js";
import {
  InterpretResultSchema,
  buildInlinePromptSelection,
  getMimeType,
  readFileAsBase64,
  type InterpretResult,
  type InterpretArgs,
} from "./snapshot-analyzer.js";
import { readSnapshotModel } from "./config.js";
import { resolveSnapshotApiModelOrThrow } from "./ai-model.js";

export async function runApiInterpret(
  args: InterpretArgs,
  logger: LoggerApi,
  snapshotModel: string | null = readSnapshotModel(),
): Promise<void> {
  const selection = resolveSnapshotApiModelOrThrow(snapshotModel);

  logger.info("api-interpret-start", {
    objective: args.objective,
    pngPath: args.pngPath,
    htmlPath: args.htmlPath,
    condensedHtmlPath: args.condensedHtmlPath,
    model: selection.model,
    modelSource: selection.source,
  });

  const fullHtmlContent = readFileSync(args.htmlPath, "utf-8");
  const condensedHtmlContent = readFileSync(args.condensedHtmlPath, "utf-8");

  const promptSelection = buildInlinePromptSelection(
    args,
    fullHtmlContent,
    condensedHtmlContent,
    selection.model,
  );

  logger.info("api-interpret-dom-selection", {
    configuredModel: promptSelection.stats.configuredModel,
    fullDomEstimatedTokens: promptSelection.stats.fullDomEstimatedTokens,
    condensedDomEstimatedTokens:
      promptSelection.stats.condensedDomEstimatedTokens,
    contextWindowTokens: promptSelection.budget.contextWindowTokens,
    promptBudgetTokens: promptSelection.budget.promptBudgetTokens,
    selectedDom: promptSelection.domSource,
    selectedHtmlEstimatedTokens: promptSelection.htmlEstimatedTokens,
    selectedPromptEstimatedTokens: promptSelection.promptEstimatedTokens,
    selectionReason: promptSelection.selectionReason,
    truncated: promptSelection.truncated,
  });

  const imageBase64 = readFileAsBase64(args.pngPath);
  const imageMimeType = getMimeType(args.pngPath);
  const imageBytes = Buffer.from(imageBase64, "base64");

  const model = await resolveModel(selection.model);
  const analyzer = new VercelAiAnalyzer(model);

  const parsed: InterpretResult = await analyzer.analyze({
    prompt: promptSelection.prompt,
    images: [{ bytes: imageBytes, mediaType: imageMimeType }],
    schema: InterpretResultSchema,
    temperature: 0.1,
  });

  logger.info("api-interpret-success", {
    selectorCount: parsed.selectors.length,
    answer: parsed.answer.slice(0, 200),
  });

  console.log("");
  console.log("Analysis:");
  console.log(parsed.answer);
  if (parsed.selectors.length > 0) {
    console.log("");
    console.log("Selectors:");
    parsed.selectors.forEach((selector, index) => {
      console.log(`  ${index + 1}. ${selector.label}: ${selector.selector}`);
    });
  }
  if (parsed.notes?.trim()) {
    console.log("");
    console.log(`Notes: ${parsed.notes.trim()}`);
  }
}
