# Offline sale order creation flow

## Batch 1: SQLite foundation

Batch 1 added storage. Batch 2 connected Native Offline Save. Batch 3 reads saved Sale Orders in the existing Daybook, voucher list, and detail screens while retaining their Online API paths.

## Production manual sync phase

Transaction Sync now enables manual **Sync All** in release builds when there
is a Pending or Uncertain Sale Order, the app is Online, the selected company
has confirmed access, and no run is active. The coordinator and per-order
recovery rules are the same in development and release. The frozen Create
payload, request ID, local SQLite draft and outbox state, Redux progress state,
and backend-issued final voucher number are unchanged. No complete server list
is copied into the draft, and there is no automatic upload trigger.

For a new offline Create in production, the backend validates the selected
company and customer, product and charge ownership, current product GST and
cess rates, all current charge tax rates, and the tax type derived from the
current company and customer states. It accepts the frozen tax snapshot only
when those values still match the server's masters. A mismatch returns
`SALE_ORDER_OFFLINE_TAX_CHANGED` as a definite rejection and places the saved
order in Manual Review, with a tax-specific reason on the Sync list and Detail.
It stays on the device and is skipped by later Sync All runs. This protects
orders whose master tax data changed while the device was offline; resolving
them requires administrator review. Existing replay, verification, FIFO,
company scoping, and uncertain-outcome behavior continue to apply.

The web Create flow sends its request immediately; Native Offline Save still
queues it in encrypted SQLite. Web references: `frontend/src/pages/sales/SaleOrderCreatePage.jsx`,
`frontend/src/api/services/saleOrder.service.js`, and
`frontend/src/hooks/mutations/useCreateSaleOrder.js`. Backend references:
`backend/services/saleOrder.service.js`, `backend/services/saleFoundation.service.js`,
`backend/utils/saleOrderCreateError.js`, and
`backend/routes/saleOrder/saleOrderRoute.js`.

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

- **Daybook:** Offline mode reads only locally created `sale_order` rows for the authenticated user and selected company. It applies the existing date range and sale-order type filter to `voucher_date`, pages 20 rows at a time, and shows the saved sync state, a short `Local ...` reference, and the official voucher number once synced. The online pending-submission tab and its server checks are hidden in Offline mode. Tapping a local row opens the existing Sale Order Detail route with its local ID.
- **Today's Transactions:** The Native dashboard uses the same guarded SQLite Sale Order list for the current date in Offline mode. It shows the saved sync state and official voucher number once synced, and opens the existing Detail route with the local flag. Online mode keeps the existing server timeline query.
- **Sale Order List:** Offline mode uses the existing single-date filter and loads local Sale Orders in 20-row pages. The current receipt list has no Offline implementation and makes no API request while Offline mode is active.
- **Sale Order Detail:** Offline mode reads by `local_id` from `offline_vouchers`. It maps the original Create payload and display snapshot to the existing detail UI. It shows the saved customer, item rates, quantities, tax and discount values, charges, totals, despatch details, and a short `Local ...` reference in a neutral detail row. Edit, cancel, print, and Tally actions are hidden. A local route never falls back to an Online API request if the mode changes.
- **Authorization and errors:** Every SQLite read uses the existing authenticated encrypted database and the same active user, selected company, unexpired Offline authorization, and authorized-company checks as the write path. Missing, corrupt, or inaccessible rows show the existing error state. Offline reads make no backend request.

No synchronization, editing, cancellation, or extra voucher storage table is added in Batch 3. The SQLite table supports other voucher types, but only Sale Orders have an offline creation and detail flow in this phase.

## Offline Edit, Batch 1: SQLite foundation

This batch adds `updateUnattemptedOfflineSaleOrder` in the shared voucher repository. It does not open an edit screen, alter Redux, fetch masters, construct an edited payload, or change Online Edit. A later phase can pass the backend-compatible Create JSON and display snapshot produced from its reviewed draft. The repository checks the same active user, company, Offline mode, expiry, and stored authorization as Offline Create and Read.

The existing voucher and its single `create` outbox job are updated on the managed SQLCipher connection in one transaction. The voucher's local ID, request ID, type, creator, company, original creation time, and outbox ID remain fixed. Date, amount, payload JSON, display snapshot JSON, and both update times change together. The caller supplies the original `updated_at`; a stale or duplicate save is rejected, and SQLite rolls back if either update fails. No new voucher or job is inserted.

