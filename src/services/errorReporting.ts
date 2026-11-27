import * as Sentry from "@sentry/react-native";

import type { SentryDiagnosticContext } from "../config/sentryFiltering";

export type ErrorReportContext = SentryDiagnosticContext;

// Reports an exception with approved technical context without affecting app flow.
export function reportError(error: unknown, context?: ErrorReportContext): void {
  try {
    Sentry.captureException(error, { tags: context });
  } catch {
    // Error reporting must never interrupt the operation that failed.
  }
}

// Adds an approved diagnostic breadcrumb without affecting app flow.
export function addBreadcrumb(
  message: string,
  context?: ErrorReportContext,
): void {
  try {
    Sentry.addBreadcrumb({
      category: context?.module ?? "app",
      level: "error",
      message,
      data: context,
    });
  } catch {
    // Error reporting must never interrupt the operation that failed.
  }
}
