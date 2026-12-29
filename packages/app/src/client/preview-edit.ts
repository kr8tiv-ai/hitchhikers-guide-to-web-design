/**
 * Desk chrome for Spec 035 click-to-edit. Talks to the preview iframe inspector.
 */

interface InspectTarget {
  route: string;
  selector: string;
  tagName: string;
  textSnippet: string;
  outerHtmlSnippet: string;
  sectionId: string;
  boundingBox: { x: number; y: number; width: number; height: number };
}

for (const panelRoot of document.querySelectorAll("[data-live-preview-panel]")) {
  if (panelRoot instanceof HTMLElement) bindPreviewEdit(panelRoot);
}

function bindPreviewEdit(root: HTMLElement): void {
  const select = root.querySelector("[data-preview-select]");
  const frame = root.querySelector("[data-live-preview]");
  const panel = root.querySelector("[data-preview-edit-panel]");
  const state = root.querySelector("[data-preview-edit-state]");
  const label = root.querySelector("[data-preview-target-label]");
  const selector = root.querySelector("[data-preview-target-selector]");
  const snippet = root.querySelector("[data-preview-target-snippet]");
  const instruction = root.querySelector("[data-preview-instruction]");
  const apply = root.querySelector("[data-preview-apply]");
  const cancel = root.querySelector("[data-preview-cancel]");
  const accept = root.querySelector("[data-preview-accept]");
  const revert = root.querySelector("[data-preview-revert]");
  const retry = root.querySelector("[data-preview-retry]");
  const compare = root.querySelector("[data-preview-compare]");
  const before = root.querySelector("[data-preview-before]");
  const after = root.querySelector("[data-preview-after]");
  const error = root.querySelector("[data-preview-edit-error]");
  if (
    !(select instanceof HTMLButtonElement) ||
    !(frame instanceof HTMLIFrameElement) ||
    !(panel instanceof HTMLElement) ||
    !(instruction instanceof HTMLTextAreaElement)
  ) {
    return;
  }

  let inspecting = false;
  let target: InspectTarget | null = null;
  let editId = "";
  let beforeText = "";

  const setState = (text: string): void => {
    if (state !== null) state.textContent = text;
  };
  const setError = (text: string): void => {
    if (!(error instanceof HTMLElement)) return;
    error.hidden = text === "";
    error.textContent = text;
  };
  const showReview = (ready: boolean): void => {
    if (apply instanceof HTMLButtonElement) apply.hidden = ready;
    if (cancel instanceof HTMLButtonElement) cancel.hidden = ready;
    if (accept instanceof HTMLButtonElement) accept.hidden = !ready;
    if (revert instanceof HTMLButtonElement) revert.hidden = !ready;
    if (retry instanceof HTMLButtonElement) retry.hidden = true;
    if (compare instanceof HTMLElement) compare.hidden = !ready;
  };

  const postInspect = (enabled: boolean): void => {
    frame.contentWindow?.postMessage({ type: "hh-preview-inspect", enabled }, window.location.origin);
  };

  const setInspecting = (enabled: boolean): void => {
    inspecting = enabled;
    select.setAttribute("aria-pressed", enabled ? "true" : "false");
    postInspect(enabled);
  };

  const showTarget = (next: InspectTarget): void => {
    target = next;
    beforeText = next.textSnippet;
    panel.hidden = false;
    if (label !== null) label.textContent = `${next.tagName}${next.sectionId === "" ? "" : ` in ${next.sectionId}`}`;
    if (selector !== null) selector.textContent = next.selector;
    if (snippet !== null) snippet.textContent = next.textSnippet;
    instruction.value = "";
    setError("");
    setState("What should change here?");
    showReview(false);
    instruction.focus();
  };

  const reviewOpen = (): boolean =>
    editId !== "" && accept instanceof HTMLButtonElement && accept.hidden === false;

  const closePanel = (): void => {
    if (reviewOpen()) {
      setInspecting(false);
      return;
    }
    panel.hidden = true;
    target = null;
    editId = "";
    setError("");
  };

  const restorePending = async (): Promise<void> => {
    try {
      const response = await fetch("/api/preview/element-edit", { headers: headers() });
      if (!response.ok) return;
      const json = (await response.json()) as Record<string, unknown>;
      if (typeof json.id !== "string" || json.id === "") return;
      editId = json.id;
      beforeText = typeof json.beforeSnippet === "string" ? json.beforeSnippet : typeof json.textSnippet === "string" ? json.textSnippet : "";
      target = {
        route: typeof json.route === "string" ? json.route : "/",
        selector: typeof json.selector === "string" ? json.selector : "",
        tagName: typeof json.tagName === "string" ? json.tagName : "",
        textSnippet: beforeText,
        outerHtmlSnippet: typeof json.outerHtmlSnippet === "string" ? json.outerHtmlSnippet : "",
        sectionId: typeof json.sectionId === "string" ? json.sectionId : "",
        boundingBox: { x: 0, y: 0, width: 0, height: 0 },
      };
      panel.hidden = false;
      if (label !== null) label.textContent = `${target.tagName}${target.sectionId === "" ? "" : ` in ${target.sectionId}`}`;
      if (selector !== null) selector.textContent = target.selector;
      if (snippet !== null) snippet.textContent = target.textSnippet;
      if (json.status === "failed") {
        setError(typeof json.reason === "string" ? json.reason : "The edit failed.");
        setState("Failed");
        showReview(false);
        if (retry instanceof HTMLButtonElement) retry.hidden = false;
        return;
      }
      if (before !== null) before.textContent = beforeText;
      if (after !== null) after.textContent = typeof json.afterSnippet === "string" && json.afterSnippet !== "" ? json.afterSnippet : "Updated preview";
      setState("Ready to review");
      showReview(true);
    } catch {
      // The desk stays usable if pending history cannot be read.
    }
  };

  select.addEventListener("click", () => {
    setInspecting(!inspecting);
  });

  cancel?.addEventListener("click", () => {
    closePanel();
  });

  const reloadPreview = (): void => {
    const src = frame.getAttribute("src") ?? "/site-preview/";
    frame.setAttribute("src", src);
  };

  const headers = (): Record<string, string> => ({
    "content-type": "application/json",
    "x-hh-csrf": document.querySelector('meta[name="hh-csrf"]')?.getAttribute("content") ?? "",
    "x-hh-project": document.querySelector('meta[name="hh-project-session"]')?.getAttribute("content") ?? "",
  });

  const post = async (url: string, body: unknown): Promise<Record<string, unknown>> => {
    const response = await fetch(url, { method: "POST", headers: headers(), body: JSON.stringify(body) });
    const json = (await response.json()) as Record<string, unknown>;
    if (!response.ok) {
      const message = typeof json.error === "string" ? json.error : "The desk refused this edit.";
      throw new Error(message);
    }
    return json;
  };

  const runApply = async (): Promise<void> => {
    if (target === null) return;
    const text = instruction.value.trim();
    if (text === "") {
      setError("Write what should change here.");
      return;
    }
    setError("");
    setState("Applying edit...");
    showReview(false);
    try {
      const result = await post("/api/preview/element-edit", { ...target, instruction: text });
      editId = typeof result.id === "string" ? result.id : "";
      if (result.status === "failed") {
        throw new Error(typeof result.reason === "string" ? result.reason : "The edit failed.");
      }
      reloadPreview();
      if (before !== null) before.textContent = beforeText;
      if (after !== null) after.textContent = typeof result.afterSnippet === "string" && result.afterSnippet !== "" ? result.afterSnippet : "Updated preview";
      setState("Ready to review");
      showReview(true);
    } catch (caught: unknown) {
      const message = caught instanceof Error ? caught.message : "The edit failed.";
      setError(message);
      setState("Failed");
      if (retry instanceof HTMLButtonElement) retry.hidden = false;
    }
  };

  apply?.addEventListener("click", () => {
    void runApply();
  });
  retry?.addEventListener("click", () => {
    void runApply();
  });

  accept?.addEventListener("click", () => {
    void (async () => {
      if (editId === "") return;
      try {
        await post("/api/preview/element-edit/accept", { id: editId });
        setState("Accepted");
        showReview(false);
        if (accept instanceof HTMLButtonElement) accept.hidden = true;
        if (revert instanceof HTMLButtonElement) revert.hidden = true;
      } catch (caught: unknown) {
        setError(caught instanceof Error ? caught.message : "Accept failed.");
        setState("Failed");
      }
    })();
  });

  revert?.addEventListener("click", () => {
    void (async () => {
      if (editId === "") return;
      try {
        await post("/api/preview/element-edit/revert", { id: editId });
        reloadPreview();
        setState("Reverted");
        showReview(false);
      } catch (caught: unknown) {
        setError(caught instanceof Error ? caught.message : "Revert failed.");
        setState("Failed");
      }
    })();
  });

  window.addEventListener("message", (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return;
    if (event.source !== frame.contentWindow) return;
    const data = event.data as { type?: unknown; target?: InspectTarget };
    if (data?.type === "hh-preview-ready" && inspecting) postInspect(true);
    if (data?.type === "hh-preview-select" && data.target !== undefined) showTarget(data.target);
    if (data?.type === "hh-preview-escape") {
      if (!panel.hidden) closePanel();
      else setInspecting(false);
    }
  });

  void restorePending();

  frame.addEventListener("load", () => {
    if (inspecting) postInspect(true);
    if (after !== null && !panel.hidden && editId !== "") {
      try {
        const doc = frame.contentDocument;
        const selected = target === null ? null : doc?.querySelector(target.selector);
        if (selected !== null && selected !== undefined) after.textContent = (selected.textContent ?? "").trim();
      } catch {
        // Cross-origin preview stays on the server snippet.
      }
    }
  });

  document.addEventListener("keydown", (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if (!panel.hidden) {
      closePanel();
      return;
    }
    if (inspecting) setInspecting(false);
  });
}