Migration 10 adds `sync_outbox.attempt_count`, initially zero. An edit requires exactly one pending Create job with `attempt_count = 0`, plus a pending voucher with no server identity. Status alone is insufficient because a future sync worker may return a failed attempt to pending. **Any future sync implementation must increment this counter and commit it before its first network attempt**; this batch does not implement that worker. A missing job, attempted job, changed status, stale timestamp, or authorization failure leaves the stored Create body unchanged. The backend remains responsible for assigning the final voucher number during future synchronization.

Web edit references: `frontend/src/pages/sales/SaleOrderEditPage.jsx`, `frontend/src/store/slices/transactionSlice.js`, `frontend/src/api/services/saleOrder.service.js`, and `backend/services/saleOrder.service.js`. Offline Edit intentionally keeps a mutable unsent Create body, whereas web Online Edit sends an Update request for an already created server order.

## Offline Edit, Batch 2: existing edit form

The existing `sale-order-edit.tsx` screen chooses an Offline read for a local voucher and disables its Online detail query. `getOfflineSaleOrderForEdit` uses the saved Create payload through the existing Offline detail mapper, verifies the one pending, never-attempted Create job, and reads each item's current Product Master from company-scoped SQLite. It attaches `priceLevels` only to the temporary edit data. An unavailable Product or pricing array becomes `[]`; opening Edit keeps the saved item rate. The existing Redux `loadSaleOrderForEdit` reducer fills the form and retains the original request ID only for Offline Edit. The same item, party, despatch, additional-charge, summary, and submit components are used. Their Offline selectors use SQLite and do not enable Online APIs.

Price Level changes use the existing product-selection confirmation and `repriceSaleOrderItemForPriceLevel` calculation. The selected SQLite Product Master rate is applied to every staged item; a missing matching rate or unavailable pricing becomes zero only after confirmation. The existing Sale Order financial utilities recalculate item, tax, charge, and voucher totals. The temporary Product `priceLevels` arrays never enter the backend Create body.

Offline Save checks the same required date, series, party, and nonempty items as Online Edit. It reuses `prepareOfflineSaleOrderAttempt` and `buildCreateSaleOrderPayload` with the original local ID, outbox ID, and request ID. Synthetic local detail-row IDs are removed from item payloads and charge master IDs are restored before building the Create body. `saveOfflineSaleOrderEdit` passes that body, display snapshot, and original `updated_at` to the Batch 1 atomic repository update. No stock check, backend request, connectivity check, new outbox job, or final voucher number is involved. The repository rechecks authorization, eligibility, and the optimistic timestamp at save time.

On a read or eligibility failure, the screen shows an error with Retry. A save failure shows the error and retains the edited form for retry; an attempted sync or stale timestamp cannot overwrite the voucher. A successful save invalidates local voucher queries, shows `Sales Order updated offline.`, and opens the existing detail route with `local_id` and `local=1`, so Detail reads the updated SQLite values. Offline Detail's Edit action remains hidden until Batch 3. Online Edit continues to use its existing detail query and PUT mutation.

## Offline Edit, Batch 3: Detail actions

The existing three-button Detail action row is now visible for Online and Offline Sale Orders. Offline Edit is enabled only when its guarded SQLite detail read finds exactly one pending `create` outbox job with `attempt_count = 0` and a pending voucher without a server ID or number. Detail re-reads that local voucher and job when Edit is pressed, then opens the existing Edit screen with `local_id` and `local=1`. The Edit loader and atomic save still repeat their eligibility checks, so a job that changes between display, navigation, and save cannot be edited. A missing, attempted, syncing, failed, or synced job keeps Edit dimmed and disabled.

Web Detail references: `frontend/src/pages/sales/SaleOrderDetailPage.jsx`, `frontend/src/pages/transactions/TransactionDetailPage.jsx`, and `frontend/src/components/transactions/details/SaleOrderDetailView.jsx`. The mobile Offline mode intentionally keeps Cancel and Print visible but disabled until those operations have their own approved phases.

Offline Cancel and Print / Export remain visible in the same positions but are dimmed, disabled, and have no press action. No offline cancellation, printing, synchronization, backend call, or connectivity check was added. Online Edit, Cancel, Print / Export, and Tally protection retain their prior behavior. After Offline Save, the edit screen invalidates local voucher queries and replaces its route with local Detail; the Detail query refetches on mount and displays the updated SQLite payload and snapshot.

