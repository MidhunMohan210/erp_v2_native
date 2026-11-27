import assert from "node:assert/strict";
import test from "node:test";

type SentryCall = {
  error?: unknown;
  message?: string;
  context?: unknown;
};

const calls: SentryCall[] = [];
const sentryPath = require.resolve("@sentry/react-native");
require.cache[sentryPath] = {
  id: sentryPath,
  filename: sentryPath,
  loaded: true,
  exports: {
    captureException: (error: unknown, context: unknown) => {
      calls.push({ error, context });
    },
    addBreadcrumb: (breadcrumb: { message: string; data: unknown }) => {
      calls.push({ message: breadcrumb.message, context: breadcrumb.data });
    },
  },
} as unknown as NodeModule;

const { addBreadcrumb, reportError } = require("../src/services/errorReporting") as typeof import("../src/services/errorReporting");

test("reports errors and breadcrumbs with approved context", () => {
  const context = {
    module: "offline_sync",
    operation: "upload",
    http_status: 503,
  };
  const error = new Error("Request failed with status code 503");

  reportError(error, context);
  addBreadcrumb("Upload failed", context);

  assert.deepEqual(calls, [
    { error, context: { tags: context } },
    { message: "Upload failed", context },
  ]);
});

test("swallows Sentry reporting failures", () => {
  const sentry = require.cache[sentryPath]?.exports;
  sentry.captureException = () => {
    throw new Error("Sentry unavailable");
  };
  sentry.addBreadcrumb = () => {
    throw new Error("Sentry unavailable");
  };

  assert.doesNotThrow(() => reportError(new Error("Original failure")));
  assert.doesNotThrow(() => addBreadcrumb("Original failure"));
});
