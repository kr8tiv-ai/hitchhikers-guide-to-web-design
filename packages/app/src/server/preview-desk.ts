/**
 * Desk live-preview panel for Spec 035 click-to-edit.
 * The inspector script is injected only when the desk serves /site-preview/.
 */
import { readReviewProtocol, readSiteBuildView, siteOutputReady } from "@hitchhiker/engine";
import { escapeHtml } from "../card.ts";
import { isGuidedSampleProject } from "../guided-sample.ts";

export const PREVIEW_INSPECTOR_MARK = "data-hh-preview-inspector";
export const PREVIEW_INSPECTOR_SRC = "/client/preview-inspector.js";

export function renderLivePreviewPanel(projectDir: string): string {
  if (!siteOutputReady(projectDir)) return "";
  const preview = isGuidedSampleProject(projectDir) ? "/guided-sample/preview/" : "/site-preview/";
  const view = readSiteBuildView(projectDir);
  const older = view.olderRevision
    ? `<p data-older-revision>${escapeHtml(view.previewLabel === "" ? "Showing an older revision until the new build finishes." : view.previewLabel)}</p>`
    : view.previewLabel === ""
      ? ""
      : `<p data-preview-revision>${escapeHtml(view.previewLabel)}</p>`;
  return `<section class="hh-live-preview" data-live-preview-panel>
      ${older}
      <div class="hh-live-preview__toolbar" data-preview-toolbar>
        <button type="button" class="hh-btn hh-btn--secondary" data-preview-select aria-pressed="false">Select element</button>
        <a class="hh-btn hh-btn--primary" href="${preview}" target="_blank" rel="noopener">Open live preview</a>
      </div>
      <div class="hh-live-preview__stage">
        <iframe class="hh-live-preview__frame" data-live-preview title="Live website preview" src="${preview}"></iframe>
        <aside class="hh-live-preview__panel" data-preview-edit-panel hidden>
          <p data-preview-edit-state>Select an element in the preview.</p>
          <p><strong data-preview-target-label></strong></p>
          <p data-preview-target-selector></p>
          <p data-preview-target-snippet></p>
          <div class="hh-live-preview__compare" data-preview-compare hidden>
            <p>Before: <span data-preview-before></span></p>
            <p>After: <span data-preview-after></span></p>
            ${previewReviewRecordings(projectDir)}
          </div>
          <label>What should change here?
            <textarea data-preview-instruction rows="3" maxlength="2000"></textarea>
          </label>
          <p class="hh-live-preview__actions">
            <button type="button" class="hh-btn hh-btn--primary" data-preview-apply>Apply change</button>
            <button type="button" class="hh-btn hh-btn--secondary" data-preview-cancel>Cancel</button>
            <button type="button" class="hh-btn hh-btn--primary" data-preview-accept hidden>Accept</button>
            <button type="button" class="hh-btn hh-btn--secondary" data-preview-revert hidden>Revert</button>
            <button type="button" class="hh-btn hh-btn--secondary" data-preview-retry hidden>Retry</button>
          </p>
          <p data-preview-edit-error hidden></p>
        </aside>
      </div>
      <script type="module" src="/client/preview-edit.js"></script>
    </section>`;
}

function previewReviewRecordings(projectDir: string): string {
  const protocol = readReviewProtocol(projectDir);
  if (protocol === null) return "";
  const forward = protocol.recordings.forward;
  const reverse = protocol.recordings.reverse;
  if (forward === "" && reverse === "") return "";
  const src = (rel: string): string => escapeHtml(`/desk/sketch?file=${encodeURIComponent(rel)}`);
  return `<div class="hh-review-recordings" data-preview-review-recordings>
            ${
              forward === ""
                ? ""
                : `<figure><video data-preview-review-forward controls src="${src(forward)}"></video><figcaption>Forward ${escapeHtml(forward)}</figcaption></figure>`
            }
            ${
              reverse === ""
                ? ""
                : `<figure><video data-preview-review-reverse controls src="${src(reverse)}"></video><figcaption>Reverse ${escapeHtml(reverse)}</figcaption></figure>`
            }
          </div>`;
}

export function injectPreviewInspector(html: string): string {
  if (html.includes(PREVIEW_INSPECTOR_MARK) || html.includes("preview-inspector")) return html;
  const tag = `<script src="${PREVIEW_INSPECTOR_SRC}" defer ${PREVIEW_INSPECTOR_MARK}="1"></script>`;
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${tag}</body>`);
  return `${html}${tag}`;
}

export function withLivePreviewPanel(html: string, projectDir: string): string {
  if (projectDir.trim() === "" || !siteOutputReady(projectDir)) return html;
  if (html.includes("data-live-preview-panel")) return html;
  const panel = renderLivePreviewPanel(projectDir);
  if (panel === "") return html;
  if (html.includes("</main>")) return html.replace("</main>", `${panel}\n        </main>`);
  return `${html}${panel}`;
}
