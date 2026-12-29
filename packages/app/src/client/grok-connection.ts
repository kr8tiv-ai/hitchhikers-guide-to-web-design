/**
 * Connection screen actions. No imports, so the desk can serve this file as a module.
 * The page never asks for a password and never reads a token.
 */

interface ConnectNode {
  hidden?: boolean;
  disabled?: boolean;
  textContent?: string | null;
  className?: string;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  addEventListener?(type: string, listener: (event: { preventDefault(): void }) => void): void;
  appendChild?(child: ConnectNode): void;
  remove?(): void;
}

interface ConnectDocument {
  querySelector(selector: string): ConnectNode | null;
  querySelectorAll(selector: string): ArrayLike<ConnectNode>;
  createElement?(tag: string): ConnectNode;
}

interface ConnectSnap {
  canInterview?: boolean;
  label?: string;
  reconnect?: boolean;
  guidedSample?: boolean;
  checking?: boolean;
  check?: string;
  checkDetail?: string;
  cli?: string;
  cliDetail?: string;
  signIn?: string;
}

function meta(document: ConnectDocument, name: string): string {
  const node = document.querySelector(`meta[name="${name}"]`);
  return node?.getAttribute("content") ?? "";
}

function headers(document: ConnectDocument): Record<string, string> {
  return {
    "content-type": "application/json",
    "x-hh-csrf": meta(document, "hh-csrf"),
    "x-hh-project": meta(document, "hh-project-session"),
  };
}

async function post(document: ConnectDocument, path: string, body: unknown): Promise<Response> {
  return fetch(path, { method: "POST", headers: headers(document), body: JSON.stringify(body) });
}

function live(document: ConnectDocument, text: string): void {
  const nodes = document.querySelectorAll("[data-grok-live]");
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    if (node !== undefined) node.textContent = text;
  }
}

function setText(document: ConnectDocument, selector: string, text: string): void {
  const node = document.querySelector(selector);
  if (node !== null) node.textContent = text;
}

function applySnap(document: ConnectDocument, snap: ConnectSnap): void {
  const label = document.querySelector("[data-grok-status-label]");
  if (label !== null && typeof snap.label === "string") label.textContent = snap.label;
  const status = document.querySelector("[data-grok-status]");
  if (status !== null) {
    status.setAttribute("data-grok-status", snap.canInterview === true ? "on" : "off");
    status.setAttribute("data-grok-checking", snap.checking === true ? "1" : "0");
    const existing = document.querySelector("[data-grok-reconnect]");
    if (snap.reconnect === true && existing === null && document.createElement !== undefined) {
      const button = document.createElement("button");
      button.className = "hh-grok-reconnect";
      button.setAttribute("type", "button");
      button.setAttribute("data-grok-reconnect", "");
      button.textContent = "Reconnect";
      status.appendChild?.(button);
      bindLoginButtons(document);
    }
    if (snap.reconnect !== true) existing?.remove?.();
  }
  if (typeof snap.checkDetail === "string") setText(document, "[data-grok-check]", snap.checkDetail);
  if (typeof snap.cliDetail === "string") setText(document, "[data-grok-step='tools'] p", snap.cliDetail);
  if (snap.cli === "found") setText(document, "[data-grok-settings-cli]", "Grok tools: installed.");
  else if (snap.cli === "missing") setText(document, "[data-grok-settings-cli]", "Grok tools: not installed.");
  else if (snap.checking === true) setText(document, "[data-grok-settings-cli]", "Grok tools: checking.");
  if (snap.signIn === "done") setText(document, "[data-grok-settings-signin]", "Signed in: yes.");
  else if (snap.signIn === "waiting") setText(document, "[data-grok-settings-signin]", "Signed in: waiting for the Grok page.");
  else if (snap.checking === true) setText(document, "[data-grok-settings-signin]", "Signed in: checking.");
  else setText(document, "[data-grok-settings-signin]", "Signed in: no.");
  if (snap.checking === true) setText(document, "[data-grok-settings-test]", "Test answered: checking.");
  else if (snap.check === "passed") setText(document, "[data-grok-settings-test]", "Test answered: yes.");
  else if (snap.check === "unconfirmed") setText(document, "[data-grok-settings-test]", "Test answered: could not confirm.");
  else setText(document, "[data-grok-settings-test]", "Test answered: no.");
}

