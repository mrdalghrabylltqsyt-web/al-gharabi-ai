/**
 * سياسة fail-closed واحدة لتنفيذ العمليات الخارجية. القرار هنا حتمي وقابل
 * للاختبار بلا خادم: التلقائي يُحجب عند فشل الحفظ، واليدوي يُحاول تثبيت حالة
 * كتابةً أولاً ثم يُسمح أو يُحجب حسب النتيجة.
 */

export type ExternalOperationMode = "automatic" | "owner_manual";

export type ExternalOperationGate =
  | { decision: "allow" }
  | { decision: "block"; reason: "storage_unavailable" | "automatic_persist_failing" | "manual_persist_failed" }
  | { decision: "retry_persist_then_allow"; reason: "manual_persist_recovery" };

export interface ExternalOperationGateInput {
  storageReady: boolean;
  storageHealthy: boolean;
  failStreak: number;
  mode: ExternalOperationMode;
}

export function evaluateExternalOperationGate(input: ExternalOperationGateInput): ExternalOperationGate {
  if (!input.storageReady || input.storageHealthy !== true) {
    return { decision: "block", reason: "storage_unavailable" };
  }
  if (input.failStreak > 0) {
    if (input.mode !== "owner_manual") return { decision: "block", reason: "automatic_persist_failing" };
    return { decision: "retry_persist_then_allow", reason: "manual_persist_recovery" };
  }
  return { decision: "allow" };
}