## Offline Cancel, Batch 1: SQLite foundation

This batch adds storage and `cancelUnattemptedOfflineSaleOrder` only. The existing Offline Cancel button remains disabled; no UI, backend call, print flow, or sync worker changes. The caller supplies the saved local ID, outbox ID, request ID, user and company IDs, and original `updated_at`. The repository uses the same active Offline user, company, expiry, and stored authorization checks as Offline Create and Edit.

Migration 11 adds `offline_vouchers.voucher_status`, default `active`, with `cancelled` as its other allowed value. It rebuilds `sync_outbox` to extend its status constraint with `cancelled`, copying all existing jobs and retaining its foreign key and indexes. The migration and ledger write run in the database manager's SQLite transaction. The existing `sync_status` continues to describe synchronization and is not used as the cancellation flag.

Cancellation reuses Edit's single pending, unattempted Create eligibility rule, now also requiring an active voucher. Inside one transaction it re-reads the voucher and all outbox jobs, checks the caller's timestamp and outbox ID, then conditionally changes only `voucher_status`, outbox `status`, and both `updated_at` fields. A stale edit, duplicate cancel, attempted sync, changed job, wrong user or company, or revoked authorization fails. If either update fails, SQLite rolls both back. The original Create payload, display snapshot, local ID, request ID, job ID, creation timestamps, voucher metadata, and server fields remain stored. A future sync query can select `sync_outbox.status = 'pending'` and exclude cancelled jobs without deleting history. As with Offline Edit, a future worker must increment `attempt_count` before its first network attempt.

Web Cancel references: `frontend/src/pages/transactions/TransactionDetailPage.jsx`, `frontend/src/api/services/saleOrder.service.js`, `frontend/src/hooks/mutations/useCancelSaleOrder.js`, and `backend/services/saleOrder.service.js`. Web Online Cancel calls the server for an already created order and marks its server transaction cancelled. Offline Cancel instead stops an unsent local Create job; it never calls that endpoint or assigns a final voucher number. The existing Redux draft, Create payload construction, and financial calculations are unchanged. Success returns the new update timestamp to the future UI phase; errors reject without changing local history.

## Offline Cancel, Batch 2: Detail action and local history

The existing Sale Order Detail Cancel button is enabled only when its SQLite detail read finds an active voucher and exactly one pending, never-attempted Create job. The same rule continues to govern Edit. The existing `VoucherCancellationSheet` asks for confirmation; Keep or dismissal makes no repository call. After confirmation, Detail refetches the scoped local row and job, passes their saved IDs and `updated_at` to Batch 1's repository method, and blocks duplicate submissions while the check and transaction run. Repository authorization, eligibility, and stale-version checks still decide the write. Offline mode makes no backend cancellation request.

On success, the sheet closes, the existing success toast appears, and the user remains on Detail as in Online cancellation. Scoped Offline detail, Daybook, Sale Order List, and Today's Transactions queries are invalidated and refreshed. The SQLite read mapper retains cancelled orders in lists, maps their detail status to `cancelled`, and disables Edit and Cancel. Daybook, Sale Order List, and Today's Transactions show Cancelled instead of Pending Sync. Offline Print / Export remains disabled. An error shows the existing toast and refreshes eligibility; the failed transaction leaves both stored records intact. The Online cancellation mutation, Tally checks, cache behavior, and print flow are unchanged.

The web references remain `frontend/src/pages/transactions/TransactionDetailPage.jsx`, `frontend/src/components/transactions/details/SaleOrderDetailView.jsx`, `frontend/src/hooks/mutations/useCancelSaleOrder.js`, `frontend/src/api/services/saleOrder.service.js`, and `backend/services/saleOrder.service.js`. Web cancellation updates an already-created server order; Native Offline cancellation keeps the unsent Create in local history with a cancelled outbox job. No sync worker, backend request, or Offline Print is part of this batch.

## Intentional differences from the web flow

The web screen sends its frozen payload immediately and keeps uncertain online submissions in its existing pending-submission system. Offline Save stores a frozen payload and pending create job in the existing encrypted per-user SQLite database. It displays `Number Pending` instead of the web number preview, and deliberately does not gate a Sale Order on available stock. Current Online transaction behavior is unchanged.

## Batch 2.1: Offline charge calculation parity

