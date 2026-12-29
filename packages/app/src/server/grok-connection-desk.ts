/**
 * Connection screen markup and the interview gate.
 * The look follows the approved connection mockup. The rest of the desk stays as it is.
 */

import { escapeHtml } from "../card.ts";
import { GUIDED_SAMPLE_LABEL } from "../guided-sample.ts";
import {
  CHECK_ACTION_LABEL,
  CONNECTED_LABEL,
  NOT_CONNECTED_LABEL,
  PASSWORD_LINE,
  type GrokConnectionSnapshot,
} from "./grok-connection-runtime.ts";

export const GROK_BLOCK_MESSAGE = "Grok is not connected. Sign in to Grok before the interview starts.";

const INTERVIEW_POSTS = new Set([
  "/api/answer",
  "/api/suggest",
  "/api/skip",
  "/api/undo",
  "/api/brief/draft",
  "/api/brief/approve",
  "/api/brief/change",
  "/api/interview/restart",
  "/approve",
]);

const CONNECTION_POSTS = new Set([
  "/api/grok/login",
  "/api/grok/recheck",
  "/api/project/guided-sample",
  "/api/project/guided-sample-exit",
  "/api/project/new",
  "/api/project/open",
  "/api/project/save",
  "/api/project/remove",
]);

export function interviewBlocked(pathname: string, snapshot: GrokConnectionSnapshot | null, guidedSample: boolean): boolean {
  if (snapshot === null || snapshot.canInterview || guidedSample) return false;
  return INTERVIEW_POSTS.has(pathname);
}

/** Desk writes stay closed until Grok is connected, except connection, install, and project setup. */
export function connectionPostBlocked(
  pathname: string,
  snapshot: GrokConnectionSnapshot | null,
  guidedSample: boolean,
): boolean {
  if (snapshot === null || snapshot.canInterview || guidedSample) return false;
  if (CONNECTION_POSTS.has(pathname) || pathname.startsWith("/api/tools")) return false;
  if (pathname.startsWith("/flow/")) return true;
  return pathname.startsWith("/api/") || pathname === "/approve" || pathname === "/settings" || pathname === "/context";
}

const DESK_PAGES = new Set([
  "/gates",
  "/gallery",
  "/taste",
  "/logo-ideas",
  "/sections",
  "/motion",
  "/context",
  "/context/asset",
  "/brand",
  "/approve",
  "/approve/picks",
  "/approve/picks/shot",
  "/tools",
  "/settings",
  "/hh-dashboard",
  "/desk/sketch",
]);

export function connectionPageAllowed(pathname: string): boolean {
  if (pathname === "/" || pathname === "/api/grok/status" || pathname === "/api/grok/recheck-status") return true;
  if (pathname.startsWith("/src/") || pathname.startsWith("/public/") || pathname.startsWith("/client/")) return true;
  if (pathname.startsWith("/vendor") || pathname.startsWith("/api/tools")) return true;
  if (DESK_PAGES.has(pathname)) return false;
  if (pathname.startsWith("/site-preview") || pathname.startsWith("/guided-sample/preview")) return false;
  if (pathname.startsWith("/api/")) return false;
  return true;
}

export function renderConnectionStatus(snapshot: GrokConnectionSnapshot, placement: "inline" | "desk" = "inline"): string {
  const off = snapshot.canInterview ? "" : " hh-grok-status--off";
  const checking = snapshot.checking ? " hh-grok-status--checking" : "";
  const desk = placement === "desk" ? " hh-grok-status--desk" : "";
  const reconnect = snapshot.reconnect
    ? `<button class="hh-grok-reconnect" type="button" data-grok-reconnect>Reconnect</button>`
    : "";
  const check = `<button class="hh-grok-check" type="button" data-grok-check-run>${escapeHtml(CHECK_ACTION_LABEL)}</button>`;
  return `<div class="hh-grok-status${off}${checking}${desk}" data-grok-status="${snapshot.canInterview ? "on" : "off"}" data-grok-checking="${snapshot.checking ? "1" : "0"}"><span class="hh-grok-status__dot"></span><span data-grok-status-label>${escapeHtml(snapshot.label)}</span>${reconnect}${check}</div>`;
}

export function renderSettingsConnection(snapshot: GrokConnectionSnapshot): string {
  return `<section class="hh-grok-settings" data-grok-settings>
        <h2>Grok connection</h2>
        <p data-grok-settings-cli>${escapeHtml(cliLine(snapshot))}</p>
        <p data-grok-settings-signin>${escapeHtml(signInLine(snapshot))}</p>
        <p data-grok-settings-test>${escapeHtml(testLine(snapshot))}</p>
        <p class="hh-grok-settings__detail" data-grok-check>${escapeHtml(snapshot.checkDetail)}</p>
        <button class="hh-connect-btn" type="button" data-grok-check-run>${escapeHtml(CHECK_ACTION_LABEL)}</button>
        <p class="hh-connect-live" data-grok-live aria-live="polite"></p>
      </section>`;
}

