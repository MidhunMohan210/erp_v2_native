export type SaleOrderErrorCategory =
  | "user_correctable"
  | "manual_review"
  | "access_required"
  | "system_unavailable"
  | "unknown_outcome";

export type SaleOrderSubmissionOutcome = "definite_rejection" | "unknown_outcome";

export type SaleOrderCreateErrorAction =
  | "failed"
  | "manual_review"
  | "access_required"
  | "system_unavailable"
  | "reconcile"
  | "uncertain";

export type SaleOrderCreateErrorClassification = {
  action: SaleOrderCreateErrorAction;
  httpStatus: number | null;
  code: string | null;
  category: SaleOrderErrorCategory | null;
  submissionOutcome: SaleOrderSubmissionOutcome | null;
  message: string | null;
  isStructured: boolean;
  canCorrect: boolean;
};

export type StoredSaleOrderErrorMetadata = {
  code: string | null;
  category: SaleOrderErrorCategory | null;
  submissionOutcome: SaleOrderSubmissionOutcome | null;
  message: string | null;
};

type StructuredSaleOrderError = {
  code: string;
  category: SaleOrderErrorCategory;
  submission_outcome: SaleOrderSubmissionOutcome;
  message: string;
};

const categories: SaleOrderErrorCategory[] = [
  "user_correctable",
  "manual_review",
  "access_required",
  "system_unavailable",
  "unknown_outcome",
];

const submissionOutcomes: SaleOrderSubmissionOutcome[] = [
  "definite_rejection",
  "unknown_outcome",
];

