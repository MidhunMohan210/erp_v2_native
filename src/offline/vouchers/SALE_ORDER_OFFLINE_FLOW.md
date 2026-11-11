# Offline sale order creation flow

## Batch 1: SQLite foundation

Batch 1 added storage. Batch 2 connected Native Offline Save. Batch 3 reads saved Sale Orders in the existing Daybook, voucher list, and detail screens while retaining their Online API paths.

## Screen flow and web references

The current mobile sale order screen is `src/app/sale-order-create.tsx`. The web reference flow starts in `frontend/src/pages/sales/SaleOrderCreatePage.jsx`, uses `frontend/src/components/TransactionHeader.jsx` and the create sections in `frontend/src/components/sales/create/`, builds the request in `frontend/src/api/services/saleOrder.service.js`, and submits through `frontend/src/hooks/mutations/useCreateSaleOrder.js`. Web draft state and server reads are in `frontend/src/store/slices/transactionSlice.js`, `frontend/src/hooks/queries/saleOrderQueries.js`, and `frontend/src/hooks/queries/voucherSeriesQueries.js`. The existing web flow is documented in `frontend/src/pages/sales/SALE_ORDER_FRONTEND_FLOW.md`. Backend creation and idempotency are in `backend/services/saleOrder.service.js`.

The web flow freezes a Create payload with `request_id` before sending. The backend enforces company-scoped request identity, recalculates totals, and assigns the final voucher number. The mobile offline storage will retain that exact request JSON and request ID for a later sync phase. It never assigns a final voucher number.

For Batch 3, the web reading references are `frontend/src/pages/Home/DaybookPage.jsx`, `frontend/src/pages/transactions/TransactionDetailPage.jsx`, `frontend/src/components/transactions/details/SaleOrderDetailView.jsx`, and `frontend/src/hooks/queries/saleOrderQueries.js`. The Native screens reuse their existing presentation and filter controls, with SQLite as the Offline source.

## Shared components and state

`offline_vouchers` and `sync_outbox` are shared storage for `sale_order`, `sale`, and `receipt`. Backend master data remains in React Query and existing encrypted SQLite master tables. The repository uses the existing authenticated SQLite connection and Offline authorization record. The active form stays in the existing Redux voucher draft. A screen-local frozen attempt holds the two UUIDs and exact JSON across a failed save; it is cleared when the screen or company context is left. Batch 3 uses separate React Query keys containing user and company IDs for offline Daybook, list, and detail reads.

## Persisted fields

`offline_vouchers` stores a UUID local ID, user and company IDs, type, company-unique request ID, date, amount, frozen Create payload JSON, display snapshot JSON, sync status, nullable server ID and final voucher number, and timestamps. `sync_outbox` stores a job ID, voucher local ID and type, `create` operation, status, and timestamps. A composite foreign key makes an outbox type match its voucher. A unique index allows one create job per voucher. Neither table stores loading flags or server master lists.

## API calls, validation, calculations, and payload construction

Batch 2 makes no API or connectivity calls during Offline Save. It uses the existing Redux calculations and `buildCreateSaleOrderPayload`, including selected rates, taxes, discounts, charges, and totals. The screen checks the same required fields as Online Save. Before writing, the service rechecks the selected series, downloaded customer, products, price levels, and additional charges against company-scoped SQLite masters. It does not check stock availability. The repository requires valid UUIDs, a date string, a finite amount, JSON objects, a matching `request_id`, and a matching company ID when the payload includes `cmp_id` or `cmpId`. It checks the active authenticated user, selected company, Offline mode, unexpired authorization, and authorized company before writing. The original payload string is inserted without rebuilding it.

## Success and error behavior

The managed, unlocked SQLCipher connection inserts the voucher and create outbox job in one SQLite transaction. Expo's exclusive transaction helper opens a second connection without that connection's SQLCipher key, so this flow uses the existing queued database connection. The default status for both records is `pending`. A constraint violation or failed outbox insert rolls back both records. An exact retry of an already committed pair succeeds without a second insert; a different body with the same request ID fails. The Offline screen shows `Number Pending` in place of a voucher number. After commit, it shows `Sales Order saved offline. Pending synchronization.` and opens the existing Sale Order Detail screen using the new `local_id`. On failure it retains the form and frozen attempt for safe retry. A missing master on the first attempt leaves the form editable so the selection can be corrected. Server IDs and final numbers remain null until a future sync phase. Loading is shown during save; missing or errored masters keep the Save action unavailable or show an error.

## Batch 3 reads and screen behavior

- **Daybook:** Offline mode reads only locally created `sale_order` rows for the authenticated user and selected company. It applies the existing date range and sale-order type filter to `voucher_date`, pages 20 rows at a time, and shows `Number Pending`, a short `Local ...` reference, and `Pending Sync`. The online pending-submission tab and its server checks are hidden in Offline mode. Tapping a local row opens the existing Sale Order Detail route with its local ID.
- **Today's Transactions:** The Native dashboard uses the same guarded SQLite Sale Order list for the current date in Offline mode. It shows `Number Pending`, the short local reference, and amber `Pending Sync`, and opens the existing Detail route with the local flag. Online mode keeps the existing server timeline query.
- **Sale Order List:** Offline mode uses the existing single-date filter and loads local Sale Orders in 20-row pages. The current receipt list has no Offline implementation and makes no API request while Offline mode is active.
- **Sale Order Detail:** Offline mode reads by `local_id` from `offline_vouchers`. It maps the original Create payload and display snapshot to the existing detail UI. It shows the saved customer, item rates, quantities, tax and discount values, charges, totals, despatch details, and a short `Local ...` reference in a neutral detail row. Edit, cancel, print, and Tally actions are hidden. A local route never falls back to an Online API request if the mode changes.
- **Authorization and errors:** Every SQLite read uses the existing authenticated encrypted database and the same active user, selected company, unexpired Offline authorization, and authorized-company checks as the write path. Missing, corrupt, or inaccessible rows show the existing error state. Offline reads make no backend request.

No synchronization, editing, cancellation, or extra voucher storage table is added in Batch 3. The SQLite table supports other voucher types, but only Sale Orders have an offline creation and detail flow in this phase.

## Intentional differences from the web flow

The web screen sends its frozen payload immediately and keeps uncertain online submissions in its existing pending-submission system. Offline Save stores a frozen payload and pending create job in the existing encrypted per-user SQLite database. It displays `Number Pending` instead of the web number preview, and deliberately does not gate a Sale Order on available stock. Current Online transaction behavior is unchanged.
