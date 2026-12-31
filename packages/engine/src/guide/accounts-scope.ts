/**
 * Record accounts and listings when the interview asks for them.
 * Capabilities are confirmed from the answer. Static catalogs stay static.
 */

export const ACCOUNTS_SCOPE_LINE =
  "I can build working accounts and listings. You will connect a free database and sign-in service when we publish. I will walk you through that.";

export const PAYMENTS_SCOPE_LINE = "Payments stay out of scope unless you ask for them.";

export interface AccountsScope {
  needed: boolean;
  accounts: boolean;
  listings: boolean;
  managedListings: boolean;
  staticListings: boolean;
  uploads: boolean;
  search: boolean;
  map: boolean;
  payments: boolean;
  listedSubject: string;
  line: string;
}

const SIGN_IN = /\b(?:accounts?|sign[- ]?in|sign[- ]?up|log[- ]?in|password|create an account)\b/i;
// Joining a mailing list does not require a visitor account. Strip just
// those phrases so an explicit login elsewhere still counts.
const MAILING_SIGNUP =
  /\b(?:(?:newsletter|mailing list|email updates?)\s+sign[- ]?up|sign[- ]?up\s+(?:for|to)\s+(?:(?:our|the|a)\s+)?(?:newsletter|mailing list|(?:email )?updates?))\b/gi;
const OWNER_LISTINGS =
  /\b(?:post(?:ing)? (?:their|a|own) (?:land|listing|property|item)|owner[- ]managed listings|manage (?:their|own) listings|add a listing|farmers? (?:can|to) (?:post|list)|listings? (?:with|and) accounts)\b/i;
const LISTING_WORD = /\blistings?\b|\bcatalog\b/i;
const UPLOAD = /\b(?:upload|photos?|videos?)\b/i;
const SEARCH = /\b(?:search|filters?)\b/i;
const MAP = /\bmap\b/i;
const PAY = /\bpayments?\b/i;
const NO_ACCOUNTS = /\b(?:no|without)\s+(?:accounts?|sign[- ]?in|sign[- ]?up|log[- ]?in)\b/i;
const NO_LISTINGS = /\b(?:no|without)\s+listings?\b/i;
const REAL_ESTATE = /\b(?:land|region|price|acre|parcel|property)\b/i;

export function accountsScopeFromAnswers(
  answers: ReadonlyArray<{ id: string; value?: string; text?: string }>,
): AccountsScope {
  const blob = answers.map((answer) => answer.value ?? answer.text ?? "").join("\n");
  const accountText = blob.replace(MAILING_SIGNUP, "");
  const noAccounts = NO_ACCOUNTS.test(accountText);
  const noListings = NO_LISTINGS.test(blob);
  const accounts = SIGN_IN.test(accountText) && !noAccounts;
  const managedListings = !noListings && (OWNER_LISTINGS.test(blob) || (LISTING_WORD.test(blob) && accounts));
  const staticListings = !noListings && LISTING_WORD.test(blob) && !managedListings;
  const listings = managedListings || staticListings;
  const uploads = UPLOAD.test(blob) && managedListings;
  const search = SEARCH.test(blob);
  const map = MAP.test(blob);
  const payments = PAY.test(blob) && !/no payments|payments stay out/i.test(blob);
  const needed = accounts || managedListings;
  const listedSubject = listedSubjectFrom(blob, listings);
  const parts: string[] = [];
  if (needed) parts.push(ACCOUNTS_SCOPE_LINE);
  if (payments) parts.push(PAYMENTS_SCOPE_LINE);
  else if (needed) parts.push(PAYMENTS_SCOPE_LINE);
  return {
    needed,
    accounts,
    listings,
    managedListings,
    staticListings,
    uploads,
    search,
    map,
    payments,
    listedSubject,
    line: parts.join(" "),
  };
}

export function featuresWithAccounts(answer: string): string {
  const scope = accountsScopeFromAnswers([{ id: "Q-10", value: answer }]);
  if (!scope.needed) return answer;
  if (/\baccounts\b/i.test(answer) && /\blistings?\b/i.test(answer)) return answer;
  if (/\baccounts and listings are in scope\b/i.test(answer)) return answer;
  return `${answer.trim()} Accounts and listings are in scope.`;
}

function listedSubjectFrom(blob: string, listings: boolean): string {
  if (!listings) return "";
  const named = blob.match(/\b(?:listing|listings|selling|sell)\s+(?:of\s+)?([a-z][a-z\s]{2,40})/i);
  if (named?.[1] !== undefined && !REAL_ESTATE.test(named[1])) return named[1].trim();
  if (/\bfarmers?\b|\bproduce\b|\bcrops?\b/i.test(blob)) return "farm goods";
  return "";
}
