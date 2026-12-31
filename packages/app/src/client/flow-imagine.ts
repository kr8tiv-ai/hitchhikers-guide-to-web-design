/**
 * Reload once when background Imagine pictures or the real build finish.
 */

const root = document.querySelector("[data-imagine='pending'], [data-build='running']");
if (root instanceof HTMLElement) {
  let submitting = false;
  document.addEventListener("submit", (event) => {
    if (event.defaultPrevented) return;
    if (submitting) {
      event.preventDefault();
      return;
    }
    submitting = true;
  });
  const pollAgain = (delay: number): void => {
    if (!submitting) window.setTimeout(() => void tick(), delay);
  };
  const tick = async (): Promise<void> => {
    if (submitting) return;
    let body: { pending?: boolean; building?: boolean; buildLine?: string; build?: string; buildError?: string; siteReady?: boolean };
    try {
      const response = await fetch("/api/flow-imagine", { signal: AbortSignal.timeout(15_000) });
      if (!response.ok) return pollAgain(2500);
      body = await response.json();
    } catch {
      // The job belongs to the server. Reconnect without starting a new job.
      return pollAgain(2500);
    }
    if (submitting) return;
    const building = root.getAttribute("data-build") === "running";
    if (building && body.building) {
      const line = body.buildLine?.trim();
      if (line) {
        // Session hydration can replace the original section between polls.
        const progress = document.querySelector('[data-build="running"] [data-build-progress]');
        const footer = document.querySelector('[data-region="status"] > span:last-child > span');
        if (progress !== null) progress.textContent = line;
        if (footer !== null) footer.textContent = line;
      }
    } else if (building ? body.siteReady || body.buildError || ["failed", "interrupted", "passed"].includes(body.build ?? "") : !body.pending) {
      window.location.reload();
      return;
    }
    pollAgain(1000);
  };
  void tick();
}
