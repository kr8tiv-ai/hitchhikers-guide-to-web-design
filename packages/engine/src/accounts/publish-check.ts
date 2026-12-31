/**
 * Publish check for a site that needs accounts or listings.
 * An unconnected backend is reported as not live.
 * The probe uses a disposable listing id and always tries to clean up.
 */

import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { accountsScopeFromAnswers } from "../guide/accounts-scope.ts";
import { loadFacts } from "../guide/suggest.ts";
import { FakeAccountsBackend, NOT_LIVE_LINE } from "./backend.ts";
import { backendConnected, readBackendConnection } from "./connect.ts";

const CHECK_SETUP =
  "Confirm the email of a dedicated test user. Set HH_PUBLISH_CHECK_URL, HH_PUBLISH_CHECK_EMAIL and HH_PUBLISH_CHECK_PASSWORD for that backend, then retry publishing.";

export interface PublishCheck {
  needed: boolean;
  live: boolean;
  ok: boolean;
  message: string;
}

export function accountsNeeded(
  answers: ReadonlyArray<{ id: string; value?: string; text?: string }>,
  brief = "",
): boolean {
  if (accountsScopeFromAnswers(answers).needed) return true;
  return accountsScopeFromAnswers([{ id: "Q-10", value: brief }]).needed;
}

export async function checkAccountsPublish(
  projectDir: string,
  answers: ReadonlyArray<{ id: string; value?: string; text?: string }>,
  brief = "",
  backend?: FakeAccountsBackend,
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
): Promise<PublishCheck> {
  const needed = accountsNeeded(answers, brief);
  if (!needed) {
    return { needed: false, live: false, ok: true, message: "" };
  }
  if (!backendConnected(projectDir)) {
    return { needed: true, live: false, ok: false, message: NOT_LIVE_LINE };
  }
  const connection = readBackendConnection(projectDir);
  if (connection === null) {
    return { needed: true, live: false, ok: false, message: NOT_LIVE_LINE };
  }
  if (backend !== undefined) return runFakeCheck(backend);
  const target = env.HH_PUBLISH_CHECK_URL?.trim().replace(/\/$/, "");
  const email = env.HH_PUBLISH_CHECK_EMAIL?.trim();
  const password = env.HH_PUBLISH_CHECK_PASSWORD;
  if (!target && !email && !password) return runLiveCheck(connection.url, connection.anonKey, fetchImpl);
  // Never send a configured user's credentials to a different project's backend.
  if (!target || !email || !password || target !== connection.url) {
    return { needed: true, live: true, ok: false, message: "The publish check account does not match this connection. " + CHECK_SETUP };
  }
  return runLiveCheck(connection.url, connection.anonKey, fetchImpl, { email, password });
}

export async function assertAccountsReady(projectDir: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  let answers: Array<{ id: string; value?: string; text?: string }> = [];
  try {
    answers = loadFacts(projectDir).answers.map((answer) => ({ id: answer.id, value: answer.value }));
  } catch {
    answers = [];
  }
  let brief = "";
  const briefPath = path.join(projectDir, ".hitchhiker", "SITE-BRIEF.md");
  if (existsSync(briefPath)) brief = readFileSync(briefPath, "utf8");
  const check = await checkAccountsPublish(projectDir, answers, brief, undefined, fetchImpl);
  if (check.needed && !check.ok) throw new Error(check.message);
}

async function runFakeCheck(fake: FakeAccountsBackend): Promise<PublishCheck> {
  let listingId = "";
  try {
    const email = `publish-check-${Date.now()}@example.test`;
    fake.signUp(email, "check-pass-not-stored");
    fake.signOut();
    fake.signIn(email, "check-pass-not-stored");
    const listing = fake.createListing({
      title: `Publish check ${Date.now()}`,
      place: "Test",
      published: false,
    });
    listingId = listing.id;
    fake.publishListing(listing.id);
    const found = fake.listingById(listing.id);
    fake.removeListing(listing.id);
    listingId = "";
    fake.signOut();
    if (found === null || found.id !== listing.id) {
      return { needed: true, live: true, ok: false, message: "The test listing did not appear for visitors." };
    }
    return { needed: true, live: true, ok: true, message: "Sign-in and a test listing worked." };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "The backend check failed.";
    if (listingId !== "") {
      try {
        fake.removeListing(listingId);
      } catch (cleanup) {
        const cleanupReason = cleanup instanceof Error ? cleanup.message : "Cleanup failed.";
        return { needed: true, live: true, ok: false, message: `${reason} The test listing could not be removed. ${cleanupReason}` };
      }
    }
    return { needed: true, live: true, ok: false, message: reason };
  }
}

