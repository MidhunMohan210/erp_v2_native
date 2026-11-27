import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const source = readFileSync(new URL("../src/store/devToolsSanitizers.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const module = { exports: {} };
vm.runInNewContext(`(function(module, exports) { ${compiled} })`)(module, module.exports);
const { sanitizeReduxAction, sanitizeReduxState } = module.exports;

test("Redux DevTools receives redacted auth state without changing the store state", () => {
  const state = { auth: { token: "session-secret", isAuthenticated: true }, company: { id: "1" } };
  const sanitized = sanitizeReduxState(state);

  assert.equal(sanitized.auth.token, "[REDACTED]");
  assert.equal(sanitized.auth.isAuthenticated, true);
  assert.equal(sanitized.company, state.company);
  assert.equal(state.auth.token, "session-secret");
});

test("Redux DevTools receives redacted credential actions", () => {
  const action = { type: "auth/setCredentials", payload: { token: "session-secret", user: { role: "admin" } } };
  const sanitized = sanitizeReduxAction(action);

  assert.equal(sanitized.payload.token, "[REDACTED]");
  assert.equal(sanitized.payload.user, action.payload.user);
  assert.equal(action.payload.token, "session-secret");
  assert.equal(sanitizeReduxAction({ type: "company/selected" }).type, "company/selected");
});
