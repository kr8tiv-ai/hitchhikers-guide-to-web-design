/**
 * Spec 029 status vocabulary for the Spec 036a site gates.
 * A required skip is not a pass. not-applicable is honest on a page the
 * check does not apply to.
 */

export const DESIGN_CHECK_STATUSES = ["pending", "pass", "fail", "skipped", "not-applicable"] as const;

export type DesignCheckStatus = (typeof DESIGN_CHECK_STATUSES)[number];

export type DesignCheckLevel = "hard" | "warn";

export interface DesignCheck {
  id: string;
  ruleId: string;
  status: DesignCheckStatus;
  level: DesignCheckLevel;
  reason: string;
  required: boolean;
  selector?: string;
  measurement?: Record<string, number | string>;
  viewport?: string;
  evidence?: string;
  route?: string;
  sectionId?: string;
}

export interface DesignGateReport {
  checks: DesignCheck[];
  viewports?: readonly { id: string; width: number; height: number }[];
}

export function designGatesHold(checks: readonly DesignCheck[]): boolean {
  for (const check of checks) {
    if (check.status === "pending") return false;
    if (check.level === "warn") continue;
    if (!check.required) {
      if (check.status === "fail") return false;
      continue;
    }
    if (check.status === "fail" || check.status === "skipped") return false;
    if (check.status !== "pass" && check.status !== "not-applicable") return false;
  }
  return true;
}

export function check(partial: DesignCheck): DesignCheck {
  if (partial.reason.trim() === "") throw new Error(`Check ${partial.id} has an empty reason.`);
  return partial;
}