/** Keep the connection pill on desk pages that do not already render it. */
export function withDeskConnectionStatus(html: string, snapshot: GrokConnectionSnapshot): string {
  let page = html;
  if (!page.includes("/src/grok-connection.css")) {
    page = page.replace("</head>", `    <link rel="stylesheet" href="/src/grok-connection.css" />\n  </head>`);
  }
  if (!page.includes("data-grok-status")) {
    const pill = renderConnectionStatus(snapshot, "desk");
    const headerEnd = page.indexOf("</header>");
    if (headerEnd !== -1) {
      page = `${page.slice(0, headerEnd)}${pill}${page.slice(headerEnd)}`;
    } else {
      page = page.replace("</body>", `<aside class="hh-grok-landmark" aria-label="Grok connection">${pill}</aside>\n  </body>`);
    }
  }
  if (page.includes("data-settings-form") && !page.includes("data-grok-settings")) {
    const panel = renderSettingsConnection(snapshot);
    if (page.includes("</main>")) page = page.replace("</main>", `${panel}\n    </main>`);
    else page = `${page}\n${panel}`;
  }
  const script = page.includes("/client/grok-connection.js")
    ? ""
    : `\n    <script type="module" src="/client/grok-connection.js"></script>`;
  return page.replace("</body>", `${script}\n  </body>`);
}

export function renderConnectionPage(input: {
  token: string;
  snapshot: GrokConnectionSnapshot;
  notice: string | null;
  holding: boolean;
}): string {
  const snap = input.snapshot;
  const toolsFound = snap.cli === "found";
  const toolsMissing = snap.cli === "missing";
  const step1 = toolsFound
    ? `<div class="hh-connect-card" data-grok-step="tools">
        <div class="hh-connect-card__head"><span class="hh-connect-num hh-connect-num--done">✓</span><b>1. Grok tools</b></div>
        <p>Installed on this computer.</p>
        <p class="hh-connect-ok">Found</p>
      </div>`
    : toolsMissing
      ? `<div class="hh-connect-card hh-connect-card--now" data-grok-step="tools">
        <div class="hh-connect-card__head"><span class="hh-connect-num">1</span><b>1. Grok tools</b></div>
        <p>${escapeHtml(snap.missingCliSentence ?? "The Grok tools are not installed on this computer.")}</p>
        <button class="hh-connect-btn" type="button" data-grok-install data-grok-plan="/api/tools/plan">Install the Grok tools</button>
        <div class="hh-connect-install" data-grok-install-panel hidden>
          <p data-grok-install-command></p>
          <button class="hh-connect-btn" type="button" data-grok-install-confirm>Yes, install the Grok tools</button>
        </div>
      </div>`
      : `<div class="hh-connect-card hh-connect-card--now" data-grok-step="tools">
        <div class="hh-connect-card__head"><span class="hh-connect-num">1</span><b>1. Grok tools</b></div>
        <p>Checking whether the Grok tools are installed.</p>
        <p class="hh-connect-muted">Checking</p>
      </div>`;
  const signLabel = snap.reconnect ? "Reconnect" : "Sign in to Grok";
  const step2Now = toolsFound && !snap.canInterview && !snap.checking;
  const step2 = `<div class="hh-connect-card${step2Now ? " hh-connect-card--now" : ""}" data-grok-step="signin">
        <div class="hh-connect-card__head"><span class="hh-connect-num${snap.signIn === "done" ? " hh-connect-num--done" : ""}">${snap.signIn === "done" ? "✓" : "2"}</span><b>2. Sign in to Grok</b></div>
        <p>A Grok page opens in your browser. Sign in there, the usual way.</p>
        <button class="hh-connect-btn" type="button" data-grok-login ${toolsFound ? "" : "disabled"}>${escapeHtml(signLabel)}</button>
      </div>`;
  const checkLine = checkLineFor(snap);
  const retry = `<button class="hh-connect-btn hh-connect-btn--secondary" type="button" data-grok-check-run>${escapeHtml(CHECK_ACTION_LABEL)}</button>`;
  const step3 = `<div class="hh-connect-card${snap.canInterview ? "" : snap.checking ? " hh-connect-card--now" : " hh-connect-card--wait"}" data-grok-step="check">
        <div class="hh-connect-card__head"><span class="hh-connect-num${snap.check === "passed" ? " hh-connect-num--done" : ""}">${snap.check === "passed" ? "✓" : "3"}</span><b>3. Check it works</b></div>
        <p>The guide sends one tiny test and confirms your subscription answers.</p>
        <p class="hh-connect-muted" data-grok-check>${escapeHtml(checkLine)}</p>
        ${retry}
      </div>`;
  const notice = input.notice === null || input.notice === "" ? "" : `<p class="hh-connect-notice">${escapeHtml(input.notice)}</p>`;
  const projectNote = input.holding
    ? `<p class="hh-connect-muted">After Grok is connected, name a project or open one you already have.</p>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="hh-csrf" content="${escapeHtml(input.token)}" />
    <title>Connect your Grok account</title>
    <link rel="stylesheet" href="/src/grok-connection.css" />
  </head>
  <body class="hh-shell hh-connect" data-grok-connect>
    <header class="hh-connect-top">
      <div class="hh-connect-brand"><span class="hh-connect-mark">H</span>Hitchhiker's Guide to Web Design</div>
      <div class="hh-connect-topr">
        ${renderConnectionStatus(snap)}
        <a class="hh-connect-gear" href="/settings" aria-label="Settings"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg></a>
      </div>
    </header>
    <nav class="hh-connect-steps" aria-label="Setup steps">
      <span class="hh-connect-step hh-connect-step--now"><span>1</span>Connect</span>
      <span class="hh-connect-step"><span>2</span>Your project</span>
      <span class="hh-connect-step"><span>3</span>Taste</span>
      <span class="hh-connect-step"><span>4</span>Brand and look</span>
      <span class="hh-connect-step"><span>5</span>Sections</span>
      <span class="hh-connect-step"><span>6</span>Build</span>
      <span class="hh-connect-step"><span>7</span>Publish</span>
    </nav>
    <main class="hh-connect-main">
      <h1>Connect your Grok account</h1>
      <p class="hh-connect-lead">The guide designs and builds with your own Grok subscription. This takes about a minute, and you only do it once.</p>
      ${notice}
      <div class="hh-connect-grid">
        ${step1}
        ${step2}
        ${step3}
      </div>
      <aside class="hh-connect-note">
        <p><b>Your password stays with Grok.</b> The guide never asks for your password, and it never sees or stores your sign-in details. Grok handles the sign-in on its own page. If you get signed out later, a Reconnect button appears right here.</p>
        <p class="hh-connect-limit">The guide can find the Grok tools, start the official sign-in, and check again. It cannot sign in for you.</p>
      </aside>
      <p class="hh-connect-foot">No Grok account yet? <a href="https://grok.com">Create one on grok.com</a> · Tools missing? <button class="hh-connect-link" type="button" data-grok-install>Install the Grok tools</button></p>
      <form method="post" action="/api/project/guided-sample" class="hh-connect-sample" data-guided-sample-start>
        <input type="hidden" name="csrf" value="${escapeHtml(input.token)}" />
        <button class="hh-connect-btn hh-connect-btn--secondary" type="submit">${escapeHtml(GUIDED_SAMPLE_LABEL)}</button>
      </form>
      ${projectNote}
      <p class="hh-connect-live" data-grok-live aria-live="polite">${snap.checking ? "Checking the Grok connection." : ""}</p>
    </main>
    <script type="module" src="/client/grok-connection.js"></script>
  </body>
</html>`;
}

