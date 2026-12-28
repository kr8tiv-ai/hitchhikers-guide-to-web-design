/**
 * Spec 025. Upload forms keep csrf ahead of other query fields.
 * The project session has to land on those URLs and in multipart bodies.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readProjectSession, stampProjectSession } from "../src/server/project-session.ts";
import type { IncomingMessage } from "node:http";

const SESSION = "ab".repeat(16);

test("stampProjectSession binds upload URLs that carry csrf before other fields", () => {
  const html = stampProjectSession(
    `<!DOCTYPE html><html><head><meta charset="utf-8" /></head><body>
      <form method="post" action="/api/blueprint-upload?csrf=token&amp;kind=reference" enctype="multipart/form-data">
        <button type="submit">Save reference</button>
      </form>
    </body></html>`,
    SESSION,
  );
  assert.match(html, /blueprint-upload\?csrf=token&amp;kind=reference&amp;projectSession=abababababababababababababababab/);
  assert.match(html, /name="projectSession" value="abababababababababababababababab"/);
  assert.match(html, /name="hh-project-session" content="abababababababababababababababab"/);
});

test("readProjectSession accepts the hidden field from a multipart upload", () => {
  const raw = [
    "--bound",
    'Content-Disposition: form-data; name="projectSession"',
    "",
    SESSION,
    "--bound",
    'Content-Disposition: form-data; name="role"',
    "",
    "verbatim",
    "--bound--",
    "",
  ].join("\r\n");
  const req = { headers: {}, url: "/api/blueprint-upload?csrf=token&kind=reference" } as IncomingMessage;
  assert.equal(readProjectSession(req, raw, "multipart/form-data; boundary=bound"), SESSION);
});
