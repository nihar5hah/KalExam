export type FirestoreResult<T = void> =
  | { success: true; data: T }
  | { success: false; error: string; code: FirestoreErrorCode };

export type FirestoreErrorCode =
  | "firestore_write_failed"
  | "firestore_read_failed"
  | "firestore_permission_denied"
  | "firestore_network_error"
  | "firestore_quota_exceeded"
  | "firestore_not_found"
  | "unknown_error";

export type ErrorSeverity = "critical" | "warning" | "info";

export type ErrorTaxonomyEntry = {
  code: FirestoreErrorCode;
  message: string;
  severity: ErrorSeverity;
  action: string;
};

export const ERROR_TAXONOMY: Record<FirestoreErrorCode, ErrorTaxonomyEntry> = {
  firestore_write_failed: {
    code: "firestore_write_failed",
    message: "Could not save your progress. Please check your connection and refresh.",
    severity: "critical",
    action: "Refresh the page and retry the action.",
  },
  firestore_read_failed: {
    code: "firestore_read_failed",
    message: "Could not load your study data. Please check your connection and refresh.",
    severity: "critical",
    action: "Refresh the page to reload data.",
  },
  firestore_permission_denied: {
    code: "firestore_permission_denied",
    message: "Access denied. Please sign out and sign back in to continue.",
    severity: "critical",
    action: "Sign out and sign back in, then refresh the page.",
  },
  firestore_network_error: {
    code: "firestore_network_error",
    message: "Network connection issue. Please check your internet and retry.",
    severity: "warning",
    action: "Check your internet connection and retry.",
  },
  firestore_quota_exceeded: {
    code: "firestore_quota_exceeded",
    message: "Service temporarily unavailable. Please wait a moment and retry.",
    severity: "warning",
    action: "Wait a few moments and retry.",
  },
  firestore_not_found: {
    code: "firestore_not_found",
    message: "Study data not found. It may have been removed.",
    severity: "warning",
    action: "Go back to the dashboard and reopen your study session.",
  },
  unknown_error: {
    code: "unknown_error",
    message: "Something went wrong. Please refresh and try again.",
    severity: "warning",
    action: "Refresh the page and retry.",
  },
};

export function classifyFirestoreError(raw: unknown): { code: FirestoreErrorCode; message: string } {
  const message = raw instanceof Error ? raw.message : String(raw);
  const lower = message.toLowerCase();

  if (lower.includes("permission_denied") || lower.includes("missing or insufficient permissions")) {
    return { code: "firestore_permission_denied", message };
  }
  if (lower.includes("unavailable") || lower.includes("network")) {
    return { code: "firestore_network_error", message };
  }
  if (lower.includes("quota") || lower.includes("resource exhausted")) {
    return { code: "firestore_quota_exceeded", message };
  }
  if (lower.includes("not found") || lower.includes("no document")) {
    return { code: "firestore_not_found", message };
  }
  if (lower.includes("failed-precondition") || lower.includes("already exists")) {
    return { code: "firestore_write_failed", message };
  }
  return { code: "unknown_error", message };
}

export function toFirestoreResult<T>(
  rawError: unknown,
  defaultCode: FirestoreErrorCode = "unknown_error",
): FirestoreResult<T> {
  const classified = classifyFirestoreError(rawError);
  return {
    success: false,
    error: classified.message,
    code: classified.code === "unknown_error" ? defaultCode : classified.code,
  };
}