export function connectionStatusLabel(connected: boolean): string {
  return connected ? CONNECTED_LABEL : NOT_CONNECTED_LABEL;
}

function checkLineFor(snap: GrokConnectionSnapshot): string {
  if (snap.checking) return "Checking the Grok connection.";
  if (snap.check === "unconfirmed") return snap.checkDetail;
  if (snap.canInterview) return "Confirmed";
  if (snap.cli === "missing") return "Waiting for the Grok tools";
  if (snap.signIn === "done") return snap.checkDetail;
  return "Waiting for step 2";
}

function cliLine(snapshot: GrokConnectionSnapshot): string {
  if (snapshot.checking && snapshot.cli === "unknown") return "Grok tools: checking.";
  if (snapshot.cli === "found") return "Grok tools: installed.";
  if (snapshot.cli === "missing") return "Grok tools: not installed.";
  return "Grok tools: checking.";
}

function signInLine(snapshot: GrokConnectionSnapshot): string {
  if (snapshot.checking && snapshot.signIn === "unknown") return "Signed in: checking.";
  if (snapshot.signIn === "done") return "Signed in: yes.";
  if (snapshot.signIn === "waiting") return "Signed in: waiting for the Grok page.";
  return "Signed in: no.";
}

function testLine(snapshot: GrokConnectionSnapshot): string {
  if (snapshot.checking) return "Test answered: checking.";
  if (snapshot.check === "passed") return "Test answered: yes.";
  if (snapshot.check === "unconfirmed") return "Test answered: could not confirm.";
  return "Test answered: no.";
}

export { PASSWORD_LINE, CHECK_ACTION_LABEL };
