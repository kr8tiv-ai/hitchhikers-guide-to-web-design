/**
 * Reload once when background Imagine pictures or the real build finish.
 */

const root = document.querySelector("[data-imagine='pending'], [data-build='running']");
if (root instanceof HTMLElement) {
  const tick = async (): Promise<void> => {
    const response = await fetch("/api/flow-imagine");
    if (!response.ok) return;
    const body = (await response.json()) as { pending?: boolean; build?: string; buildError?: string; siteReady?: boolean };
    const building = root.getAttribute("data-build") === "running";
    if (body.siteReady === true || (body.buildError ?? "") !== "" || body.build === "failed" || body.build === "passed") {
      window.location.reload();
      return;
    }
    if (!building && body.pending !== true) {
      window.location.reload();
      return;
    }
    window.setTimeout(() => {
      void tick();
    }, 1000);
  };
  void tick();
}
