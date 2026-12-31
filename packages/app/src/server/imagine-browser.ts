/**
 * Opt-in Imagine in the desk's own browser profile.
 * The user signs in. This file never reads cookies, storage state, or tokens.
 */

import path from "node:path";

export interface ImagineDriver {
  openImagine(projectDir: string): Promise<void>;
  submitStill(prompt: string): Promise<{ bytes: Uint8Array } | { handsBack: string }>;
  submitVideo(prompt: string): Promise<{ bytes: Uint8Array } | { handsBack: string }>;
}

const BLOCK = /captcha|sign in|log in|rate limit|too many requests|verify you are human/i;
const CREDIT_STATUS = '[role="status"]:visible';
const GROK_ARTICLE = ':is(article, [role="article"])[aria-label="Grok"]:visible';
const CREDITS_USED = /you['’]ve used all your credits/i;
const GENERATION_CREDITS_USED = /media generation credits are used up for now/i;
const WAIT_FOR_CREDITS = "Grok Imagine is out of media generation credits. Wait for your credits to reset, then try again.";

interface PromptLocator {
  count(): Promise<number>;
  first(): { fill(value: string): Promise<void>; press(key: string): Promise<void> };
}

interface MediaLocator {
  waitFor(options: { timeout: number }): Promise<void>;
  getAttribute(name: string): Promise<string | null>;
}

interface PageLike {
  goto(url: string, options?: { waitUntil?: "domcontentloaded" }): Promise<unknown>;
  locator(selector: string): PromptLocator & {
    allInnerTexts(): Promise<string[]>;
    innerText(): Promise<string>;
    last(): MediaLocator;
    nth?(index: number): MediaLocator;
  };
  getByRole(role: "textbox", options: { name: string; exact: boolean }): PromptLocator;
  request: { get(url: string): Promise<{ ok(): boolean; body(): Promise<Buffer> }> };
}

interface ContextLike {
  pages(): PageLike[];
  newPage(): Promise<PageLike>;
  close(): Promise<void>;
}

interface PlaywrightLike {
  chromium: {
    launchPersistentContext(dir: string, options: { headless: boolean }): Promise<ContextLike>;
  };
}

export async function driverFor(
  enabled: boolean,
  factory: () => Promise<ImagineDriver>,
): Promise<ImagineDriver | undefined> {
  if (!enabled) return undefined;
  return factory();
}

export async function embeddedImagineDriver(projectDir: string): Promise<ImagineDriver> {
  const playwright = (await import("@playwright/test")) as unknown as PlaywrightLike;
  return createEmbeddedDriver(projectDir, playwright);
}

export function createEmbeddedDriver(projectDir: string, playwright: PlaywrightLike): ImagineDriver {
  const profile = path.join(projectDir, ".hitchhiker", "browser-profile");
  const open = async (): Promise<{ context: ContextLike; page: PageLike; text: string }> => {
    const context = await playwright.chromium.launchPersistentContext(profile, { headless: false });
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto("https://grok.com/imagine", { waitUntil: "domcontentloaded" });
    const text = await page.locator("body").innerText();
    return { context, page, text };
  };
  const hands = "A captcha, sign-in, or limit is showing. Sign in yourself in the desk browser. Nothing was generated.";
  return {
    async openImagine() {
      const session = await open();
      await session.context.close();
    },
    async submitStill(prompt) {
      return submit(open, prompt, "img", hands);
    },
    async submitVideo(prompt) {
      return submit(open, prompt, "video", hands);
    },
  };
}

async function submit(
  open: () => Promise<{ context: ContextLike; page: PageLike; text: string }>,
  prompt: string,
  selector: "img" | "video",
  hands: string,
): Promise<{ bytes: Uint8Array } | { handsBack: string }> {
  const session = await open();
  try {
    const { page } = session;
    if (await creditsUsed(page)) return { handsBack: WAIT_FOR_CREDITS };
    if (BLOCK.test(session.text)) return { handsBack: hands };
    let box = page.getByRole("textbox", { name: "Message Grok", exact: true });
    if ((await box.count()) === 0) box = page.locator("textarea:visible");
    if ((await box.count()) === 0) return { handsBack: hands };
    const before = await page.locator(selector).count();
    const priorCreditFailures = await generationCreditFailures(page);
    await box.first().fill(prompt);
    await box.first().press("Enter");
    const result = await waitForNewMedia(page, selector, before, priorCreditFailures);
    if (result === undefined) return { handsBack: hands };
    if ("handsBack" in result) return result;
    const src = await result.getAttribute("src");
    if (src === null || src.length === 0) return { handsBack: hands };
    const response = await session.page.request.get(src);
    if (!response.ok()) return { handsBack: hands };
    return { bytes: new Uint8Array(await response.body()) };
  } finally {
    await session.context.close();
  }
}

async function creditsUsed(page: PageLike): Promise<boolean> {
  const statuses = await page.locator(CREDIT_STATUS).allInnerTexts();
  return statuses.some((status) => CREDITS_USED.test(status));
}

async function generationCreditFailures(page: PageLike): Promise<number> {
  const replies = await page.locator(GROK_ARTICLE).allInnerTexts();
  return replies.filter((reply) => GENERATION_CREDITS_USED.test(reply)).length;
}

async function waitForNewMedia(
  page: PageLike,
  selector: "img" | "video",
  before: number,
  priorCreditFailures: number,
): Promise<MediaLocator | { handsBack: string } | undefined> {
  const deadline = Date.now() + 120_000;
  const media = page.locator(selector);
  while (Date.now() < deadline) {
    if (await creditsUsed(page) || (await generationCreditFailures(page)) > priorCreditFailures) {
      return { handsBack: WAIT_FOR_CREDITS };
    }
    const count = await media.count();
    if (count > before) {
      const node = media.nth?.(before) ?? media.last();
      try {
        await node.waitFor({ timeout: Math.min(200, Math.max(1, deadline - Date.now())) });
        return node;
      } catch {
        // A pending media node can stay hidden when Grok reports a generation limit.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return undefined;
}