Online and Offline Sale Order drafts use the same GST-only additional-charge calculation. IGST or CGST/SGST is rounded by component to two decimal places, then the add/subtract sign is applied. Cess, additional cess and state cess amounts are zero and do not affect the charge or voucher total, although their rates may remain in the frozen snapshot. The same calculated offline draft values feed the preview, display snapshot, and frozen Create payload. That payload marks `creation_source: offline` and records `offline_created_at` once; an unattempted Offline Edit retains the original creation time. The backend reference is `backend/services/calculation.service.js` and the offline Create path in `backend/services/saleOrder.service.js`. Synchronization remains outside this phase.

## Batch 3B: Manual-review recovery

Manual Sync All verifies uncertain Sale Order Creates through the backend request-ID verification API. A `match` saves server identity, while a verified `not_found` allows one identical retry. Migration 14 adds `manual_review` to voucher and outbox status constraints and an outbox `error_details` field. A `conflict` or `unverifiable` response atomically preserves the frozen payload and request ID, records the verification response and time, and marks both rows for manual review. FIFO skips those rows so independent pending orders continue; later Sync All runs do not upload or verify them automatically. Authorization, network, and local commit failures still stop the run. This phase adds no UI or automatic sync trigger. Backend references: `backend/routes/saleOrder/saleOrderRoute.js`, `backend/controllers/saleOrderController.js`, and `backend/services/saleOrder.service.js`.

## Narration phase

Create and Edit show the Sale module's optional multiline Narration section near the bottom, with keyboard avoidance and scroll on focus. Redux holds the text while the draft is open; reopening the same Create draft keeps it, while changing company or voucher type resets it. Loading an Online or Offline order for Edit restores `narration`, defaulting old null/missing values to an empty input. There is no Narration validation or effect on calculations.

The Create and Update API bodies include Narration. Offline Save includes it in both `display_snapshot_json` and the frozen `payload_json` inside the existing SQLite voucher row; Offline Edit rebuilds that frozen body only while the job is pending and unattempted. Sync still sends the saved body unchanged. The backend maps optional Narration into the existing SaleOrder model field on Create and updates it only when the field is supplied on Edit. Nonempty Narration uses a `v3:` request fingerprint; empty or missing Narration retains the historical `v2:` hash, and unversioned legacy hashes keep their prior comparison. A changed Narration on a `v3:` Create request conflicts. Existing loading, submit success, retry, error, and manual review flows remain the same.

Web references: `frontend/src/pages/sales/SaleOrderCreatePage.jsx`, `frontend/src/api/services/saleOrder.service.js`, `backend/Model/SaleOrder.js`, `backend/services/saleOrderDocument.service.js`, and `backend/services/saleOrder.service.js`. The web Create form has no Narration field; the mobile field follows the native Sale form as requested.

Sale Order Detail shows a Narration card when the saved text is nonempty. It reads the same optional field from the Online order response or the Offline detail mapper, so older orders with null or missing Narration show no card. This follows native `sale-detail.tsx`; the web `frontend/src/components/transactions/details/SaleOrderDetailView.jsx` does not currently show Narration.

## Batch 4C.2: stable identity and revision history

New offline Create bodies include `offline_voucher_id` equal to the full SQLite
`local_id` UUID. The existing screen-local frozen attempt preserves this UUID,
the `request_id`, and the original JSON on identical save retries. Unattempted
offline edits rebuild the body using the same local ID and request ID. Older
frozen bodies are read and uploaded unchanged.

Migration 15 adds `offline_submission_revisions` and
`offline_submission_attempts`. It backfills one active revision per existing
voucher/outbox pair with the saved request ID, frozen payload, status, error,
attempt count, and timestamps. Existing attempts receive ordinal records with
estimated times because the old schema did not store each attempt time. New
attempts receive their exact committed claim time. A partial unique index
allows only one active revision per logical voucher. SQLite triggers keep the
active revision aligned with the existing queue during Create, unattempted Edit,
attempt claims, and status/error changes. The original voucher row and its
creation timestamp are untouched. The tables accept `sale_order`, `sale`, and
`receipt` types; only Sale Order uses the sync flow in this batch.

Uncertain Sale Order recovery calls `POST /api/sale-orders/reconcile` with the
saved request ID, optional offline voucher ID, and original frozen payload.
Only `matched` plus the original request ID, offline ID when present, offline
creation time, server ID, number, and sync time marks the voucher Synced.
`conflicting` and `unverifiable` move it to Manual Review. `not_found` retains
the existing single identical retry limit; it does not establish that another
request cannot still commit. A Create response with
`SALE_ORDER_OFFLINE_VOUCHER_CONFLICT` becomes Manual Review without another
submission. Failed Order correction and revision activation remain for 4C.3;
this batch adds no screen actions.

