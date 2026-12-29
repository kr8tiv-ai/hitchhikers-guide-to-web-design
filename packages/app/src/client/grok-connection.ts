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
  const node = document.querySelector("[data-grok-live]");
  if (node !== null) node.textContent = text;
}

async function refresh(): Promise<void> {
  const response = await fetch("/api/grok/status");
  if (!response.ok) return;
  const snap = (await response.json()) as { canInterview?: boolean };
  if (snap.canInterview === true) location.reload();
}

function wire(document: ConnectDocument): void {
  bindLoginButtons(document);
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
    setInterval(() => {
      void pollDesk(document);
    }, 8000);
  }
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
      const snap = (await response.json()) as { canInterview?: boolean };
      if (snap.canInterview === true) {
        if (document.querySelector("[data-grok-connect]") !== null) location.reload();
        else await refresh();
        return;
      }
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 2000);
    });
  }
  live(document, "The guide could not confirm the Grok connection.");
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

async function pollDesk(document: ConnectDocument): Promise<void> {
  const response = await fetch("/api/grok/status");
  if (!response.ok) return;
  const snap = (await response.json()) as {
    canInterview?: boolean;
    label?: string;
    reconnect?: boolean;
    guidedSample?: boolean;
  };
  const label = document.querySelector("[data-grok-status-label]");
  if (label !== null && typeof snap.label === "string") label.textContent = snap.label;
  const status = document.querySelector("[data-grok-status]");
  if (status !== null) {
    status.setAttribute("data-grok-status", snap.canInterview === true ? "on" : "off");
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
  if (
    snap.canInterview !== true &&
    snap.guidedSample !== true &&
    document.querySelector("[data-region='question']") !== null
  ) {
    location.assign("/");
  }
}

if (typeof document !== "undefined") {
  wire(document as unknown as ConnectDocument);
}
