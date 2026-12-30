/**
 * Spec 040: editing an earlier answer updates the Site Brief even when
 * DECISIONS.md still holds the previous live decision.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { deterministicBrief, loadFacts, rememberOwnerEdit, renderSiteBrief, syncAnswer } from "@hitchhiker/engine";
import { startServer, type ServerHandle } from "../src/server/server.ts";
import { settleResponse } from "./settle-guide-job.ts";
import { removeTempDir } from "./remove-temp.ts";

const OLD = "A bakery business for neighbors who want bread.";
const NEXT = "A farmland listing marketplace for farmers and expats.";

function tokenFrom(html: string): string {
  const matched = /<meta name="hh-csrf" content="([0-9a-f]{64})"/.exec(html);
  assert.ok(matched?.[1]);
  return matched[1];
}

test("editing an earlier answer rewrites the brief from the new text", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "hh-spec-040-edit-"));
  let handle: ServerHandle | undefined;
  try {
    const folder = path.join(dir, ".hitchhiker");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, "interview.json"),
      `${JSON.stringify(
        {
          version: 1,
          answers: [
            { id: "Q-01", status: "ANSWERED", value: "Jane Smith" },
            { id: "Q-02", status: "ANSWERED", value: OLD },
          ],
          cursor: 2,
          pushedIds: [],
        },
        null,
        2,
      )}\n`,
    );
    await syncAnswer(dir, { questionId: "Q-01", text: "Jane Smith", source: "answer", summarize: false });
    await syncAnswer(dir, { questionId: "Q-02", text: OLD, source: "answer", summarize: false });
    writeFileSync(path.join(folder, "SITE-BRIEF.md"), renderSiteBrief(deterministicBrief(loadFacts(dir), "en")));

    handle = await startServer({ projectDir: dir, open: false });
    const page = await fetch(handle.url);
    const token = tokenFrom(await page.text());
    const posted = await settleResponse(
      await fetch(new URL("/api/answer", handle.url), {
        method: "POST",
        headers: { "content-type": "application/json", "x-hh-csrf": token },
        body: JSON.stringify({ questionId: "Q-02", text: NEXT }),
      }),
    );
    assert.equal(posted.status, 200);
    const brief = readFileSync(path.join(folder, "SITE-BRIEF.md"), "utf8");
    assert.match(brief, /farmland listing marketplace/);
    assert.equal(brief.includes(OLD), false);

    rememberOwnerEdit(dir, "goal", "Directly edited project goal.");
    const url = new URL("/api/answer", handle.url);
    const save = async (confirmation = {}) => settleResponse(await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-hh-csrf": token },
      body: JSON.stringify({ questionId: "Q-02", text: OLD, ...confirmation }),
    }));
    const refused = await save();
    assert.equal(refused.status, 409);
    assert.equal(readFileSync(path.join(folder, "SITE-BRIEF.md"), "utf8"), brief);
    const { ownerReplaceRevision } = JSON.parse(refused.text) as { ownerReplaceRevision: string };
    assert.ok(ownerReplaceRevision);
    assert.equal((await save({ confirmOwnerReplace: true, baseRevision: ownerReplaceRevision })).status, 200);
    assert.match(readFileSync(path.join(folder, "SITE-BRIEF.md"), "utf8"), /bakery business/);
  } finally {
    if (handle !== undefined) await handle.close();
    removeTempDir(dir);
  }
});