Backend references: `backend/Model/SaleOrder.js`,
`backend/services/saleOrder.service.js`,
`backend/controllers/saleOrderController.js`, and
`backend/routes/saleOrder/saleOrderRoute.js` in the web repository.

## Batch 4C.3: Failed revision correction service

This batch adds no buttons or screens. `correctFailedOfflineSaleOrder` is the
future UI entry point. It accepts an edited Redux Sale Order draft only after
the repository has confirmed that the current voucher is the latest active
`failed` revision with a failed Create job; syncing, uncertain, synced, manual
review, stale, and superseded revisions cannot enter the correction path.

The service first sends the exact old frozen payload, request ID, and stable
offline voucher ID to `POST /api/sale-orders/reconcile`. A validated `matched`
response marks the old revision Synced and blocks correction. `conflicting`,
`unverifiable`, malformed successful responses, and legacy attempted payloads
without the stable ID become Manual Review. Network and authentication errors
leave the Failed revision unchanged and block correction. A `not_found` can
create a new revision only for a stable-ID payload that is still locally
eligible; it is never presented as proof that the old request cannot still
commit.

For an eligible correction, the service generates a new request ID and outbox
ID, retains the existing `local_id`, `offline_voucher_id`, and original
`offline_created_at`, then rebuilds the Create payload with the normal offline
calculation helper. Migration 16 adds revision numbers and changes outbox
uniqueness to one active `create` job per voucher, retaining older jobs as
`superseded`. One SQLite transaction deactivates the prior failed revision,
supersedes its job, stores the new frozen payload and display snapshot, updates
the current voucher row, and inserts the new pending job. Optimistic timestamp,
request, payload, attempt-count, and active-revision checks reject stale
editors and concurrent correction or Sync All work. Sync All joins only the
active revision, so it cannot upload a superseded payload. A server
offline-voucher conflict still enters the existing reconciliation/Manual Review
path rather than spawning another revision.

The future 4C.4 UI must load the failed revision into a draft, call this
service only while online, display `synced` or `manual_review` as terminal
states, and refresh local voucher queries after `corrected`. It must not offer
the action for legacy attempted records or while synchronization is running.

## Batch 4C.4: Failed Order correction UI

Offline Sale Order Detail now displays the saved server rejection message for
a Failed order and offers **Edit & Correct** only when online. Synced,
Uncertain, and Manual Review rows remain protected. The existing Edit screen
has a correction mode: it reads the failed local revision through the online
authorization guard, hydrates the existing Redux Sale Order form, and uses the
normal online master selectors so a deleted or inactive customer, product, or
charge can be replaced. It keeps the saved price, tax, narration, and
calculation values until the user changes them.

**Save & Submit** calls `correctFailedOfflineSaleOrder` first; it never uses
the normal online Create request. On a new revision it then calls the existing
sync engine for that local ID only. If another pending order is ahead in FIFO,
the revised order remains Pending and the UI explains that Sync All will send
it later. It never uploads that earlier order as a side effect. All outcomes
invalidate local voucher, transaction-sync, and dashboard queries. A 400/422
server rejection now preserves the server message with the Failed outbox row,
so the Detail screen can show the actual reason during a later correction.

## F-003.2: Correction reachability

Failed-order correction uses the authenticated, company-scoped
`GET /api/system/reachability?cmp_id=...` endpoint only to establish whether
the backend can be reached. A `204` response is the only reachable result; no
response body is read or cached. The native Axios client supplies the current
authentication and each check has a five-second timeout. Concurrent checks for
the same company share one in-flight request so a NetInfo update, navigation,
and submit cannot start duplicate probes.

The correction detail action checks this endpoint before navigation. While the
existing correction form is open, NetInfo reports loss or return of internet
connectivity: loss disables Save & Submit without changing the Redux draft,
and restoration causes one fresh reachability check. The former 15-second
polling query is removed. Save & Submit still repeats this reachability check
and the existing authoritative customer validation before it can create a new
request ID, SQLite revision, or outbox job. Authentication/company-access
errors remain distinct from connectivity/backend failures; customer validation
continues to use the actual server master endpoint rather than query cache.

## Batch E2: structured Create errors

