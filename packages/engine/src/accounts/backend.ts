/**
 * Fake accounts backend for tests and for the unconnected preview.
 * Passwords stay in this process. They are never written to disk or chat.
 */

import { checkListingUpload } from "./limits.ts";
import { ownerMayEdit } from "./schema.ts";

export interface ListingMedia {
  name: string;
  type: string;
  size: number;
}

export interface ListingRecord {
  id: string;
  ownerId: string;
  title: string;
  body: string;
  place: string;
  published: boolean;
  submissionId: string;
  media: ListingMedia[];
}

export interface SessionUser {
  id: string;
  email: string;
}

interface StoredUser {
  id: string;
  email: string;
  password: string;
}

export class AccountsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountsError";
  }
}

export class FakeAccountsBackend {
  readonly #users = new Map<string, StoredUser>();
  readonly #listings = new Map<string, ListingRecord>();
  #session: SessionUser | null = null;
  #nextUser = 1;
  #nextListing = 1;
  readonly live: boolean;

  constructor(live = true) {
    this.live = live;
  }

  currentUser(): SessionUser | null {
    return this.#session;
  }

  signUp(email: string, password: string): SessionUser {
    this.#assertLive();
    const key = email.trim().toLowerCase();
    if (key === "" || password === "") throw new AccountsError("Enter an email and a password.");
    if (this.#users.has(key)) throw new AccountsError("That email already has an account.");
    const user = { id: `user-${this.#nextUser}`, email: key, password };
    this.#nextUser += 1;
    this.#users.set(key, user);
    this.#session = { id: user.id, email: user.email };
    return this.#session;
  }

  signIn(email: string, password: string): SessionUser {
    this.#assertLive();
    const user = this.#users.get(email.trim().toLowerCase());
    if (user === undefined || user.password !== password) {
      throw new AccountsError("The email or password did not match.");
    }
    this.#session = { id: user.id, email: user.email };
    return this.#session;
  }

  signOut(): void {
    this.#session = null;
  }

  requestPasswordReset(email: string): { sent: true } {
    this.#assertLive();
    const key = email.trim().toLowerCase();
    if (key === "") throw new AccountsError("Enter the email for the account.");
    return { sent: true };
  }

  createListing(input: { title: string; body?: string; place?: string; published?: boolean; submissionId?: string }): ListingRecord {
    this.#assertLive();
    const user = this.#requireUser();
    const submissionId = (input.submissionId ?? "").trim();
    if (submissionId !== "") {
      const existing = [...this.#listings.values()].find(
        (listing) => listing.ownerId === user.id && listing.submissionId === submissionId,
      );
      if (existing !== undefined) return existing;
    }
    const listing: ListingRecord = {
      id: `listing-${this.#nextListing}`,
      ownerId: user.id,
      title: input.title.trim(),
      body: (input.body ?? "").trim(),
      place: (input.place ?? "").trim(),
      published: input.published !== false,
      submissionId,
      media: [],
    };
    if (listing.title === "") throw new AccountsError("A listing needs a title.");
    this.#nextListing += 1;
    this.#listings.set(listing.id, listing);
    return listing;
  }

  publishListing(id: string): ListingRecord {
    const listing = this.#owned(id);
    listing.published = true;
    return listing;
  }

  listingById(id: string): ListingRecord | null {
    const listing = this.#listings.get(id);
    if (listing === undefined) return null;
    if (!listing.published && listing.ownerId !== this.#session?.id) return null;
    return cloneListing(listing);
  }

  editListing(id: string, input: { title?: string; body?: string; place?: string }): ListingRecord {
    const listing = this.#owned(id);
    if (input.title !== undefined) listing.title = input.title.trim();
    if (input.body !== undefined) listing.body = input.body.trim();
    if (input.place !== undefined) listing.place = input.place.trim();
    return listing;
  }

  removeListing(id: string): void {
    this.#owned(id);
    this.#listings.delete(id);
  }

  addMedia(id: string, media: ListingMedia): ListingRecord {
    const listing = this.#owned(id);
    const check = checkListingUpload(media.type, media.size);
    if (!check.ok) throw new AccountsError(check.reason);
    listing.media.push({ ...media });
    return listing;
  }

  browse(filter = ""): ListingRecord[] {
    const needle = filter.trim().toLowerCase();
    const rows = [...this.#listings.values()].filter((listing) => listing.published);
    if (needle === "") return rows.map(cloneListing);
    return rows
      .filter((listing) => `${listing.title} ${listing.body} ${listing.place}`.toLowerCase().includes(needle))
      .map(cloneListing);
  }

  #owned(id: string): ListingRecord {
    this.#assertLive();
    const listing = this.#listings.get(id);
    if (listing === undefined) throw new AccountsError("That listing is not on the site.");
    const actor = this.#session?.id ?? null;
    if (!ownerMayEdit(listing.ownerId, actor)) {
      throw new AccountsError("You can only change your own listing.");
    }
    return listing;
  }

  #requireUser(): SessionUser {
    if (this.#session === null) throw new AccountsError("Sign in to change a listing.");
    return this.#session;
  }

  #assertLive(): void {
    if (!this.live) throw new AccountsError(NOT_LIVE_LINE);
  }
}

export const NOT_LIVE_LINE = "Sign-in is not live yet. Connect the database and sign-in service before publish.";

function cloneListing(listing: ListingRecord): ListingRecord {
  return { ...listing, media: listing.media.map((item) => ({ ...item })) };
}
