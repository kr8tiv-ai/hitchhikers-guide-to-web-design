/**
 * Record accounts and listings when the interview asks for them.
 * The site build writes the working accounts pages from this scope.
 */

export const ACCOUNTS_SCOPE_LINE =
  "I can build working accounts and listings. You will connect a free database and sign-in service when we publish. I will walk you through that.";

export const PAYMENTS_SCOPE_LINE = "Payments stay out of scope unless you ask for them.";

export interface AccountsScope {
  needed: boolean;
  accounts: boolean;
  listings: boolean;
  uploads: boolean;
  search: boolean;
  map: boolean;
  payments: boolean;
  line: string;
}

const ACCOUNT = /\b(?:accounts?|sign[- ]?in|log[- ]?in|password)\b/i;
const LISTING = /\blistings?\b|\bpost(?:ing)? (?:their|a) (?:land|listing|property)\b/i;
const UPLOAD = /\b(?:upload|photos?|videos?)\b/i;
const SEARCH = /\b(?:search|filters?)\b/i;
const MAP = /\bmap\b/i;
const PAY = /\bpayments?\b/i;

export function accountsScopeFromAnswers(
  answers: ReadonlyArray<{ id: string; value?: string; text?: string }>,
): AccountsScope {
  const blob = answers.map((answer) => answer.value ?? answer.text ?? "").join("\n");
  const noAccounts = /\b(?:no|without)\s+(?:accounts?|sign[- ]?in|log[- ]?in)\b/i.test(blob);
  const accounts = ACCOUNT.test(blob) && !noAccounts;
  const listings = LISTING.test(blob);
  const uploads = UPLOAD.test(blob) && listings;
  const search = SEARCH.test(blob);
  const map = MAP.test(blob);
  const payments = PAY.test(blob) && !/no payments|payments stay out/i.test(blob);
  const needed = accounts || listings;
  const parts: string[] = [];
  if (needed) parts.push(ACCOUNTS_SCOPE_LINE);
  if (payments) parts.push(PAYMENTS_SCOPE_LINE);
  else if (needed) parts.push(PAYMENTS_SCOPE_LINE);
  return {
    needed,
    accounts,
    listings,
    uploads,
    search,
    map,
    payments,
    line: parts.join(" "),
  };
}

export function featuresWithAccounts(answer: string): string {
  const scope = accountsScopeFromAnswers([{ id: "Q-10", value: answer }]);
  if (!scope.needed) return answer;
  if (/\baccounts\b/i.test(answer)) return answer;
  return `${answer.trim()} Accounts and listings are in scope.`;
}