Sale Order sync now reads the finalized backend Create error envelope from
`code`, `category`, `submission_outcome`, and `message`. The backend references
are `backend/utils/saleOrderCreateError.js`,
`backend/controllers/saleOrderController.js`,
`backend/routes/saleOrder/saleOrderRoute.js`, and
`backend/services/saleOrder.service.js` in the web repository. Native no longer
uses a 400/422 status by itself as proof that the order can be edited.

A definite `user_correctable` rejection becomes Failed only when its code is
explicitly supported by the current editor: invalid editable values, or an
unavailable customer, product, charge, or series. Series errors therefore allow
selecting a replacement series. An unknown or unsupported `user_correctable`
code becomes Manual Review instead of Failed. Manual-review categories, invalid
metadata or identity, derived server values, and unknown codes never enter
correction. Historical Failed rows without the structured envelope keep their
stored status but receive the same conservative no-correction treatment. Detail
rechecks this rule before navigation, and the repository repeats it before
reconciliation or revision creation.

Manual-review rejections move directly to the existing Manual Review status.
Access and system-unavailable responses stop the run and retain the attempted
frozen request as Uncertain so it can be reconciled after login, administrator
action, or service restoration. Network errors, timeouts, every 5xx response,
and `unknown_outcome` also become Uncertain. Unknown 400/422 responses become
Manual Review. Unknown 404/409 responses and both stable identity conflict
codes become Uncertain first and use the existing reconciliation flow before
they can become Synced or Manual Review.

The normalized classification and safe server message are stored in the
existing `sync_outbox.error_details` field and copied to the active revision by
the existing trigger. No status, table, index, retry limit, request ID, frozen
payload, FIFO rule, or production sync restriction changes in this batch. The
following E3 batch adds durable event history without changing those rules.

## Batch E3: persistent sync event history

Migration 17 adds `offline_sync_error_events` to each encrypted per-user
database. Each append-only row references the existing logical voucher and,
when available, its submission revision and attempt. It stores a unique event
ID, a controlled event type, optional structured error code/category/outcome,
a safe customer-facing message, and a timestamp. Foreign keys reject orphaned
voucher, revision, and attempt associations. Update and delete triggers protect
the history from being rewritten. The migration creates no events for older
records and adds no index or new voucher status.

The repository appends events inside the same SQLite transaction as server
rejection, uncertain outcome, access/system failure, reconciliation result,
successful synchronization, and correction activation whenever those actions
also change persisted state. A safe standalone insert records a verification
failure when the order already remains Uncertain. Corrected revisions retain
the earlier revision's events and add `reconciliation_not_found` plus
`correction_saved` events for the old and new revisions. Screen reads never
write events, so refreshes cannot duplicate history.

The Sync screen still queries `offline_vouchers` and therefore shows exactly
one row per logical Sale Order. Offline Sale Order Detail reads the associated
events through the already-authorized user/company voucher row and displays
them newest first. Only stored safe messages are shown; response bodies,
diagnostics, and stack traces are not stored in the event message. Manual
Review remains read-only and directs the customer to support with the local
reference. Existing FIFO ordering, frozen payloads, request IDs, retry limits,
reconciliation rules, and production sync restriction are unchanged.

## F-005 and F-006: Confirmed correction feedback

After an immediate corrected-order sync attempt, the correction screen reads
the scoped SQLite voucher again before it shows feedback. It displays a saved
toast only when that read reports `synced`, which means the backend response
was validated and the local Synced transition completed. A persisted `pending`
status is described as queued because FIFO prevented immediate upload. A
persisted `failed` status is a rejection, `manual_review` is unsafe to verify,
and `uncertain`, `syncing`, or an unreadable local result is described as an
unknown submission result. Thus a lost response after a server commit remains
Uncertain until reconciliation authoritatively updates SQLite.

The UI invalidates offline voucher, transaction-sync, and today-transaction
queries only after this persisted-state read, before the toast and detail
navigation. The user-facing Daybook status-check action is labelled **Check
Order Status**; no reconciliation protocol or other button label changes.

## E4-F1: Reconciliation outcomes that require manual review

