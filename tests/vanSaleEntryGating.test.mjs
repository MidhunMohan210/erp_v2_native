import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const voucherSheet = readFileSync(
  new URL("../src/components/navigation/CreateVoucherSheet.tsx", import.meta.url),
  "utf8",
);
const dashboardActions = readFileSync(
  new URL("../src/components/home/QuickActionsSheet.tsx", import.meta.url),
  "utf8",
);
const tabLayout = readFileSync(
  new URL("../src/app/(app)/_layout.tsx", import.meta.url),
  "utf8",
);
const vanSetup = readFileSync(
  new URL("../src/app/user-van.tsx", import.meta.url),
  "utf8",
);
const settings = readFileSync(
  new URL("../src/app/(app)/settings.tsx", import.meta.url),
  "utf8",
);
const users = readFileSync(
  new URL("../src/app/(app)/users.tsx", import.meta.url),
  "utf8",
);
const companies = readFileSync(
  new URL("../src/app/(app)/company.tsx", import.meta.url),
  "utf8",
);
const saleCreate = readFileSync(
  new URL("../src/app/sale-create.tsx", import.meta.url),
  "utf8",
);
const productModal = readFileSync(
  new URL("../src/components/sale-create/SaleProductSelectionModal.tsx", import.meta.url),
  "utf8",
);

test("Van Sale is a gated dashboard and Create Voucher entry", () => {
  assert.match(voucherSheet, /label: "Van Sale"/);
  assert.match(voucherSheet, /showVanSale/);
  assert.match(dashboardActions, /label: "Van Sale"/);
  assert.match(dashboardActions, /vanSaleEntryState === "ready"/);
  assert.match(tabLayout, /showVanSale=\{vanSaleEntryState === "ready"\}/);
});

test("Van Sale entry rechecks allocation before mode-aware navigation", () => {
  for (const source of [dashboardActions, tabLayout]) {
    assert.match(source, /await vanAllocationQuery\.refetch\(\)/);
    assert.match(source, /latest\.data\?\.vanGodownId/);
    assert.match(source, /saleMode: "van_sale"/);
  }
  assert.match(saleCreate, /params\.saleMode === "van_sale"/);
  assert.match(saleCreate, /return <SaleCreateForm saleMode=\{saleMode\} \/>/);
});

test("confirmed reassignment clears only the active user's Van draft", () => {
  assert.match(vanSetup, /result\.vanGodownId !== savedGodownId/);
  assert.match(vanSetup, /!hasFrozenVanSubmission/);
  assert.match(vanSetup, /dispatch\(resetSaleDraft\("van_sale"\)\)/);
  assert.match(vanSetup, /invalidateVanSaleProductQueries/);
});

test("Van setup is available from Settings for users with existing company access", () => {
  assert.match(settings, /title="Set My Van"/);
  assert.match(settings, /router\.push\("\/user-van"\)/);
  assert.match(vanSetup, /const canManageThisAllocation = staffId \? isAdmin : isAdmin \|\| isStaff/);
  assert.match(vanSetup, /useAuthorizedCompaniesQuery\(canManageThisAllocation\)/);
});

test("Company and user management remain admin-only outside the tab bar", () => {
  assert.match(tabLayout, /const isRestricted = !isAdmin && \(route\.name === "company" \|\| route\.name === "users"\)/);
  assert.match(tabLayout, /toast\.error\("Admin access only"\)/);
  assert.match(tabLayout, /restricted: "#cbd5e1"/);
  assert.match(users, /enabled: isAdmin/);
  assert.match(users, /Admin access required\./);
  assert.doesNotMatch(users, /label: "Set My Van"/);
  assert.match(companies, /useAuthorizedCompaniesQuery\(isAdmin\)/);
  assert.match(companies, /Admin access required\./);
});

test("Van Sale creation reuses the Sale form with a current allocation", () => {
  assert.match(saleCreate, /state\.saleDraft\.vanSale/);
  assert.match(saleCreate, /useVoucherSeriesListQuery\([\s\S]*"vanSale"/);
  assert.match(saleCreate, /await vanAllocationQuery\.refetch\(\)/);
  assert.match(saleCreate, /latestGodownId !== saleDraft\.documentGodownId/);
  assert.match(saleCreate, /saleMode: "van_sale"/);
  assert.match(saleCreate, /documentGodownId=\{saleDraft\.documentGodownId\}/);
  assert.match(saleCreate, /resetSaleDraft\(saleMode\)/);
  assert.match(saleCreate, /Van Sale is available online only/);
});

test("Van Sale edit keeps its route mode and original persisted Godown", () => {
  assert.match(saleCreate, /params\.saleMode === "van_sale"/);
  assert.match(saleCreate, /const isEditMode = params\.mode === "edit" \|\| Boolean\(saleId\)/);
  assert.match(saleCreate, /isVanSale && !isEditMode && !isOffline/);
  assert.match(saleCreate, /saleQuery\.data\?\.godown_name/);
  assert.match(saleCreate, /loadSaleForEdit\(\{[\s\S]*saleMode,[\s\S]*value: \{ companyId, sale: saleQuery\.data \}/);
  assert.match(saleCreate, /resetSaleDraft\(saleMode\)/);
});

test("Van Sale edit product selection scopes requests and stock rows to the persisted Sale", () => {
  assert.match(productModal, /saleMode = "sale"/);
  assert.match(productModal, /saleMode,/);
  assert.match(productModal, /documentGodownId/);
  assert.match(productModal, /saleId = ""/);
  assert.match(productModal, /saleId,/);
  assert.match(productModal, /productQueryKeys\.detail\(productId, companyId, saleMode, saleId\)/);
  assert.match(productModal, /godownId === documentGodownId/);
  assert.match(productModal, /getEditableRemainingStock\(/);
  assert.match(productModal, /for \(const row of getProductStockRows\(selectedProduct\)\)/);
});
