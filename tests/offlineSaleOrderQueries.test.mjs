import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const source = readFileSync(new URL("../src/hooks/queries/offlineSaleOrderQueries.ts", import.meta.url), "utf8");

function loadHooks(calls) {
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const module = { exports: {} };
  const imports = {
    "@tanstack/react-query": {
      useInfiniteQuery: (options) => { calls.push(options); return options; },
      useQuery: (options) => { calls.push(options); return options; },
    },
    "@/offline/vouchers/offlineSaleOrderRead.service": {
      listOfflineSaleOrders: async () => ({ vouchers: [], hasMore: false }),
      getOfflineSaleOrderDetail: async () => ({ saleOrder: {} }),
    },
  };
  vm.runInNewContext(`(function(require, module, exports) { ${code} })`)(
    (name) => {
      if (!(name in imports)) throw new Error(`Unexpected import ${name}`);
      return imports[name];
    }, module, module.exports,
  );
  return module.exports;
}

test("offline query keys isolate user, company, date and local ID", async () => {
  const calls = [];
  const hooks = loadHooks(calls);
  const filters = { from: "2026-11-01", to: "2026-11-11", voucherTypes: ["saleOrder"] };
  const first = hooks.useOfflineDaybookQuery("user-A", "company-A", filters, true);
  const otherUser = hooks.useOfflineDaybookQuery("user-B", "company-A", filters, true);
  const otherCompany = hooks.useOfflineSaleOrderListQuery("user-A", "company-B", "2026-11-11", true);
  const detail = hooks.useOfflineSaleOrderDetailQuery("user-A", "company-A", "local-1", true);
  assert.notDeepEqual(Array.from(first.queryKey), Array.from(otherUser.queryKey));
  assert.notDeepEqual(Array.from(first.queryKey), Array.from(otherCompany.queryKey));
  assert.ok(detail.queryKey.includes("local-1"));
  assert.equal(first.refetchOnMount, "always");
  assert.equal(detail.enabled, true);
  assert.equal(calls.length, 4);
});

test("non-sale-order Daybook filters yield no local rows", async () => {
  const hooks = loadHooks([]);
  const query = hooks.useOfflineDaybookQuery("user-A", "company-A", {
    from: "2026-11-11", to: "2026-11-11", voucherTypes: ["receipt"],
  }, true);
  const page = await query.queryFn({ pageParam: 1 });
  assert.equal(page.count, 0);
  assert.equal(page.vouchers.length, 0);
});
