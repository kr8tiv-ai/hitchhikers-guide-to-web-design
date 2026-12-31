/**
 * Publish-step backend connection. Separate from the Grok connection.
 * Asks for the project URL and the public anon key only.
 */

export const BACKEND_CONNECT_TITLE = "Connect the database and sign-in service";
export const BACKEND_CONNECT_HELP =
  "This is separate from the Grok connection. Paste the project URL and the public anon key. Do not paste a service-role secret.";
export const BACKEND_NOT_LIVE = "Sign-in is not live yet. Connect the database and sign-in service before publish.";

export function renderBackendConnectForm(connected: boolean, token = "", error = ""): string {
  const csrf = token === "" ? "" : `<input type="hidden" name="csrf" value="${token.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}" />`;
  const inline =
    error.trim() === ""
      ? ""
      : `<p class="hh-error" role="alert" data-backend-error>${error.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</p>`;
  return [
    `<section data-backend-connect>`,
    `<h2>${BACKEND_CONNECT_TITLE}</h2>`,
    `<p>${BACKEND_CONNECT_HELP}</p>`,
    connected
      ? "<p>Settings saved. Sign-in, database access and uploads have not been verified. Enter both values to replace them.</p>"
      : `<p>${BACKEND_NOT_LIVE}</p>`,
    inline,
    `<form data-backend-form method="post" action="/approve">`,
    csrf,
    `<input type="hidden" name="action" value="connect-backend" />`,
    `<label>Project URL <input name="url" type="url" autocomplete="off" /></label>`,
    `<label>Public anon key <input name="anonKey" type="text" autocomplete="off" /></label>`,
    `<button type="submit">${connected ? "Replace settings" : "Save settings"}</button>`,
    `</form>`,
    `</section>`,
  ].join("");
}
