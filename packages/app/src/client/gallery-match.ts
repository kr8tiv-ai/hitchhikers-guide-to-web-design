/**
 * The gallery opens on the best four already chosen.
 * When a Grok match finishes, reload once if the person has not reacted yet.
 */

const root = document.querySelector("#hh-gallery");
if (root instanceof HTMLElement && root.dataset.phase === "picking" && root.dataset.match === "pending") {
  const shown = [...root.querySelectorAll(".hh-site")]
    .map((card) => card.getAttribute("data-url") ?? "")
    .join("|");
  const tick = async (): Promise<void> => {
    const response = await fetch("/api/gallery-match");
    if (!response.ok) return;
    const body = (await response.json()) as { pending?: boolean; source?: string; urls?: string[] };
    if (body.pending === true) {
      window.setTimeout(() => {
        void tick();
      }, 1000);
      return;
    }
    const next = Array.isArray(body.urls) ? body.urls.join("|") : "";
    if (body.source === "grok" && next !== "" && next !== shown) window.location.reload();
  };
  void tick();
}