The manual Sync All screen verifies an Uncertain Sale Order with the frozen
`request_id`, payload, and `offline_voucher_id`. A malformed verification
response or a matched response without valid server identity now commits
Manual Review for the voucher and outbox together with one
`reconciliation_unverifiable` event. After the one permitted identical retry,
a verified `not_found` commits Manual Review with one
`reconciliation_not_found` event and sends no further Create request. A
verification network failure remains Uncertain. The commit preserves the
active revision, prior attempts, and earlier append-only events; a failed
SQLite transaction leaves all three unchanged. Subsequent Sync All runs skip
Manual Review, and the UI receives a Manual Review progress event only after
the commit succeeds. The Sync screen and detail screen read that persisted
status and the safe event message. The existing retry limit, FIFO order,
idempotency identity, and development-only sync restriction remain in force.

Web references: `frontend/src/api/services/saleOrder.service.js`,
`frontend/src/hooks/mutations/useCreateSaleOrder.js`,
`frontend/src/pages/sales/SaleOrderCreatePage.jsx`, and
`frontend/src/pages/sales/SALE_ORDER_FRONTEND_FLOW.md` for Create payload and
submission behavior; `backend/routes/saleOrder/saleOrderRoute.js`,
`backend/controllers/saleOrderController.js`, and
`backend/services/saleOrder.service.js` for verification outcomes. The web UI
does not own this SQLite reconciliation flow, so its mobile status and event
handling are intentionally native-specific.

## E4-F2: Safe HTTP 401 sync recovery

The Axios interceptor claims one automatic logout per authentication session.
It invalidates the session generation and clears in-memory authentication as
soon as the 401 arrives. An active Sale Order sync holds a short cleanup lease,
so Axios can reject to its catch handler while logout waits to close SQLite
and remove stored credentials. Ordinary SQLite reads are denied after Redux
authentication is cleared; only the scoped sync recovery and event writes can
use the still-authenticated connection during that lease. The lease ends in
the sync service's `finally` block, including when recovery fails. Concurrent
401 responses cannot start another logout. Manual logout uses the same wait;
company changes during a claimed Create cannot commit a Synced result for the
old context.

For a Create 401, the repository atomically changes voucher and outbox from
Syncing to Uncertain and appends an `access_failure` E3 event, retaining safe
structured error metadata. A 401 during verification leaves the already
Uncertain rows unchanged and appends the access event. If SQLite cleanup is
interrupted, the committed Syncing claim remains; after reauthentication the
next manual run converts it to Uncertain and verifies the frozen request
before any retry. Only verified `not_found` permits the one identical retry.
The frozen IDs, payload, revision, FIFO order, attempt cap, and development-only
upload restriction are unchanged.

Web references remain `frontend/src/api/services/saleOrder.service.js` and
`frontend/src/hooks/mutations/useCreateSaleOrder.js` for the Create request,
plus `backend/routes/saleOrder/saleOrderRoute.js`,
`backend/controllers/saleOrderController.js`, and
`backend/services/saleOrder.service.js` for request-ID verification. The
Axios, SQLite, and logout coordination is specific to Native.

Transaction Sync now replaces its logged-out transaction view with a Session
expired card and a direct Login action. It does not render prior-user counts or
local references once authentication is revoked. When a manual run returns an
access change after the 401 interceptor has cleared authentication, the screen
shows a sign-in toast; an authenticated user still sees distinct company-access
guidance. Saved offline orders, cleanup timing, and recovery state are unchanged.

Manual Review rows in Sale Order Sync now open the existing local Detail route.
Detail shows the Manual Review status, the safe reason already used by the Sync
list, the saved order snapshot, and every E3 event in newest-first order. Edit,
Edit & Correct, Cancel, Print, and retry remain unavailable under their existing
eligibility guards. Navigation and read-only display do not change FIFO,
reconciliation, request identity, SQLite rows, or event history. The web
`frontend/src/components/transactions/details/SaleOrderDetailView.jsx` remains
a detail-layout reference; Manual Review of a local offline order is Native-only.

## E4-F3: Failed correction series and charges

The correction loader reads the structured error code from the active Failed
revision. For `SALE_ORDER_SERIES_UNAVAILABLE`, the saved series stays visible
and the existing series selector becomes editable. Its online query is scoped
to the selected company and `saleOrder` voucher type. The form never selects a
replacement automatically. Save & Submit remains blocked until the user picks
a series that is present in the latest server response.

Saved additional charges remain in the Redux correction draft even when their
masters are absent. The charge sheet shows each missing selection as
**Unavailable**, including multiple missing charges, with an explicit Remove
action. Current masters remain available in the same picker. Removing or
replacing a charge updates the draft through the existing reducer, which
recalculates charge taxes, net impact, and final amount. A removed charge is
therefore absent from the corrected Create payload. Before reconciliation, the
screen refetches both series and charge masters and rejects stale or unavailable
selections; no new request ID or revision exists until these checks pass.

