import assert from "node:assert/strict";
import test from "node:test";

import type { ErrorEvent } from "@sentry/react-native";
import {
  filterSentryBreadcrumb,
  filterSentryErrorEvent,
} from "../src/config/sentryFiltering";

test("keeps safe technical diagnostics and stack traces", () => {
  const event = {
    type: undefined,
    message: "Request failed with status code 503",
    tags: {
      module: "offline_sync",
      operation: "upload",
      sync_status: "retrying",
      http_status: "503",
      sqlite_error_code: "SQLITE_BUSY",
      error_code: "SYNC_RETRY",
      customer_name: "Customer Name",
    },
    exception: {
      values: [{
        type: "SQLiteError",
        value: "SQLITE_BUSY: database is locked",
        stacktrace: { frames: [{ filename: "sync.ts", function: "upload" }] },
      }],
    },
  } as ErrorEvent;

  const filtered = filterSentryErrorEvent(event);

  assert.equal(filtered.message, "Request failed with status code 503");
  assert.deepEqual(filtered.tags, {
    module: "offline_sync",
    operation: "upload",
    sync_status: "retrying",
    http_status: 503,
    sqlite_error_code: "SQLITE_BUSY",
    error_code: "SYNC_RETRY",
  });
  assert.equal(filtered.exception?.values?.[0].type, "SQLiteError");
  assert.equal(filtered.exception?.values?.[0].value, "SQLITE_BUSY: database is locked");
  assert.deepEqual(filtered.exception?.values?.[0].stacktrace?.frames, [
    { filename: "sync.ts", function: "upload" },
  ]);
});

test("removes sensitive messages and unknown diagnostic data", () => {
  const event = {
    type: undefined,
    message: "Customer jane@example.com payment amount 1200 failed",
    request: { url: "https://api.example.com/orders?token=secret" },
    user: { email: "jane@example.com" },
    extra: { payload: { total: 1200 } },
    tags: { token: "secret", module: "offline_sync", order_id: "SO-1" },
    breadcrumbs: [{
      category: "sales_order.sync",
      message: "Sent customer invoice",
      data: {
        operation: "upload",
        http_status: 401,
        authorization: "Bearer secret",
        customer_name: "Jane Doe",
        total: 1200,
      },
    }],
    exception: {
      values: [{
        type: "AxiosError",
        value: "Request failed for jane@example.com with token secret",
        stacktrace: { frames: [{ filename: "api.ts" }] },
      }],
    },
  } as ErrorEvent;

  const filtered = filterSentryErrorEvent(event);

  assert.equal(filtered.message, "Sensitive error details removed");
  assert.equal(filtered.exception?.values?.[0].value, "Sensitive error details removed");
  assert.equal(filtered.exception?.values?.[0].type, "AxiosError");
  assert.equal(filtered.request, undefined);
  assert.equal(filtered.user, undefined);
  assert.equal(filtered.extra, undefined);
  assert.deepEqual(filtered.tags, { module: "offline_sync" });
  assert.deepEqual(filtered.breadcrumbs?.[0].data, {
    operation: "upload",
    http_status: 401,
  });
  assert.equal(filtered.breadcrumbs?.[0].message, "Sensitive error details removed");
});

test("keeps only approved custom breadcrumb fields", () => {
  const breadcrumb = filterSentryBreadcrumb({
    category: "sales_order.sync.test",
    message: "Sentry test: synthetic sync failure",
    data: {
      module: "sales_order_sync",
      operation: "upload",
      sync_status: "failed",
      order_id: "SO-SYNTHETIC-001",
    },
  });

  assert.equal(breadcrumb.category, "sales_order.sync.test");
  assert.equal(breadcrumb.message, "Sentry test: synthetic sync failure");
  assert.deepEqual(breadcrumb.data, {
    module: "sales_order_sync",
    operation: "upload",
    sync_status: "failed",
  });
});
