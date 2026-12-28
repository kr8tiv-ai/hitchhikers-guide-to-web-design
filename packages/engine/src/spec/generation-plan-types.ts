/**
 * Shared plan types. The assets package fills them in.
 */

import type { BlueprintTypedAction } from "./scene-blueprints.ts";

export type VariantWork = "blocked" | "cached" | "pending" | "recoverable" | "needs-review" | "new";

export interface PlannedVariant {
  assetId: string;
  target: { kind: "scene"; sectionId: string } | { kind: "transition"; from: string; to: string };
  index: number;
  work: VariantWork;
  usd: number;
}

export interface BlueprintOperationPlan {
  action: BlueprintTypedAction;
  operations: PlannedVariant[];
  outputCount: number;
  newCount: number;
  usd: number;
  costLine: string;
  label: string;
  digest: string;
  revision: string;
}