async function runLiveCheck(
  url: string,
  anonKey: string,
  fetchImpl: typeof fetch,
  verified?: { email: string; password: string },
): Promise<PublishCheck> {
  const stamp = randomUUID();
  const credentials = verified ?? { email: `publish-check-${stamp}@example.test`, password: randomUUID() };
  const headers: Record<string, string> = {
    apikey: anonKey,
    "Content-Type": "application/json",
  };
  if (!anonKey.startsWith("sb_publishable_")) headers.Authorization = `Bearer ${anonKey}`;
  let access = "";
  let owner = "";
  let listingId = "";
  let userHeaders: Record<string, string> = headers;
  try {
    if (!verified) {
      const signed = await fetchImpl(`${url}/auth/v1/signup`, {
        method: "POST",
        headers,
        redirect: "error",
        body: JSON.stringify(credentials),
      });
      if (!signed.ok) {
        return { needed: true, live: true, ok: false, message: "Sign-up did not work on the connected service. " + CHECK_SETUP };
      }
      const signedBody = (await signed.json().catch(() => ({}))) as {
        access_token?: string; confirmation_sent_at?: string; user?: { confirmation_sent_at?: string };
      };
      if (!signedBody.access_token && (signedBody.confirmation_sent_at || signedBody.user?.confirmation_sent_at)) {
        return { needed: true, live: true, ok: false, message: CHECK_SETUP };
      }
    }
    const tokenReply = await fetchImpl(`${url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers,
      redirect: "error",
      body: JSON.stringify(credentials),
    });
    if (!tokenReply.ok) {
      const tokenError = (await tokenReply.json().catch(() => ({}))) as { error_description?: string; msg?: string; message?: string };
      const text = `${tokenError.error_description ?? ""} ${tokenError.msg ?? ""} ${tokenError.message ?? ""}`;
      if (/confirm/i.test(text)) {
        return {
          needed: true,
          live: true,
          ok: false,
          message: CHECK_SETUP,
        };
      }
      return { needed: true, live: true, ok: false, message: "Sign-in did not work on the connected service." };
    }
    const tokenBody = (await tokenReply.json()) as { access_token?: string; user?: { id?: string } };
    access = tokenBody.access_token ?? "";
    owner = tokenBody.user?.id ?? "";
    if (access === "" || owner === "") {
      return { needed: true, live: true, ok: false, message: "Sign-in did not return a session." };
    }
    userHeaders = {
      apikey: anonKey,
      Authorization: `Bearer ${access}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    };
    const created = await fetchImpl(`${url}/rest/v1/listings`, {
      method: "POST",
      headers: userHeaders,
      body: JSON.stringify({
        owner,
        title: `Publish check ${stamp}`,
        place: "Test",
        body: "",
        published: false,
        submission_id: `publish-check-${stamp}`,
      }),
    });
    if (!created.ok) {
      return finishCheck(url, "", userHeaders, fetchImpl, {
        needed: true, live: true, ok: false, message: "The test listing could not be saved.",
      });
    }
    const rows = (await created.json()) as Array<{ id?: string }>;
    listingId = rows[0]?.id ?? "";
    if (listingId === "") {
      return finishCheck(url, "", userHeaders, fetchImpl, {
        needed: true, live: true, ok: false, message: "The test listing did not return an id.",
      });
    }
    const published = await fetchImpl(`${url}/rest/v1/listings?id=eq.${encodeURIComponent(listingId)}`, {
      method: "PATCH",
      headers: userHeaders,
      body: JSON.stringify({ published: true }),
    });
    if (!published.ok) {
      return await finishCheck(url, listingId, userHeaders, fetchImpl, {
        needed: true,
        live: true,
        ok: false,
        message: "The test listing could not be published.",
      });
    }
    const browse = await fetchImpl(
      `${url}/rest/v1/listings?id=eq.${encodeURIComponent(listingId)}&published=eq.true&select=id,title`,
      { headers },
    );
    if (!browse.ok) {
      return await finishCheck(url, listingId, userHeaders, fetchImpl, {
        needed: true,
        live: true,
        ok: false,
        message: "Visitors could not browse listings.",
      });
    }
    const listed = (await browse.json()) as Array<{ id?: string }>;
    if (!listed.some((row) => row.id === listingId)) {
      return await finishCheck(url, listingId, userHeaders, fetchImpl, {
        needed: true,
        live: true,
        ok: false,
        message: "The test listing did not appear for visitors.",
      });
    }
    return await finishCheck(url, listingId, userHeaders, fetchImpl, {
      needed: true,
      live: true,
      ok: true,
      message: "Sign-in and a test listing worked.",
    });
  } catch (error) {
    const reason = !verified && error instanceof Error ? error.message : "The backend check failed.";
    if (access === "") return { needed: true, live: true, ok: false, message: reason };
    return await finishCheck(url, listingId, userHeaders, fetchImpl, {
      needed: true,
      live: true,
      ok: false,
      message: reason,
    });
  }
}

async function finishCheck(
  url: string,
  listingId: string,
  userHeaders: Record<string, string>,
  fetchImpl: typeof fetch,
  result: PublishCheck,
): Promise<PublishCheck> {
  let cleanup = "";
  if (listingId !== "") {
    try {
      const removed = await fetchImpl(`${url}/rest/v1/listings?id=eq.${encodeURIComponent(listingId)}`, {
        method: "DELETE",
        headers: userHeaders,
      });
      if (!removed.ok) cleanup = "The test listing could not be removed.";
    } catch {
      cleanup = "The test listing could not be removed.";
    }
  }
  try {
    await fetchImpl(`${url}/auth/v1/logout?scope=local`, { method: "POST", headers: userHeaders });
  } catch {
    // Sign-out after the probe is best effort. Cleanup of the listing is the required step.
  }
  if (cleanup !== "") {
    return { needed: true, live: true, ok: false, message: result.ok ? cleanup : `${result.message} ${cleanup}` };
  }
  return result;
}
