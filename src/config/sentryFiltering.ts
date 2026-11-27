import type { Breadcrumb, ErrorEvent } from "@sentry/react-native";

export type SentryDiagnosticContext = {
  module?: string;
  operation?: string;
  sync_status?: string;
  http_status?: number | string;
  sqlite_error_code?: string;
  error_code?: string;
};

const approvedDiagnosticFields = new Set([
  "module",
  "operation",
  "sync_status",
  "http_status",
  "sqlite_error_code",
  "error_code",
]);

const sensitiveText =
  /\b(token|authorization|cookie|password|secret|api[ _-]?key|email|phone|mobile|address|customer|party|account|bank|card|gst|pan|amount|balance|price|total|tax|invoice)\b/i;
const emailAddress = /\b[^\s@]+@[^\s@]+\.[^\s@]+\b/;
const urlWithDetails = /https?:\/\/|[?&][^\s=]+=/;
const safeDiagnosticText = /^[a-zA-Z0-9_.:-]+$/;

function filterDiagnosticValue(field: string, value: unknown): string | number | undefined {
  if (field === "http_status") {
    const status = typeof value === "number" ? value : Number(value);
    return Number.isInteger(status) && status >= 100 && status <= 599
      ? status
      : undefined;
  }

  if (typeof value !== "string" || value.length > 80) return undefined;
  if (!safeDiagnosticText.test(value) || sensitiveText.test(value)) return undefined;
  return value;
}

function filterDiagnosticFields(
  fields: Record<string, unknown> | undefined,
): Record<string, string | number> | undefined {
  if (!fields) return undefined;

  const filtered: Record<string, string | number> = {};
  for (const [field, value] of Object.entries(fields)) {
    if (!approvedDiagnosticFields.has(field)) continue;

    const safeValue = filterDiagnosticValue(field, value);
    if (safeValue !== undefined) filtered[field] = safeValue;
  }

  return Object.keys(filtered).length ? filtered : undefined;
}

function filterMessage(message: string | undefined): string | undefined {
  if (!message) return undefined;
  if (message.startsWith("Sentry test:")) return message;

  const hasSensitiveDetails =
    message.length > 300 ||
    sensitiveText.test(message) ||
    emailAddress.test(message) ||
    urlWithDetails.test(message);

  return hasSensitiveDetails ? "Sensitive error details removed" : message;
}

export function filterSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  const categoryValue = filterDiagnosticValue("module", breadcrumb.category);
  const category = typeof categoryValue === "string" ? categoryValue : "app";

  return {
    category,
    level: breadcrumb.level,
    timestamp: breadcrumb.timestamp,
    message: filterMessage(breadcrumb.message),
    data: filterDiagnosticFields(breadcrumb.data),
  };
}

export function filterSentryErrorEvent(event: ErrorEvent): ErrorEvent {
  event.user = undefined;
  event.request = undefined;
  event.extra = undefined;
  event.fingerprint = undefined;
  event.logentry = undefined;
  event.modules = undefined;
  event.tags = filterDiagnosticFields(event.tags);
  event.breadcrumbs = event.breadcrumbs?.map(filterSentryBreadcrumb);

  // Keep device and app details for diagnosis without sending business context.
  event.contexts = {
    app: event.contexts?.app,
    device: event.contexts?.device,
    os: event.contexts?.os,
    runtime: event.contexts?.runtime,
  };

  event.message = filterMessage(event.message);
  event.exception?.values?.forEach((exception) => {
    exception.value = filterMessage(exception.value);
  });

  return event;
}
