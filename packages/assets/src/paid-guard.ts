/**
 * Last shared boundary before a paid Imagine POST.
 * Opt-in, an explicit paid confirmation, and a fresh hold are all required.
 * Cache hits and polling do not call this. Keys stay out of the error text.
 */

import { paidApiOptedIn } from "@hitchhiker/engine";
import { reservePaid, type SpendHold } from "./spend-reserve.ts";

export class PaidGuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaidGuardError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export async function guardPaidSubmission(
  projectDir: string,
  input: {
    paidConfirmed: boolean;
    holdId: string;
    quoteUsd: number;
  },
): Promise<SpendHold> {
  if (!paidApiOptedIn(projectDir)) {
    throw new PaidGuardError("Paid API generation stays off until you choose it.");
  }
  if (input.paidConfirmed !== true) {
    throw new PaidGuardError("Confirm paid API generation for this draw. That choice is a new confirmation.");
  }
  const reserved = await reservePaid(projectDir, input.holdId, input.quoteUsd);
  if (!reserved.fresh) {
    throw new PaidGuardError(
      reserved.hold.status === "settled"
        ? "That Imagine submission is already settled and the file is missing."
        : "That Imagine submission already has a paid reservation. Reconcile the Imagine spend before drawing again.",
    );
  }
  return reserved.hold;
}