async function refresh(): Promise<void> {
  const response = await fetch("/api/grok/status");
  if (!response.ok) return;
  const snap = (await response.json()) as { canInterview?: boolean };
  if (snap.canInterview === true) location.reload();
}

function wire(document: ConnectDocument): void {
  bindLoginButtons(document);
  bindCheckButtons(document);
  const installButtons = document.querySelectorAll("[data-grok-install]");
  for (let index = 0; index < installButtons.length; index += 1) {
    const button = installButtons[index];
    if (button === undefined) continue;
    button.addEventListener?.("click", (event) => {
      event.preventDefault();
      void openInstall(document);
    });
  }
  const confirm = document.querySelector("[data-grok-install-confirm]");
  confirm?.addEventListener?.("click", (event) => {
    event.preventDefault();
    void runInstall(document);
  });
  if (document.querySelector("[data-grok-status]") !== null) {
    void bootCheck(document);
    setInterval(() => {
      void pollDesk(document);
    }, 8000);
  }
}

async function bootCheck(document: ConnectDocument): Promise<void> {
  const status = document.querySelector("[data-grok-status]");
  if (status?.getAttribute("data-grok-checking") !== "1") return;
  live(document, "Checking the Grok connection.");
  await waitUntilSettled(document, false, true);
}

async function waitUntilSettled(document: ConnectDocument, force: boolean, reloadWhenSettled: boolean): Promise<void> {
  const path = force ? "/api/grok/recheck-status" : "/api/grok/status";
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await fetch(path);
    if (response.ok) {
      const snap = (await response.json()) as ConnectSnap;
      applySnap(document, snap);
      if (snap.checking !== true) {
        if (snap.canInterview === true) {
          live(document, "Grok connected. The tools are installed, you are signed in, and the test answered.");
          if (document.querySelector("[data-grok-connect]") !== null) location.reload();
          return;
        }
        const detail = typeof snap.checkDetail === "string" ? snap.checkDetail : "The guide could not confirm the Grok connection.";
        live(document, `${detail} Check the Grok connection again.`);
        if (reloadWhenSettled && document.querySelector("[data-grok-connect]") !== null) location.reload();
        return;
      }
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 500);
    });
  }
  live(document, "The guide could not confirm the Grok connection. Check the Grok connection again.");
}

async function openInstall(document: ConnectDocument): Promise<void> {
  const response = await post(document, "/api/tools/plan", { tool: "grok", modelId: null });
  const body = (await response.json()) as { plan?: { manualCommand?: string; runSteps?: Array<{ argv?: string[] }> }; token?: string; error?: string };
  const panel = document.querySelector("[data-grok-install-panel]");
  const command = document.querySelector("[data-grok-install-command]");
  if (panel !== null) panel.hidden = false;
  const argv = body.plan?.runSteps?.[0]?.argv?.join(" ") ?? body.plan?.manualCommand ?? "";
  if (command !== null) command.textContent = argv === "" ? (body.error ?? "The install plan could not be read.") : `This command runs only after you confirm: ${argv}`;
  if (confirmToken(document, body.token ?? "")) {
    live(document, "Confirm the install to continue. Nothing is installed until you say yes.");
  }
}

function confirmToken(document: ConnectDocument, token: string): boolean {
  const panel = document.querySelector("[data-grok-install-panel]");
  if (panel === null) return false;
  panel.setAttribute("data-install-token", token);
  return token !== "";
}

