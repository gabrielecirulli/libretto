import type { Page } from "playwright";
import type z from "zod";
import {
  type MinimalLogger,
  defaultLogger,
} from "../../shared/logger/logger.js";
import type { LanguageModel } from "ai";
import { VercelAiAnalyzer } from "../../shared/analyzer/index.js";

export type ExtractOptions<T extends z.ZodType> = {
  page: Page;
  instruction: string;
  schema: T;
  model: LanguageModel;
  logger?: MinimalLogger;
  /** Optional CSS selector to scope extraction to a specific element. */
  selector?: string;
};

/**
 * Generic AI-powered data extraction from page elements.
 * Takes a screenshot (full-page via CDP or scoped to an element),
 * captures DOM content, and uses an LLM to extract structured data
 * matching the provided Zod schema.
 */
export async function extractFromPage<T extends z.ZodType>(
  options: ExtractOptions<T>,
): Promise<z.infer<T>> {
  const {
    page,
    instruction,
    schema,
    selector,
    logger = defaultLogger,
    model,
  } = options;

  let screenshot: string;
  let domContent: string | undefined;

  if (selector) {
    const element = page.locator(selector);
    await element.waitFor({ state: "visible", timeout: 10_000 });

    const screenshotBuffer = await element.screenshot();
    screenshot = screenshotBuffer.toString("base64");

    try {
      domContent = await element.innerHTML();
      if (domContent.length > 30000) {
        domContent = domContent.slice(0, 30000) + "\n... [truncated]";
      }
    } catch {
      domContent = undefined;
    }
  } else {
    const cdpClient = await page.context().newCDPSession(page);
    await cdpClient.send("Page.enable");
    const { data } = await cdpClient.send("Page.captureScreenshot", {
      format: "png",
    });
    screenshot = data;

    try {
      const htmlContent = await page.content();
      domContent =
        htmlContent.length > 50000
          ? htmlContent.slice(0, 50000) + "\n... [truncated]"
          : htmlContent;
    } catch {
      domContent = undefined;
    }
  }

  const prompt = `You are analyzing a screenshot${selector ? " of a specific element" : ""} from a web page to extract structured data.

Instruction: ${instruction}

${domContent ? `Here is the HTML content for additional context:\n<html>\n${domContent}\n</html>` : ""}

Extract the requested information from the screenshot and return it in the specified format. Be precise and only extract what is visible.`;

  const analyzer = new VercelAiAnalyzer(model);
  const result = await analyzer.analyze({
    schema,
    prompt,
    images: [{ bytes: Buffer.from(screenshot, "base64") }],
    temperature: 0,
  });

  logger.info("extractFromPage completed", {
    selector,
    instruction: instruction.slice(0, 100),
  });

  return result;
}