// These errors can be changed with fields that the current Native editor exposes.
const correctableCodes = new Set([
  "SALE_ORDER_INVALID_VALUES",
  "SALE_ORDER_CUSTOMER_UNAVAILABLE",
  "SALE_ORDER_PRODUCT_UNAVAILABLE",
  "SALE_ORDER_CHARGE_UNAVAILABLE",
  "SALE_ORDER_SERIES_UNAVAILABLE",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function safeStoredMessage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const message = value.trim().replace(/\s+/g, " ");
  if (!message || message.startsWith("{") || message.startsWith("[")) return null;
  return message;
}

function getResponse(error: unknown): { status: number | null; body: unknown } {
  if (!isRecord(error) || !isRecord(error.response)) return { status: null, body: null };
  return {
    status: typeof error.response.status === "number" ? error.response.status : null,
    body: error.response.data,
  };
}

// Only the Create authentication middleware emits this marker. A status alone
// cannot establish that the controller never ran.
export function isProvenPreCreateAuthRejection(error: unknown): boolean {
  const response = getResponse(error);
  if (response.status !== 401 || !isRecord(response.body)) return false;
  const structured = parseStructuredError(response.body);
  return structured?.code === "SALE_ORDER_ACCESS_REQUIRED" &&
    structured.category === "access_required" &&
    structured.submission_outcome === "definite_rejection" &&
    response.body.pre_create_auth_rejected === true;
}

function parseStructuredError(value: unknown): StructuredSaleOrderError | null {
  if (!isRecord(value) || typeof value.code !== "string" ||
      typeof value.message !== "string" ||
      !categories.includes(value.category as SaleOrderErrorCategory) ||
      !submissionOutcomes.includes(value.submission_outcome as SaleOrderSubmissionOutcome)) {
    return null;
  }
  return {
    code: value.code,
    category: value.category as SaleOrderErrorCategory,
    submission_outcome: value.submission_outcome as SaleOrderSubmissionOutcome,
    message: value.message,
  };
}

function result(
  action: SaleOrderCreateErrorAction,
  httpStatus: number | null,
  structured: StructuredSaleOrderError | null,
): SaleOrderCreateErrorClassification {
  const canCorrect = action === "failed" && structured !== null &&
    structured.category === "user_correctable" &&
    structured.submission_outcome === "definite_rejection" &&
    correctableCodes.has(structured.code);
  return {
    action,
    httpStatus,
    code: structured?.code ?? null,
    category: structured?.category ?? null,
    submissionOutcome: structured?.submission_outcome ?? null,
    message: structured?.message ?? null,
    isStructured: structured !== null,
    canCorrect,
  };
}

export function classifySaleOrderCreateError(error: unknown): SaleOrderCreateErrorClassification {
  const response = getResponse(error);
  const structured = parseStructuredError(response.body);

  // A 5xx response cannot prove that the database transaction was rejected.
  if (response.status !== null && response.status >= 500) {
    return result("uncertain", response.status, structured);
  }

  if (structured) {
    if (structured.submission_outcome === "unknown_outcome" ||
        structured.category === "unknown_outcome") {
      return result("uncertain", response.status, structured);
    }
    if (structured.category === "access_required") {
      return result("access_required", response.status, structured);
    }
    if (structured.category === "system_unavailable") {
      return result("system_unavailable", response.status, structured);
    }
    if (structured.code === "SALE_ORDER_REQUEST_ID_CONFLICT" ||
        structured.code === "SALE_ORDER_OFFLINE_VOUCHER_CONFLICT") {
      return result("reconcile", response.status, structured);
    }
    if (structured.category === "manual_review") {
      return result("manual_review", response.status, structured);
    }
    if (structured.category === "user_correctable" &&
        structured.submission_outcome === "definite_rejection") {
      return result(correctableCodes.has(structured.code) ? "failed" : "manual_review",
        response.status, structured);
    }
  }

  // Legacy or malformed responses receive conservative handling by status.
  if (response.status === 401 || response.status === 403) {
    return result("access_required", response.status, null);
  }
  if (response.status === 400 || response.status === 422) {
    return result("manual_review", response.status, null);
  }
  if (response.status === 404 || response.status === 409) {
    return result("reconcile", response.status, null);
  }
  return result("uncertain", response.status, null);
}

export function serializeSaleOrderSyncError(
  classification: SaleOrderCreateErrorClassification,
  error: unknown,
): string {
  const response = getResponse(error);
  return JSON.stringify({
    kind: "server_rejection",
    classification: {
      code: classification.code,
      category: classification.category,
      submission_outcome: classification.submissionOutcome,
      message: classification.message,
      http_status: classification.httpStatus,
      is_structured: classification.isStructured,
    },
    response: isRecord(response.body) ? response.body : null,
    checked_at: new Date().toISOString(),
  });
}

export function canCorrectStoredSaleOrderError(errorDetails: string | null): boolean {
  if (!errorDetails) return false;
  try {
    const stored: unknown = JSON.parse(errorDetails);
    if (!isRecord(stored) || stored.kind !== "server_rejection" ||
        !isRecord(stored.classification)) return false;
    const classification = stored.classification;
    return classification.category === "user_correctable" &&
      classification.submission_outcome === "definite_rejection" &&
      typeof classification.code === "string" && correctableCodes.has(classification.code);
  } catch {
    return false;
  }
}

export function storedSaleOrderErrorMessage(errorDetails: string | null): string | null {
  if (!errorDetails) return null;
  try {
    const stored: unknown = JSON.parse(errorDetails);
    if (!isRecord(stored)) return null;
    if (isRecord(stored.classification)) {
      const message = safeStoredMessage(stored.classification.message);
      if (message) return message;
    }
    if (isRecord(stored.response)) {
      return safeStoredMessage(stored.response.message);
    }
  } catch {
    return null;
  }
  return null;
}

export function storedSaleOrderErrorCategory(
  errorDetails: string | null,
): SaleOrderErrorCategory | null {
  if (!errorDetails) return null;
  try {
    const stored: unknown = JSON.parse(errorDetails);
    if (!isRecord(stored) || !isRecord(stored.classification)) return null;
    const category = stored.classification.category;
    return categories.includes(category as SaleOrderErrorCategory)
      ? category as SaleOrderErrorCategory : null;
  } catch {
    return null;
  }
}

export function storedSaleOrderErrorMetadata(
  errorDetails: string | null,
): StoredSaleOrderErrorMetadata {
  const empty: StoredSaleOrderErrorMetadata = {
    code: null,
    category: null,
    submissionOutcome: null,
    message: storedSaleOrderErrorMessage(errorDetails),
  };
  if (!errorDetails) return empty;
  try {
    const stored: unknown = JSON.parse(errorDetails);
    if (!isRecord(stored) || !isRecord(stored.classification)) return empty;
    const classification = stored.classification;
    const category = categories.includes(classification.category as SaleOrderErrorCategory)
      ? classification.category as SaleOrderErrorCategory : null;
    const submissionOutcome = submissionOutcomes.includes(
      classification.submission_outcome as SaleOrderSubmissionOutcome,
    ) ? classification.submission_outcome as SaleOrderSubmissionOutcome : null;
    return {
      code: typeof classification.code === "string" ? classification.code : null,
      category,
      submissionOutcome,
      message: storedSaleOrderErrorMessage(errorDetails),
    };
  } catch {
    return empty;
  }
}