async function runInstall(document: ConnectDocument): Promise<void> {
  const panel = document.querySelector("[data-grok-install-panel]");
  const token = panel?.getAttribute("data-install-token") ?? "";
  if (token === "") {
    live(document, "Ask for the install plan again, then confirm.");
    return;
  }
  live(document, "Installing the Grok tools.");
  const response = await post(document, "/api/tools/run", { token });
  if (response.body !== null) {
    const reader = response.body.getReader();
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
    }
  }
  await post(document, "/api/grok/recheck", {});
  location.reload();
}

async function waitForConnection(document: ConnectDocument): Promise<void> {
  for (let attempt = 0; attempt < 45; attempt += 1) {
    const response = await fetch("/api/grok/recheck-status");
    if (response.ok) {
      const snap = (await response.json()) as ConnectSnap;
      applySnap(document, snap);
      if (snap.canInterview === true) {
        if (document.querySelector("[data-grok-connect]") !== null) location.reload();
        else await refresh();
        return;
      }
      if (snap.checking !== true && snap.check === "unconfirmed") {
        live(document, `${snap.checkDetail ?? "The guide could not confirm the Grok connection."} Check the Grok connection again.`);
        return;
      }
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 2000);
    });
  }
  live(document, "The guide could not confirm the Grok connection. Check the Grok connection again.");
}

function bindLoginButtons(document: ConnectDocument): void {
  const loginButtons = document.querySelectorAll("[data-grok-login], [data-grok-reconnect]");
  for (let index = 0; index < loginButtons.length; index += 1) {
    const button = loginButtons[index];
    if (button === undefined || button.getAttribute("data-grok-bound") === "1") continue;
    button.setAttribute("data-grok-bound", "1");
    button.addEventListener?.("click", (event) => {
      event.preventDefault();
      live(document, "A Grok page opens in your browser. Sign in there, the usual way.");
      void post(document, "/api/grok/login", {}).then(() => waitForConnection(document));
    });
  }
}

function bindCheckButtons(document: ConnectDocument): void {
  const buttons = document.querySelectorAll("[data-grok-check-run]");
  for (let index = 0; index < buttons.length; index += 1) {
    const button = buttons[index];
    if (button === undefined || button.getAttribute("data-grok-bound") === "1") continue;
    button.setAttribute("data-grok-bound", "1");
    button.addEventListener?.("click", (event) => {
      event.preventDefault();
      showChecking(document);
      void runCheck(document);
    });
  }
}

function showChecking(document: ConnectDocument): void {
  live(document, "Checking the Grok connection.");
  setText(document, "[data-grok-status-label]", "Checking the Grok connection");
  setText(document, "[data-grok-check]", "Checking the Grok connection.");
  const status = document.querySelector("[data-grok-status]");
  status?.setAttribute("data-grok-checking", "1");
}

async function runCheck(document: ConnectDocument): Promise<void> {
  const response = await post(document, "/api/grok/recheck", {});
  if (response.ok) {
    const snap = (await response.json()) as ConnectSnap;
    applySnap(document, snap);
    if (snap.checking === true) {
      await waitUntilSettled(document, true, false);
      return;
    }
    if (snap.canInterview === true) {
      live(document, "Grok connected. The tools are installed, you are signed in, and the test answered.");
      if (document.querySelector("[data-grok-connect]") !== null) location.reload();
      return;
    }
    const detail = typeof snap.checkDetail === "string" ? snap.checkDetail : "The guide could not confirm the Grok connection.";
    live(document, `${detail} Check the Grok connection again.`);
    return;
  }
  live(document, "The guide could not confirm the Grok connection. Check the Grok connection again.");
}

async function pollDesk(document: ConnectDocument): Promise<void> {
  const response = await fetch("/api/grok/status");
  if (!response.ok) return;
  const snap = (await response.json()) as ConnectSnap;
  applySnap(document, snap);
  if (
    snap.canInterview !== true &&
    snap.guidedSample !== true &&
    snap.checking !== true &&
    document.querySelector("[data-region='question']") !== null
  ) {
    location.assign("/");
  }
}

if (typeof document !== "undefined") {
  wire(document as unknown as ConnectDocument);
}