After verified `not_found`, correction still creates one new request ID and
one active revision while preserving the logical voucher ID,
`offline_voucher_id`, original `offline_created_at`, superseded revisions,
FIFO order, and idempotency rules. Online Sale Order Edit keeps its locked
series and existing update behavior. Web references:
`frontend/src/components/TransactionHeader.jsx`,
`frontend/src/components/VoucherSeriesModal.jsx`,
`frontend/src/components/sales/create/AdditionalChargesSection.jsx`,
`frontend/src/pages/sales/SaleOrderEditPage.jsx`, and
`frontend/src/api/services/saleOrder.service.js`.

## E4-F4: Failed correction products

When correction loads, each saved product identity is checked through a fresh
company-scoped Product detail request. This intentionally does not use the
cached or paginated Product list: the backend accepts supported manual, Tally,
and legacy Product sources for an offline Sale Order and does not require a
stock row. A missing identity, cross-company result, deleted record, or
inactive record is marked **Product no longer available** on its saved order
line. Multiple unavailable lines remain visible and can be removed; the normal
online Product selector can add a valid replacement. Nothing is removed or
replaced automatically.

Save & Submit repeats a direct detail request for every distinct selected
product before reconciliation starts. It lists every unavailable item and
blocks submission while any remain. A network or server failure also blocks
submission and leaves the Redux draft and existing Failed SQLite revision
unchanged. Product validation therefore finishes before correction can create
a request ID, submission revision, or outbox Create job.

After validation succeeds, the existing correction service still performs
verification and only a verified `not_found` activates one new revision. The
logical local ID, `offline_voucher_id`, original `offline_created_at`, prior
revisions, FIFO position, and idempotency behavior are unchanged. The optional
unavailable-product props default to empty, so normal online Sale Order Create
and Edit keep their existing behavior.

Backend references: `backend/controllers/productController.js` for the
company-scoped Product detail contract and deleted-product filtering, and
`backend/services/saleOrder.service.js` for offline Product identity,
company, frozen-tax, and imported-source acceptance rules. Web UI references
remain `frontend/src/pages/sales/SaleOrderEditPage.jsx` and
`frontend/src/api/services/saleOrder.service.js`; the persisted Failed-order
correction workflow is Native-specific.

## Failed order issue visibility

After a definite, correctable Failed result, Native checks the saved customer,
each distinct saved Product, current additional-charge masters, and the saved
voucher series. The existing customer and Product detail checks, charge matching
rule, and Sale Order series API are reused. A complete check produces one issue
per affected customer, Product, charge, or series and stores a last-verified
time. A failed check leaves the previous verified result intact and marks it as
possibly outdated. These checks never create E3 events or change the original
backend rejection in `sync_outbox.error_details`; Sync History remains separate
and immutable. Only Failed orders that pass the existing `canCorrect` guard
show actionable issues. Uncertain and Manual Review keep their own guidance.

The issue snapshot uses AsyncStorage with a user, company, and local-order key
plus the active request ID. It contains only issue descriptions and the check
time, not a Redux draft or server master list. Sync reads snapshots in one
batch without network calls per rendered row. Detail checks saved values again
when online and shows every issue in the shared card. Edit uses the same issue
builder against its live Redux draft so the count responds to changes; unsaved
form changes never write a snapshot. Save & Submit retains its fresh validation,
and a successful correction clears the old snapshot. The active request ID
also prevents an old snapshot from appearing on a new revision. No SQLite
migration, request-ID, revision, FIFO, idempotency, or production upload-rule
change was needed.

Web references: `frontend/src/pages/sales/SaleOrderEditPage.jsx`,
`frontend/src/components/transactions/details/SaleOrderDetailView.jsx`,
`frontend/src/api/services/saleOrder.service.js`,
`frontend/src/store/slices/transactionSlice.js`, and
`backend/services/saleOrder.service.js`. The issue snapshot, local Sync list,
and correction flow are Native-specific. The web Update path is unchanged.

Edit & Correct now marks unavailable customer, series, product, and charge
selections with a compact badge inside their normal white or neutral cards.
The Issues to fix card remains the single place for correction instructions.
The selector actions, disabled states, draft validation, and Save & Submit
checks are unchanged.
