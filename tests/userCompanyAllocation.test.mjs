import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

function loadTypeScript(path, imports = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(`(function(require, module, exports) { ${code} })`)(
    (name) => {
      if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
      return imports[name];
    },
    module,
    module.exports,
  );
  return module.exports;
}

const { getAllocatedCompanyIds, saveCompanyAllocations } = loadTypeScript(
  "../src/services/userCompanyAllocation.ts",
);

test("preselects company IDs from saved allocation rows", () => {
  const ids = getAllocatedCompanyIds([
    { companyId: "company-a" },
    { companyId: "company-b" },
  ]);
  assert.deepEqual(Array.from(ids), ["company-a", "company-b"]);
});

test("saves only changed companies and tracks successful changes", async () => {
  const calls = [];
  const result = await saveCompanyAllocations(
    ["company-a", "company-b"],
    ["company-b", "company-c", "company-d"],
    {
      allocate: async (id) => { calls.push(`allocate:${id}`); },
      revoke: async (id) => { calls.push(`revoke:${id}`); },
    },
  );

  assert.deepEqual(calls, ["allocate:company-c", "allocate:company-d", "revoke:company-a"]);
  assert.equal(result.succeeded, 3);
  assert.deepEqual(Array.from(result.failedCompanyIds), []);
  assert.deepEqual(Array.from(result.currentCompanyIds), ["company-b", "company-c", "company-d"]);
});

test("partial failures preserve successful changes so retry sends only failures", async () => {
  const calls = [];
  const first = await saveCompanyAllocations(["a", "b"], ["b", "c", "d"], {
    allocate: async (id) => {
      calls.push(`allocate:${id}`);
      if (id === "d") throw new Error("temporary failure");
    },
    revoke: async (id) => {
      calls.push(`revoke:${id}`);
      if (id === "a") throw new Error("temporary failure");
    },
  });

  assert.equal(first.succeeded, 1);
  assert.deepEqual(Array.from(first.failedCompanyIds), ["d", "a"]);
  assert.deepEqual(Array.from(first.currentCompanyIds), ["a", "b", "c"]);

  calls.length = 0;
  const retry = await saveCompanyAllocations(first.currentCompanyIds, ["b", "c", "d"], {
    allocate: async (id) => { calls.push(`allocate:${id}`); },
    revoke: async (id) => { calls.push(`revoke:${id}`); },
  });
  assert.deepEqual(calls, ["allocate:d", "revoke:a"]);
  assert.deepEqual(Array.from(retry.failedCompanyIds), []);
});

test("unchanged selections make no allocation requests", async () => {
  let requests = 0;
  const result = await saveCompanyAllocations(["a"], ["a"], {
    allocate: async () => { requests += 1; },
    revoke: async () => { requests += 1; },
  });
  assert.equal(requests, 0);
  assert.equal(result.succeeded, 0);
  assert.deepEqual(Array.from(result.currentCompanyIds), ["a"]);
});

test("staff allocation service calls only the Batch 1A endpoints", async () => {
  const calls = [];
  const api = {
    get: async (url) => { calls.push(["get", url]); return { data: [{ companyId: "a" }] }; },
    post: async (url, body) => { calls.push(["post", url, body]); return { data: {} }; },
    delete: async (url) => { calls.push(["delete", url]); return { data: {} }; },
  };
  const { userService } = loadTypeScript("../src/services/user.service.ts", {
    "@/services/api": { default: api },
  });

  const rows = await userService.getStaffCompanies("staff-1");
  await userService.allocateCompany("staff-1", "company-a");
  await userService.revokeCompany("staff-1", "company-b");

  assert.equal(rows[0].companyId, "a");
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["get", "/api/users/staff/staff-1/companies"],
    ["post", "/api/users/staff/staff-1/companies", { companyId: "company-a" }],
    ["delete", "/api/users/staff/staff-1/companies/company-b"],
  ]);
});
