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

const { getVanCompanies, getVanChoiceState } = loadTypeScript("../src/services/userVanAllocation.ts");
const companies = [
  { _id: "company-a", name: "A" },
  { _id: "company-b", name: "B" },
  { _id: "company-c", name: "C" },
];
const godowns = [
  { id: "godown-a", label: "A" },
  { id: "godown-b", label: "B" },
];

test("admin self sees owned companies while staff sees only allocated companies", () => {
  assert.deepEqual(Array.from(getVanCompanies(companies).map((company) => company._id)),
    ["company-a", "company-b", "company-c"]);
  assert.deepEqual(Array.from(getVanCompanies(companies, [
    { companyId: "company-c" }, { companyId: "foreign-company" },
  ]).map((company) => company._id)), ["company-c"]);
  assert.deepEqual(Array.from(getVanCompanies(companies, [])), []);
});

test("saved Van is preselected, changeable, and removable", () => {
  const unchanged = getVanChoiceState("godown-a", "godown-a", godowns);
  assert.equal(unchanged.staleGodownId, null);
  assert.equal(unchanged.canSave, false);
  assert.equal(unchanged.canRemove, true);

  const changed = getVanChoiceState("godown-a", "godown-b", godowns);
  assert.equal(changed.canSave, true);
  assert.equal(changed.canRemove, true);
  assert.equal(getVanChoiceState(null, "godown-a", godowns).canSave, true);
  assert.equal(getVanChoiceState(null, null, godowns).canRemove, false);
});

test("stale or empty Godown lists cannot save the missing ID but allow removal", () => {
  const stale = getVanChoiceState("old-godown", "old-godown", godowns);
  assert.equal(stale.staleGodownId, "old-godown");
  assert.equal(stale.canSave, false);
  assert.equal(stale.canRemove, true);
  assert.equal(getVanChoiceState("old-godown", "godown-b", godowns).canSave, true);
  assert.equal(getVanChoiceState("old-godown", "godown-b", []).canSave, false);
  assert.equal(getVanChoiceState("old-godown", "old-godown", []).canRemove, true);
});

test("Van service uses Batch 2A staff and admin-self endpoints", async () => {
  const calls = [];
  const api = {
    get: async (url) => { calls.push(["get", url]); return { data: { vanGodownId: "godown-a" } }; },
    put: async (url, body) => { calls.push(["put", url, body]); return { data: { vanGodownId: body.vanGodownId } }; },
    delete: async (url) => { calls.push(["delete", url]); return { data: { vanGodownId: null } }; },
  };
  const { userService } = loadTypeScript("../src/services/user.service.ts", {
    "@/services/api": { default: api },
  });

  await userService.getVanAllocation("company-a", "staff-a");
  await userService.setVanAllocation("company-a", "godown-b", "staff-a");
  await userService.removeVanAllocation("company-a", "staff-a");
  await userService.getVanAllocation("company-b");
  await userService.setVanAllocation("company-b", "godown-a");
  await userService.removeVanAllocation("company-b");

  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ["get", "/api/users/staff/staff-a/companies/company-a/van"],
    ["put", "/api/users/staff/staff-a/companies/company-a/van", { vanGodownId: "godown-b" }],
    ["delete", "/api/users/staff/staff-a/companies/company-a/van"],
    ["get", "/api/users/me/companies/company-b/van"],
    ["put", "/api/users/me/companies/company-b/van", { vanGodownId: "godown-a" }],
    ["delete", "/api/users/me/companies/company-b/van"],
  ]);
});
