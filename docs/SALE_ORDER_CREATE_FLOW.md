# Sale Order Create Flow

This document describes the approved native Sale Order Create recovery phase.
Sale Order Edit, cancellation, Daybook Pending UI, and automatic POST retry are
outside this phase.

## Web and backend references

The native flow follows:

- `erp_v2/backend/services/saleOrder.service.js`
- `erp_v2/backend/controllers/saleOrderController.js`
- `erp_v2/backend/tests/sale_order/saleOrder.route.test.js`
- `src/services/saleOrder.service.ts`
- `src/app/sale-order-edit.tsx`

The backend is authoritative for final numbering and the unique
`cmp_id + request_id` idempotency rule. It returns 201 for a new order, 200 for
an identical replay, and 409 if a request ID is reused with different input.

## Online product summary phase

Sale Order Create and Edit use the shared product picker. The online list now
requests `GET /api/product?view=summary` with company, paging, search and
brand/category filters. It receives identity, name, brand/category labels and
base unit for each row. Selecting a product still fetches full
`GET /api/product/:id` detail for units, HSN, GST/cess and Price Level rates.
The selected Price Level determines the initial rate; without one, the existing
party then global last-sale-price fallback remains. Offline selection continues
to read the full downloaded product from SQLite and does not use this response.
Redux draft, validation, calculations, payload, success and error behavior are
unchanged.

Web references for this phase: `erp_v2/backend/controllers/productController.js`,
`erp_v2/backend/Model/ProductSchema.js`,
`erp_v2/frontend/src/pages/sales/ProductSelectPage.jsx`, and
`erp_v2/frontend/src/api/services/product.service.js`. Web and released mobile
list callers without the new view parameter keep the full response.

## Backend idempotency hardening, Batch 1

`erp_v2/backend/services/saleOrder.service.js` hashes a normalized Create
request before entering the transaction. Version 2 includes the selected
series and Price Level snapshots, item units and alternate quantities, rates,
taxes, discounts, item snapshot fields, document discounts, additional charges,
and despatch details. Equivalent supported aliases and numeric strings produce
the same hash. Existing unversioned fingerprints retain their original
comparison, so old orders are not rewritten. A request ID conflict returns 409;
an identical replay returns the existing order with 200. The transaction in
`erp_v2/backend/services/voucherIdentity.service.js` still issues the final
number and inserts one Sale Order and VoucherTimeline entry. Backend validation
and calculations remain in `saleOrderDocument.service.js` and
`calculation.service.js`; the Create payload, native Redux draft, persisted
pending payload, and success/error UI are unchanged. No offline worker is part
of this batch.

## Create and retry flow

```text
Validate draft
  -> build final POST body once
  -> freeze it in Redux
  -> save shared PendingSubmission
  -> POST /api/sale-orders
```

The exact result of `buildCreateSaleOrderPayload` is stored in
`voucherDraft.submittedPayload` and in the shared pending store before POST.
Retry Sale Order sends that saved body unchanged; it does not rebuild quantities,
rates, taxes, pricing, product selection, or dispatch data.

While the payload is frozen, voucher-draft reducers and Sale Order Create
controls reject edits. The synchronous submit ref and React Query `retry: false`
prevent duplicate automatic POSTs.

## Recovery outcomes

### E4-F7 offline Create authentication recovery

The Native offline outbox stores `retry_eligibility` on its existing user/company
scoped voucher job. Migration 18 adds this boolean column with a default of zero;
it does not change existing attempts, revisions, or E3 events. The backend Sale
Order Create authentication middleware marks a structured 401 only when it
rejects the request before the Create controller. Company access and controller
errors do not receive that marker. Native accepts the marker only with the
expected 401, access code/category, and definite rejection fields.

On a marked 401, Native commits Uncertain and eligibility together. A local
logout between the SQLite claim and HTTP dispatch can also set eligibility
because that Create was never sent. After sign-in, the same request is
reconciled first. Matched becomes Synced; conflict or unverifiable becomes
Manual Review. A verified `not_found` still means only that no order has
committed yet (`request_may_be_in_flight` can be true), so the frozen payload,
request ID, offline voucher ID, backend idempotent replay, and unique indexes
remain essential. The one normal retry is allowed at attempt count 1; a claim
beyond count 2 requires persisted eligibility. That flag is consumed in the
same SQLite transaction that increments the monotonic attempt count. A crash,
timeout, generic 401, or lost response never restores it. E3 history remains
append-only, and production offline sync restrictions stay in force.

References: `erp_v2/backend/routes/saleOrder/saleOrderRoute.js`,
`erp_v2/backend/middleware/authMiddleware.js`,
`erp_v2/backend/middleware/companyAccessMiddleware.js`,
`erp_v2/backend/services/saleOrder.service.js`, and
`erp_v2/backend/Model/SaleOrder.js`. The web
`erp_v2/frontend/src/hooks/mutations/useCreateSaleOrder.js` and
`erp_v2/frontend/src/api/services/saleOrder.service.js` use the same Create
endpoint for online submission. The Native flow adds a recovery path for offline
Create; the web Create UI has no equivalent SQLite outbox state.

- 201 and idempotent 200: remove the pending record, reset the draft, invalidate
  Sale Order/Daybook/series totals, and navigate using the existing success UX.
- Normal non-408, non-authentication 4xx: remove the pending record and unlock
  the editable draft. HTTP 401 or 403 remains `uncertain` for scoped recovery
  after the same user regains company access.
- 409: preserve the exact payload as a `conflict`; no new request ID is made.
- Timeout, network failure, 408, and unknown 5xx: preserve it as `uncertain`
  and show **Retry Sale Order**.

The durable record is user/company scoped under `sale-order:<request-id>`. If
the user leaves an uncertain Create screen, the active Redux draft resets but
the stored record remains independently recoverable. Reopening Create starts a
clean draft and a fresh UUID.

The global read-only reconciler verifies the existing Sale Order against its
request ID and frozen payload. Only a fingerprint match removes shared storage and emits a
resolution event; the open Create screen clears its frozen form. It never POSTs.

## Edit boundary

`src/app/sale-order-edit.tsx` keeps its existing PUT-only workflow. It does not
create pending submissions, freeze Create bodies, or use Create retry logic.
