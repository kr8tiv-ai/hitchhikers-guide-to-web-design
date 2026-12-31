/**
 * Write the accounts and listings runtime into a project.
 * The designed front end stays. The browser talks to the connected backend.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NOT_LIVE_LINE } from "./backend.ts";
import { accountsScopeFromAnswers } from "../guide/accounts-scope.ts";
import { resolveSiteOutputDir, siteOutputReady } from "../spec/site-output.ts";
import { backendConnected, readBackendConnection } from "./connect.ts";
import { VIDEO_LIMIT_LINE } from "./limits.ts";
import { listingsRuntimeJs } from "./runtime.ts";
import { LISTINGS_SCHEMA_SQL } from "./schema.ts";

export function writeAccountsSite(
  projectDir: string,
  answers: ReadonlyArray<{ id: string; value?: string; text?: string }>,
  brief = "",
): { written: boolean; live: boolean } {
  const scope = accountsScopeFromAnswers(answers);
  const needed = scope.needed || accountsScopeFromAnswers([{ id: "Q-10", value: brief }]).needed;
  if (!needed) return { written: false, live: false };
  const live = backendConnected(projectDir);
  const connection = readBackendConnection(projectDir);
  const runtime = listingsRuntimeJs();
  const hidden = path.join(projectDir, ".hitchhiker", "accounts");
  const pub = path.join(projectDir, "public");
  mkdirSync(hidden, { recursive: true });
  mkdirSync(pub, { recursive: true });
  const publicHtml = siteHtml(live, connection?.url ?? "", connection?.anonKey ?? "", "", "", "");
  writeFileSync(path.join(hidden, "schema.sql"), LISTINGS_SCHEMA_SQL, "utf8");
  writeFileSync(path.join(hidden, "PLAN.md"), planMarkdown(live), "utf8");
  writeFileSync(path.join(hidden, "site.html"), publicHtml.replace('src="listings-runtime.js"', 'src="runtime.js"'), "utf8");
  writeFileSync(path.join(hidden, "runtime.js"), runtime, "utf8");
  writeFileSync(path.join(pub, "listings.html"), publicHtml, "utf8");
  writeFileSync(path.join(pub, "listings-runtime.js"), runtime, "utf8");
  writeFileSync(path.join(pub, "listings.css"), listingsCss(false), "utf8");
  if (siteOutputReady(projectDir)) {
    writeDesignedListings(projectDir, live, connection?.url ?? "", connection?.anonKey ?? "", runtime);
  }
  return { written: true, live };
}

function writeDesignedListings(projectDir: string, live: boolean, url: string, anonKey: string, runtime: string): void {
  const output = resolveSiteOutputDir(projectDir);
  const home = existsSync(output.entryAbs) ? readFileSync(output.entryAbs, "utf8") : "";
  const chrome = siteChrome(home);
  const html = siteHtml(live, url, anonKey, chrome.head, chrome.header, chrome.bodyAttrs);
  writeFileSync(path.join(output.abs, "listings.html"), html, "utf8");
  writeFileSync(path.join(output.abs, "listings-runtime.js"), runtime, "utf8");
  writeFileSync(path.join(output.abs, "listings.css"), `${listingsCss(true)}${chrome.inlineCss}`, "utf8");
}

function siteChrome(home: string): { head: string; header: string; bodyAttrs: string; inlineCss: string } {
  const links = [...home.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi)].map((match) => match[0]);
  const styles = [...home.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((match) => match[1] ?? "");
  const header = /<header\b[\s\S]*?<\/header>/i.exec(home)?.[0] ?? "";
  const bodyAttrs = /<body\b([^>]*)>/i.exec(home)?.[1] ?? "";
  const inlineCss = styles.length === 0 ? "" : `\n${styles.join("\n")}\n`;
  return { head: links.join("\n  "), header, bodyAttrs, inlineCss };
}

function planMarkdown(live: boolean): string {
  return [
    "# Accounts and listings",
    "",
    live
      ? "Backend settings saved. Check sign-in, listings and uploads before publishing."
      : NOT_LIVE_LINE,
    "",
    "Connect the project URL and the public anon key at publish. This is separate from the Grok connection.",
    "Run the generated schema.sql on the connected project. Add the full published listings.html URL to the sign-in service’s allowed redirect URLs for password reset emails.",
    "The schema makes listing-media private, including an existing bucket. Update the generated listings runtime alongside the schema. Older public media links will stop working. Only use a bucket dedicated to this site.",
    "Check that a visitor can view a published photo and video while draft files remain private. Issued links expire after five minutes.",
    "Never paste a service-role secret. Passwords stay with the sign-in service.",
    VIDEO_LIMIT_LINE,
    "Payments stay out of scope unless asked.",
    "",
  ].join("\n");
}

function listingsCss(designed: boolean): string {
  const rules = [
    "main.hh-listings { max-width: 720px; margin: 0 auto; padding: 24px; display: grid; gap: 16px; }",
    "main.hh-listings form, main.hh-listings article, main.hh-listings ul { display: grid; gap: 8px; }",
    "main.hh-listings article[hidden], main.hh-listings form[hidden] { display: none; }",
    "main.hh-listings article { min-width: 0; }",
    "main.hh-listings article img, main.hh-listings article video { max-width: 100%; height: auto; }",
    "main.hh-listings label { display: grid; gap: 4px; }",
    "main.hh-listings input, main.hh-listings textarea, main.hh-listings button { font: inherit; padding: 8px 10px; }",
    "main.hh-listings button, [data-sign-out] { font: inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid currentColor; background: transparent; color: inherit; }",
    "",
  ];
  if (!designed) {
    rules.unshift('body { margin: 0; font-family: Inter, "Segoe UI", sans-serif; background: #fff; color: #17191c; }');
  }
  return rules.join("\n");
}

function siteHtml(live: boolean, url: string, anonKey: string, head: string, header: string, bodyAttrs: string): string {
  const status = live ? "" : "Sign-in is not connected yet.";
  const chromeHead = head === "" ? `<link rel="stylesheet" href="listings.css" />` : `${head}\n  <link rel="stylesheet" href="listings.css" />`;
  const chromeHeader = header === "" ? `<header><strong>Listings</strong></header>` : header;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Listings</title>
  ${chromeHead}
</head>
<body${bodyAttrs}>
  ${chromeHeader}
  <main class="hh-listings" data-listings-page>
  <p data-accounts-status role="status">${status}</p>
  <form data-new-password method="post" hidden>
    <label>New password <input name="password" type="password" autocomplete="new-password" required /></label>
    <label>Confirm new password <input name="confirm" type="password" autocomplete="new-password" required /></label>
    <button type="submit">Save new password</button>
  </form>
  <p>${VIDEO_LIMIT_LINE}</p>
  <form data-sign-up>
    <label>Email <input name="email" type="email" autocomplete="username" /></label>
    <label>Password <input name="password" type="password" autocomplete="new-password" /></label>
    <button type="submit" disabled>Create account</button>
  </form>
  <form data-sign-in>
    <label>Email <input name="email" type="email" autocomplete="username" /></label>
    <label>Password <input name="password" type="password" autocomplete="current-password" /></label>
    <button type="submit" disabled>Sign in</button>
  </form>
  <button type="button" data-sign-out disabled>Sign out</button>
  <form data-reset>
    <label>Email <input name="email" type="email" /></label>
    <button type="submit" disabled>Reset password</button>
  </form>
  <form data-filter>
    <label>Filter <input name="q" type="search" /></label>
    <button type="submit">Show listings</button>
  </form>
  <ul data-listings></ul>
  <article data-listing-detail hidden></article>
  <form data-listing>
    <label>Title <input name="title" /></label>
    <label>Place <input name="place" /></label>
    <label>Details <textarea name="body"></textarea></label>
    <label>Photo or video <input name="media" type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm" /></label>
    <button type="submit" disabled>Save listing</button>
  </form>
  </main>
  <script type="application/json" data-backend>${JSON.stringify({ url, anonKey, live })}</script>
  <script src="listings-runtime.js"></script>
</body>
</html>
`;
}
