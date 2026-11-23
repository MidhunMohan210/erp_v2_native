# Sale Order Creation and Edit Flow

## Implementation status

Phase 14 is complete. The native flow currently supports:

The approved initial-screen UI phase presents voucher details, customer,
products, optional details and summary in that order. It follows the Home
screen's white surfaces, soft blue brand accents, rounded cards and restrained
shadows. The create action remains in the scrollable summary; no sticky action
bar was added. The phase changes presentation only. Product staging, price
level repricing, Redux, React Query, GST, validation, payloads and navigation
remain unchanged. The same shared visual components also appear on Sale Order
Edit; the Daybook date selector keeps its original default appearance because
the compact voucher date row is an explicit visual variant.
The voucher Date, Series and Customer icons use teal, indigo and warm-yellow
accents respectively, echoing the Home screen's varied utility-icon colors.
The optional Despatch and Additional Charges icons use amber and emerald.
Charge rows in the shared sheet show only their saved or master IGST percentage
as `Tax: …%`; CGST, SGST, cess and HSN are omitted from that subtitle without
changing the stored rates or calculations.
The Sale Order detail screen shares its voucher header, section cards, metric
tiles, detail rows and product-card layout with Sale detail through
`VoucherDetailUI`. It keeps the order-only converted status and detailed
additional-charge tax breakdown in its existing screen. The web detail view
remains the content and action reference; this phase changes native
presentation only.

1. Opening Create Order from the home screen
2. Fetching sale-order voucher series for the selected company
3. Choosing the API default or first available series
4. Displaying the next voucher-number preview
5. Changing the series in a reusable selection modal
6. Keeping the confirmed voucher context and series in Redux during the current
   app session
7. Clearing the unfinished Redux state when the user leaves the screen
8. Displaying a reusable transaction-date selector initialized to today
9. Updating the transaction date in Redux with the native date picker
10. Searching and paging through customers in a reusable selection modal
11. Loading the full customer record before confirming the selection
12. Showing the confirmed customer's contact, address, GST and outstanding
    details
13. Deriving the sale-order tax type from the company and customer states
14. Opening a sale-order-specific despatch details modal
15. Editing challan, container, transport, destination, vehicle, order and
    payment/delivery terms in a temporary form
16. Saving confirmed despatch details to the active Redux draft
17. Searching and paging through products after a customer is selected
18. Searching and selecting from a scalable price-level list, then re-pricing
    existing lines after confirmation
19. Loading full product tax and pricing data before adding a new line
20. Resolving the initial rate from price level, customer LSP, global LSP or a
    manual zero fallback
21. Incrementing duplicate products instead of creating duplicate lines
22. Editing quantities, rate, tax-inclusive mode, discount and description
23. Recalculating staged line amounts and total previews locally
24. Filtering paginated products by brand, category and dependent subcategory
25. Incrementing, decrementing and editing added lines without leaving product
    selection
26. Previewing each added line total and the current order item total while
    browsing products
27. Committing the complete staged product basket and selected price level to
    Redux only when Continue is pressed
28. Loading company-scoped additional-charge masters after items exist
29. Selecting charge snapshots and editing add/subtract amounts in a temporary
    mobile sheet
30. Applying the customer tax type to each selected charge and calculating its
    signed impact from monetary components rounded to two decimals
31. Saving selected charges to Redux and combining their net impact with the
    item total
32. Reviewing subtotal, discount, taxable amount, tax, additional charges and
    final amount in a presentational mobile summary
33. Validating the required company, date, series, customer and item context
34. Building the complete backend-compatible sale-order request payload
35. Submitting the order while the backend atomically issues its final voucher
    number
36. Retaining the draft after failure or clearing it after success
37. Opening the newly created order's detailed mobile view
38. Opening existing sale orders from the voucher list or Daybook
39. Reviewing frozen customer, product, tax, charge, total and despatch
    snapshots from the backend sale-order document
40. Opening an existing `open` sale order in a dedicated mobile editor
41. Hydrating the Redux draft from the saved snake-case backend document
42. Keeping the saved voucher series, voucher number and customer locked
43. Editing the date, despatch details, products, item values and additional
    charges with the existing creation components
44. Preserving saved line-item IDs in the update payload
45. Updating through the existing backend endpoint and returning to refreshed
    sale-order details
46. Rejecting edit access for converted and cancelled sale orders
47. Showing Edit, Cancel and Print together in the sale-order action row
48. Confirming cancellation in a reusable voucher cancellation sheet
49. Soft-cancelling through the existing backend status-transition endpoint
50. Replacing the detail cache with the cancelled server document
51. Refreshing sale-order lists and Daybook after cancellation
52. Showing backend cancellation errors without changing the local status

## Web application references

The current native flow was checked against:

* `frontend/src/pages/sales/SaleOrderCreatePage.jsx`
  * Composes the complete sale-order creation screen.
* `frontend/src/components/TransactionHeader.jsx`
  * Fetches the series, chooses the default and displays the number preview.
* `frontend/src/components/VoucherSeriesModal.jsx`
  * Keeps a temporary selection and confirms it with a Select action.
* `frontend/src/components/sales/create/PartySection.jsx`
  * Defines the required customer section and selected-customer details.
* `frontend/src/components/PartySelectSheet.jsx`
  * Loads the full customer document and resolves the tax type on selection.
* `frontend/src/components/partyList.jsx`
  * Provides debounced search, paginated results and list states.
* `frontend/src/hooks/queries/partyQueries.js`
  * Defines customer list and detail query behavior and cache times.
* `frontend/src/api/services/party.service.js`
  * Defines the customer list and customer-detail API calls.
* `frontend/src/utils/salesCalculation.js`
  * Defines the company-state versus customer-state tax rule.
* `frontend/src/components/sales/create/DetailsSection.jsx`
  * Defines the despatch summary and opens the details editor.
* `frontend/src/components/DespatchDetailsSheet.jsx`
  * Defines all eight fields and confirms local form state only on Save.
* `frontend/src/pages/sales/ProductSelectPage.jsx`
  * Defines product lookup, full-detail loading, price-level selection, initial
    rate priority, duplicate quantity behavior and temporary product filters.
* `frontend/src/components/sales/create/ItemsSection.jsx`
  * Defines the item summary, quantity controls and edit entry points.
* `frontend/src/components/sales/ItemEditSheet.jsx`
  * Defines editable item fields and the live calculation preview.
* `frontend/src/components/sales/create/AdditionalChargesSection.jsx`
  * Defines master selection, temporary edits, add/subtract choices and Save.
* `frontend/src/components/sales/create/SummarySection.jsx`
  * Defines the final review rows and confirms that the summary reads
    reducer-calculated totals instead of calculating inside the component.
* `frontend/src/api/services/saleOrder.service.js`
  * Defines item, charge, despatch, price-level and totals payload mapping.
* `frontend/src/hooks/mutations/useCreateSaleOrder.js`
  * Defines submission cache invalidation and success/error behavior.
* `frontend/src/pages/sales/SaleOrderEditPage.jsx`
  * Defines edit loading, one-time draft hydration, locked customer/series,
    open-status protection and the update screen composition.
* `frontend/src/hooks/mutations/useUpdateSaleOrder.js`
  * Defines update cache invalidation, draft cleanup, errors and success
    navigation.
* `frontend/src/store/slices/transactionSlice.js`
  * Defines saved-document-to-edit-draft mapping for party, items, charges,
    despatch details, voucher identity and totals.
* `frontend/src/pages/transactions/TransactionDetailPage.jsx`
  * Defines detail loading, access errors and sale-order routing.
* `frontend/src/components/transactions/details/SaleOrderDetailView.jsx`
  * Defines the saved sale-order sections, open-status action guard and
    cancellation confirmation entry point.
* `frontend/src/components/transactions/details/CancelVoucherDialog.jsx`
  * Defines the reusable confirmation interaction and pending-state protection.
* `frontend/src/hooks/mutations/useCancelSaleOrder.js`
  * Defines cancellation cache updates, list invalidation and success/error
    feedback.
* `frontend/src/hooks/queries/saleOrderQueries.js`
  * Defines the company-scoped sale-order detail query.
* `frontend/src/api/services/saleOrder.service.js`
  * Defines `PUT /sale-orders/{saleOrderId}/cancel`.
* `frontend/src/hooks/queries/additionalChargeQueries.js`
  * Defines the company-scoped additional-charge server query.
* `frontend/src/api/services/additionalCharge.service.js`
  * Defines `GET /api/additional-charges`.
* `backend/controllers/additionalChargeController.js`
  * Confirms company scoping and the returned charge-master fields.
* `backend/services/saleOrder.service.js`
  * Confirms transactional creation and server-issued voucher identity.
* `backend/services/saleOrderDocument.service.js`
  * Confirms payload normalization and server-side total recalculation.
  * Defines mutable update fields and saved line-ID preservation.
* `backend/services/saleOrder.service.js`
  * Enforces scoped access, editable-status validation and the transactional
    `open` to `cancelled` status change.
* `backend/routes/saleOrder/saleOrderRoute.js`
  * Confirms that cancellation is a soft-cancel PUT route rather than deletion.
* `backend/controllers/saleOrderController.js`
  * Confirms company context comes from protected request middleware and that
    the updated sale-order document is returned.
* `backend/tests/sale_order/saleOrder.route.test.js`
  * Confirms open orders can be cancelled while converted and already-cancelled
    orders are rejected.
* `frontend/src/hooks/queries/productQueries.js`
  * Defines paginated products, filter-master lists and price-level server-state
    queries.
* `frontend/src/api/services/product.service.js`
  * Defines product detail, filter-master, price-level, party-LSP and global-LSP
    APIs.
* `frontend/src/utils/salesCalculation.js`
  * Defines item tax, discount, cess and totals calculations.
* `backend/services/calculation.service.js`
  * Defines the authoritative Sale Order monetary rounding and reconciliation rules.
* `frontend/src/hooks/queries/voucherSeriesQueries.js`
  * Loads voucher series by company and voucher type.
* `frontend/src/store/slices/transactionSlice.js`
  * Holds the web sale-order draft, despatch defaults and update action.
* `backend/Model/SaleOrder.js`
  * Confirms that all eight saved despatch fields are optional strings.
* `backend/services/saleOrderDocument.service.js`
  * Maps the camel-case draft fields to the backend snake-case document.
* `frontend/src/utils/transactionStorage.js`
  * Defines the web sale-order storage cleanup used when leaving the flow.
* `frontend/src/components/Layout/HomeLayout.jsx`
  * Resets the web Redux sale-order state when navigation leaves the sale-order
    context.

## Native navigation flow

```text
Home
└── Create Order
    └── SaleOrderCreateScreen
        ├── VoucherCreateHeader
        │   ├── TransactionDateSelector
        │   ├── VoucherSeriesSelector
        │   └── VoucherSeriesModal
        ├── VoucherPartySelector
        ├── VoucherPartyModal
        ├── SaleOrderItemsSection
        │   └── RemoveItemConfirmationSheet
        ├── DespatchDetailsSection
        ├── SaleOrderDespatchModal
        ├── AdditionalChargesSection
        ├── SaleOrderSummarySection
        ├── ProductSelectionModal
        │   ├── ProductFilterModal
        │   ├── PriceLevelSelectionModal
        │   └── RepriceConfirmationSheet
        └── SaleOrderItemEditModal
```

The native entry route is `/sale-order-create`.

The native edit entry route is `/sale-order-edit?id={saleOrderId}`. The detail
screen groups Edit, Cancel and Print / Export in one action row. Edit and Cancel
are enabled only while the order status is `open`.

### Edit customer-change tax behaviour

An open Sale Order can select a different customer while editing. The screen
keeps all rows, quantities, units, rates, discounts, price-level selections,
and despatch data in the Redux edit draft. It derives the next tax type by
trimming and case-normalizing the company and customer state: matching
non-empty states use `cgst_sgst`; every other combination uses `igst`.

`loadSaleOrderForEdit` treats each saved item `tax_rate` as the historical
transaction snapshot, and derives both possible rate splits from it (IGST is
the full rate; CGST and SGST are one half each). Saved additional-charge rates
are treated the same way using their total saved GST rate. `setVoucherParty`
then recalculates every line, charge, and summary total for the chosen mode,
clearing inactive monetary GST buckets. No Product or additional-charge master
is read during this recalculation, so changing a party does not reprice a row
or replace an existing transaction's saved tax rate. Products and charges added
after hydration continue to use the current master values through their normal
selection flows.

The backend remains authoritative during update. Its Sale Order service loads
the selected Party and Company inside the update transaction, derives the GST
mode from normalized state values, and replaces `party_id` plus the complete
party snapshot. Existing item and charge rows are recognized by their saved
document-row `_id` and receive their persisted GST, cess and additional-cess
rates. Rows without a saved item ID, and charges whose `_id` is their master
ID, are new edit rows and receive current master tax. The document mapper then
rebuilds every item/charge monetary field and all totals instead of accepting
frontend-calculated values. Relevant web references are
`backend/services/saleOrder.service.js`,
`backend/services/saleOrderDocument.service.js`, and
`backend/tests/sale_order/saleOrder.route.test.js`.

## Shared native components

The following components are reusable by future voucher screens:

* `VoucherSeriesSelector`
  * Displays the confirmed series and next-number preview.
* `VoucherSeriesModal`
  * Allows a temporary choice, Cancel and Select.
* `VoucherPartySelector`
  * Displays the confirmed customer and the details needed while creating a
    voucher.
* `VoucherPartyModal`
  * Provides debounced search, pagination, loading, empty and error states, and
    loads the complete customer before confirmation.
* `VoucherCreateHeader`
  * Provides the shared voucher title, description and date/series layout.
* `TransactionDateSelector`
  * Displays the current date and opens the platform date picker.
* `VoucherLoadingState`
  * Displays section-level loading feedback.
* `VoucherErrorState`
  * Displays an error and Retry action.
* `VoucherEmptyState`
  * Displays missing-company or no-data messages.
* `VoucherCancellationSheet`
  * Confirms a soft status change, blocks repeated taps while pending and can be
    reused by future voucher detail screens.

The sale-order screen remains responsible for fetching its data and deciding
which state component to render. This keeps the reusable UI independent from
React Query and from sale-order-specific state management.

## Sale-order-specific native components

* `DespatchDetailsSection`
  * Shows whether details exist and previews up to two useful references.
* `SaleOrderDespatchModal`
  * Edits the eight sale-order despatch fields in local state and commits the
    complete object only when Save is pressed.
* `SaleOrderItemsSection`
  * Displays the first three confirmed lines, quantity controls and the current
    item total. Its Show all products action opens the complete list in a
    mobile sheet while reusing the same product-row UI. Edit and Remove actions
    are available from both locations.
* `RemoveItemConfirmationSheet`
  * Protects the active draft from accidental item removal. Confirmation
    removes the selected Redux draft item and recalculates item totals.
* `AdditionalChargesSection`
  * Loads company charge masters with React Query, keeps sheet edits temporary
    until Save and displays the saved net impact on the create screen. Its
    interactive selection accents use the app's primary `#134074` brand color.
* `SaleOrderSummarySection`
  * Presents the final calculated totals from Redux. It performs no business
    calculations and does not expose submission during Phase 10.
* `ProductSelectionModal`
  * Owns product search, pagination, price-level selection and asynchronous
    rate resolution before a line is added. Added products expose inline
    quantity controls, edit access, line totals and an order-total preview. Its
    staged basket is copied to Redux only through the header Continue action.
* `ProductFilterModal`
  * Keeps brand, category and subcategory edits temporary until Apply. Changing
    category clears the draft subcategory because it may no longer be valid.
* `PriceLevelSelectionModal`
  * Presents default pricing and every configured price level in a searchable,
    vertical list that remains usable when a company has many price levels.
* `RepriceConfirmationSheet`
  * Replaces the platform alert with a mobile sheet-style confirmation before
    an existing staged basket is re-priced.
* `SaleOrderItemEditModal`
  * Keeps temporary edits local, previews calculations and explicitly saves or
    removes the line. Changing actual quantity also updates billed quantity;
    changing billed quantity does not update actual quantity.

## Current state ownership

Redux now owns the confirmed voucher draft:

```ts
type VoucherDraftState = {
  voucherType: VoucherType | null;
  companyId: string;
  editingVoucherId: string | null;
  transactionDate: string;
  selectedSeries: VoucherSeriesItem | null;
  selectedParty: Party | null;
  taxType: "igst" | "cgst_sgst";
  despatchDetails: SaleOrderDespatchDetails;
  selectedPriceLevel: PriceLevel | null;
  items: SaleOrderItem[];
  itemTotals: SaleOrderItemTotals;
  additionalCharges: SaleOrderAdditionalCharge[];
  additionalChargeTotals: SaleOrderAdditionalChargeTotals;
};
```

The draft provides these actions:

* `startVoucherDraft`
  * Starts a clean draft when company or voucher type changes.
  * Keeps the existing draft when reopening the same context.
  * Does not reuse an edit draft as a new creation draft.
* `loadSaleOrderForEdit`
  * Converts the saved backend document into the existing mobile draft shape.
  * Records the edited voucher ID so another order cannot reuse the draft.
* `setVoucherDate`
  * Updates the transaction date when the reusable date selector confirms a
    new value.
* `setVoucherSeries`
  * Stores or clears the confirmed series.
* `setVoucherParty`
  * Stores the confirmed full customer and its derived sale-order tax type in
    one Redux action.
* `setVoucherDespatchDetails`
  * Replaces the confirmed details object after the modal Save action.
* `setVoucherPriceLevel`
  * Stores the selected level, re-prices every line and recalculates totals.
* `setVoucherAdditionalCharges`
  * Stores selected charge snapshots and recalculates charge and combined
    totals.
* `addVoucherItem`
  * Adds a calculated line or increments matching product quantities.
* `updateVoucherItem`
  * Replaces and recalculates a line; removes it when both quantities are zero.
* `removeVoucherItem`
  * Removes a line and recalculates core item totals.
* `resetVoucherDraft`
  * Clears the active draft when the user leaves the screen, company context is
    removed, app state is reset or the user logs out.

`isSeriesModalOpen` remains in `SaleOrderCreateScreen`. The modal's
`pendingSeriesId` also remains local to the modal. Pressing Cancel discards the
temporary selection, while pressing Select dispatches `setVoucherSeries`.

Customer search text, modal visibility and the ID currently loading remain
local UI state. React Query owns the paginated customer results and full-detail
cache. Redux owns only the confirmed customer used by the active sale order.

The despatch modal also owns a temporary copy of the details form. Opening the
modal refreshes that copy from Redux. Cancel, backdrop close and the platform
back action discard temporary edits. Save commits all eight fields together.

## Sale-order details rules

1. All despatch fields are optional, matching the web form and backend schema.
2. A company is required before the details section can be opened.
3. Redux stores camel-case UI fields; the future submission payload will pass
   this object to the existing backend mapper.
4. Changing company or voucher type resets every field to an empty string.
5. The summary detects any of the eight fields, while its compact preview shows
   at most two transport/reference values.
6. No API call is made while editing because these values belong to the local
   unfinished voucher draft.

## Product and item APIs

```text
GET /api/product?page={page}&limit=20&cmp_id={companyId}&search={search}
GET /api/product/{productId}
GET /api/price-levels?cmp_id={companyId}
GET /api/pricing/lsp?partyId={partyId}&productId={productId}
GET /api/pricing/lsp/global?productId={productId}
GET /api/additional-charges?cmp_id={companyId}
```

## Sale-order edit API

```text
GET /api/sale-orders/{saleOrderId}?cmpId={companyId}
PUT /api/sale-orders/{saleOrderId}
```

The GET response remains React Query server state. `loadSaleOrderForEdit`
creates an editable Redux snapshot only after the document is available. The
PUT payload reuses the creation mapper, includes saved item subdocument IDs,
and submits the existing series and customer identities without allowing those
locked values to change in the UI. The backend applies only mutable fields,
recalculates totals, enforces company/user scope and rejects non-editable
statuses.

## Sale-order cancellation API

```text
PUT /api/sale-orders/{saleOrderId}/cancel
body: { cmp_id: companyId }
```

Cancellation is a soft status transition and never deletes the sale-order
document. The authenticated backend middleware resolves and validates company
access, while the service allows only `open` orders to become `cancelled`.
The returned updated document replaces the company-scoped React Query detail
cache. Sale-order list and Daybook caches are then invalidated so every visible
status is refreshed.

React Query owns paginated products, product-detail cache, price levels and
additional-charge masters. Redux stores only selected product and charge
snapshots; it does not copy complete server lists.

While the product selector is open, a local staged basket owns additions,
quantity changes, removals, edits and price-level re-pricing. Continue replaces
the confirmed Redux item list with that staged basket. Closing the selector
discards it, so reopening starts again from the last confirmed Redux items.

## Product-selection and pricing rules

1. Product selection is disabled until a customer has been confirmed.
2. Search is trimmed, debounced by 500 milliseconds and loaded 20 rows at a
   time.
3. A new product loads its full detail before tax and pricing fields are used.
4. Initial rate priority matches the web flow:
   * selected price-level rate, including zero when the mapping is missing;
   * customer-specific last-sale price when greater than zero;
   * global last-sale price when greater than zero;
   * manual zero fallback.
5. Adding an existing staged product increments actual and billed quantity
   instead of adding a duplicate line.
6. Changing price level while lines exist requires confirmation. Every line is
   re-priced; missing mappings become zero. The confirmation uses the native
   dialog-sheet layout instead of the platform alert.
7. Clearing a price level resets rates that came from a price level to zero so
   stale level pricing is not retained.
8. Product and price-level changes remain local until Continue. The close and
   platform-back actions discard unconfirmed changes.

## Item calculations

For every confirmed line:

1. `lineTotal = rate × billedQty`.
2. A tax-inclusive rate is reduced by the applicable GST percentage before
   discount.
3. Percentage or amount discount is clamped between zero and base price.
4. IGST applies for `igst`; CGST and SGST apply for `cgst_sgst`.
5. Percentage cess applies to taxable value.
6. Additional cess is a per-billed-unit amount.
7. Line total is taxable value plus GST and cess amounts.
8. Decimal arithmetic retains precision until line base, discount, GST and cess
   components are finalized at two decimals. Totals sum those rounded components.

Actual quantity is the source quantity while editing a line: changing it also
copies the value to billed quantity. Billed quantity may then be changed
independently and does not write back to actual quantity. All monetary
calculations continue to use billed quantity.

The item calculation preview shows the applicable GST and percentage cess rates
in their row titles. Additional cess is shown separately with its per-unit rate
because it is not percentage-based.

Presentation formats rates, percentages and calculated amounts to two decimal
places. Editable rate and quantity inputs retain their entered precision.
Native previews use `src/utils/saleOrderFinancial.ts`; the backend recalculates
the submitted values and remains authoritative.

Redux recalculates every line, selected charge and combined total whenever the
customer tax type, price level, quantity, rate, discount, tax-inclusive mode,
line list or saved charges change.

## Additional-charge rules

1. At least one item is required before the additional-charge sheet opens.
2. Masters are fetched by company and remain in React Query.
3. Selecting a master creates a transaction snapshot with its name, HSN and tax
   rates; amount and add/subtract action remain local until Save charges.
4. IGST is calculated for `igst`; CGST and SGST are calculated for
   `cgst_sgst`.
5. Online and offline Sale Orders include only IGST or CGST/SGST in an
   additional charge's final impact. Cess, additional cess and state cess
   rates may remain in the charge snapshot, but their calculated amounts are
   zero and do not affect the voucher total. The backend uses current master
   GST rates for online orders and the saved GST snapshot for offline orders.
6. Subtract rows contribute a negative final impact, including their applicable
   GST.
7. Charge value and tax components are rounded separately to two decimals;
   subtract rows store signed tax and final amounts.
8. `finalAmount = itemTotal + totalAdditionalCharge`.
9. Changing company or voucher type clears selected charge snapshots. Changing
   the customer tax type recalculates saved charges.
10. Save charges removes selected rows whose amount is blank. An explicitly
    entered zero remains valid because it is an entered amount.

## Customer-selection rules

1. The customer query runs only while the modal is open and a company exists.
2. Search text is trimmed and debounced by 500 milliseconds before querying.
3. Results load 20 at a time and request the next page near the list end.
4. Selecting a row fetches the complete customer document before Redux is
   updated.
5. Outstanding balance and classification fall back to the selected list row
   when the detail response omits them.
6. The modal stays open and displays an error if full-detail loading fails.
7. Changing company or voucher type clears the confirmed customer with the
   rest of the incompatible draft.

The native list uses the same unfiltered party lookup as the current web
sale-order selector. A future product decision can restrict it to a particular
party type without changing the shared modal structure.

## Sale-order tax-type rule

The company state and confirmed customer state decide the later item tax mode:

* Matching non-empty states use `cgst_sgst`.
* Different states use `igst`.
* A missing company or customer state safely falls back to `igst`.

Customer selection owns this business decision. Phase 9 recalculates existing
items and saved additional charges when the customer changes the applicable tax
type.

During creation, `setVoucherParty` retains the in-memory item and
additional-charge tax configuration and recalculates only derived GST values.
It does not reset the cart, price level, rate, quantity, discount or selected
unit. The Sale Order create API independently derives the same mode from the
Company and validated Party, resolves current Product master GST/cess rates for
new transaction rows, resolves additional-charge masters, and rebuilds all
monetary values before saving. Client tax rates, tax amounts and totals are
previews only.

The date selector also keeps temporary presentation state locally. On iOS, a
pending date is committed only when the user presses Select. On Android, the
native picker commits the date when its Set action is confirmed.

## Transaction-date rules

1. A new sale order starts with the device's current local date.
2. Redux owns the confirmed date as a `YYYY-MM-DD` string.
3. Cancelling the native picker does not change Redux.
4. The selector is disabled until a company is selected.
5. Date selection does not refetch voucher series because the current series API
   is scoped by company and voucher type, not date.

## Voucher-series API and React Query

The native query uses:

```text
GET /api/voucher-series/{companyId}?voucherType=saleOrder&restrict=true
```

React Query owns the response, loading state, error state, cache and retry.
The complete series list is not copied into component state.

## Series-selection rules

After the latest API response is available:

1. Keep the existing selected ID if it still exists in the response.
2. Otherwise choose a series marked `currentlySelected` or `isDefault`.
3. Otherwise choose the first returned series.
4. If no series exists, show the empty state.

The displayed number is formatted from prefix, padded `currentNumber` and
suffix. It is a preview only. The mobile application does not increment or
reserve it; the backend will issue the final number during submission.

## Validation and permissions

Implemented validation in Phase 2:

* A selected company is required before the query runs.
* A series must exist before the selector and modal are rendered.
* A previously selected ID must still exist in the latest API response.

Implemented date protection in Phase 5:

* The UI produces a valid calendar date rather than accepting free-form text.
* Date formatting uses local calendar parts to avoid UTC timezone shifting.

Implemented customer protection in Phase 6:

* A company is required before the customer selector is enabled.
* The selected list row is enriched from the customer-detail API before it is
  confirmed.
* A failed detail request does not replace the existing confirmed customer.

Implemented details protection in Phase 7:

* Temporary modal edits do not update Redux until Save is pressed.
* Cancelling or closing the modal restores the last confirmed values next time.
* The field union prevents code from updating unsupported despatch properties.

Implemented item protection in Phase 8:

* A customer is required before products can be selected.
* Product details must load successfully before a new line is confirmed.
* Failed detail or pricing requests keep the existing draft and show an error.
* Price-level changes with existing lines require confirmation.
* Removing or zeroing a staged line recalculates the modal previews immediately
  without mutating Redux before Continue.
* The create screen renders at most three product rows. Show all products opens
  every confirmed row in a sheet. Editing temporarily hides that sheet while
  the separate native item editor is visible, then reopens All products after
  Save, Remove or Cancel with the updated Redux items and totals.
* Removing from the compact preview or full-list sheet requires confirmation
  before the item is removed from the active Redux draft.

Implemented additional-charge protection in Phase 9:

* Charge masters remain in React Query; Redux stores only saved snapshots.
* Cancel and platform-back discard temporary sheet edits.
* Company or voucher changes clear incompatible saved charges.
* Tax-type changes recalculate selected charges and combined totals.

Implemented summary protection in Phase 10:

* The summary receives calculated Redux totals and does not duplicate
  calculation logic.
* Preview values use two decimal places without changing stored precision.
* No Create action is rendered until the submission phase is implemented.

Implemented submission protection in Phase 11:

* Create is disabled until the company, transaction date, voucher series,
  customer and at least one product are available.
* The client sends only the selected voucher-series identity. The preview
  voucher number is never submitted as a final number.
* Repeated taps are blocked while the create request is pending.
* The draft is cleared only after the backend confirms successful creation.
* A failed request keeps the draft available and shows the backend error.

Implemented edit protection in Phase 13:

* The edit action is shown only for an `open` order.
* The edit route independently blocks converted and cancelled orders, even when
  opened directly.
* The saved series and customer are visible but locked, matching the web flow.
* The saved voucher number is displayed as a fixed identity rather than a
  next-number preview.
* The draft is hydrated only for the current company and sale-order ID.
* The existing line subdocument `_id` is retained so the backend can preserve
  line identity during update.
* Update is disabled until the date, saved series, saved customer and at least
  one item are present.
* Repeated taps are blocked while the update request is pending.
* Update failure keeps the hydrated draft available for correction or retry.
* Existing additional-charge snapshots are matched to current masters by exact
  master ID when available, with a normalized charge-name fallback for saved
  rows whose backend-generated subdocument ID differs from the master ID.

Implemented cancellation protection in Phase 14:

* Cancellation is enabled and its confirmation can be opened only for an
  `open` order. Cancel remains visible but disabled for other statuses so the
  action layout stays consistent.
* Confirmation is required before the request is sent.
* Repeated confirmation taps and sheet dismissal are blocked while the request
  is pending.
* The backend remains authoritative and independently rejects converted or
  already-cancelled orders.
* A failed request keeps the current order unchanged and displays the backend
  message for correction or retry.
* A successful request updates the detail status and refreshes sale-order list
  and Daybook caches.

## Redux fields and draft lifetime

Current Redux fields through Phase 14:

```ts
voucherType
companyId
editingVoucherId
transactionDate
selectedSeries
selectedParty
taxType
despatchDetails
selectedPriceLevel
items
itemTotals
additionalCharges
additionalChargeTotals
```

Each additional-charge draft row also has `additionalChargeId: string | null`.
It is the Additional Charge master ID and is intentionally separate from the
row `_id`, which is a local key for new rows or an embedded document-row ID for
saved orders. Existing orders without `additional_charge_id` restore with
`additionalChargeId: null` and remain viewable/editable without a crash.

The sale-order draft is not written to AsyncStorage. It remains in Redux while
the screen is mounted, including normal app backgrounding and navigation to
child sale-order screens. Removing the sale-order screen from the navigation
stack clears the draft. If the operating system terminates the app, the
unfinished sale order is intentionally lost because the product does not
currently provide a draft feature.

## Calculations and payload construction

Item discount, GST, cess, additional charges, combined document totals and the
final review UI are implemented. The final create payload is built by the
native sale-order service. The backend remains the source of truth: it
recalculates the totals and transactionally issues the final voucher number.
These calculations remain sale-order-specific even when visual sections reuse
shared voucher components.

The payload includes `additionalChargeId` for each charge's master reference.
The existing Sale Order request retains its established rate/snapshot fields,
which its current backend mapper uses to calculate the stored charge values.

## Success and error behaviour

Current query errors are shown inside the relevant sale-order card or sheet and
can be retried. Closing the additional-charge sheet discards temporary edits;
Save charges commits and recalculates the active Redux draft.
Create and update errors are shown in the summary and as a toast while the
active draft is retained for correction or retry. Cancellation errors use the
backend message and leave the current detail unchanged. After successful
creation or update, the related voucher caches are invalidated, the active
draft is cleared and the app opens the saved sale-order detail screen. A
successful cancellation replaces the detail cache and refreshes the sale-order
list and Daybook. Detail and edit loading and access errors provide a retry
action.

## Sale-order PDF flow — Phase 1

Phase 1 adds document-format selection without generating, downloading or
printing a document.

### Screen flow

1. The existing Print action on Sale Order Details opens
   `PrintFormatSheet`.
2. The user selects exactly one of `a4`, `thermal80` or `thermal58`.
3. Continue remains disabled until a format is selected.
4. Continue opens `/sale-order-print-preview` with the sale-order ID and
   selected format as route parameters.
5. Print Preview currently displays only the selected format and a back action.

The sheet uses the existing `@gorhom/bottom-sheet` library, supports backdrop,
close-icon and swipe-down dismissal, and applies device safe-area bottom
spacing.

### Native files and responsibilities

* `src/components/saleOrderPrint/PrintFormatSheet.tsx`
  * Owns temporary single-format selection and reports the confirmed format.
* `src/types/saleOrderPrint.ts`
  * Defines the explicit `SaleOrderPrintFormat` union.
* `src/app/sale-order-print-preview.tsx`
  * Provides the Phase 1 placeholder preview route.
* `src/app/sale-order-detail.tsx`
  * Opens the sheet and passes the confirmed sale-order ID and format to the
    preview route.

### Web reference and intentional difference

`frontend/src/components/transactions/details/SaleOrderDetailView.jsx` was
reviewed. The web Print action currently calls `generateSaleOrderPdf`
immediately. Mobile Phase 1 intentionally inserts format selection and a
placeholder preview route before any document generation.

### State, persistence and business behaviour

The selected format is temporary component state in the sheet and is passed
through Expo Router parameters after confirmation. It is not stored in Redux,
AsyncStorage or SecureStore. Phase 1 makes no API calls, changes no sale-order
calculations, constructs no backend payload and does not alter Edit, Cancel or
Share. Closing the sheet without continuing discards the temporary selection.

## Sale-order PDF flow — Phase 2

Phase 2 adds the A4 document preview only. It does not generate a PDF, download,
print or share a document.

### Preview flow and states

* `a4` loads the sale order, full company, sale-order print configuration and
  company settings before generating escaped HTML.
* The HTML is displayed by the Expo-compatible `react-native-webview` package
  on a light-grey preview background with a white, approximately 210 mm A4
  document page.
* Data loading, WebView rendering and data/WebView failures have explicit
  loading or retry states.
* `thermal80` and `thermal58` display only the deferred thermal-preview
  message.
* Download PDF is visible but disabled. Print is visible, disabled and labelled
  Coming soon. The safe-area-aware action bar remains fixed below the preview.

### Web files reviewed

* `frontend/src/utils/pdf/generateSaleOrderPdf.js`
  * Provides the A4 structure, field order, labels, dynamic item columns,
    print-configuration defaults, amount formatting, terms, bank footer and
    signature layout.
* `frontend/src/components/transactions/details/SaleOrderDetailView.jsx`
  * Shows the print inputs passed by the web detail view.
* `frontend/src/pages/transactions/TransactionDetailPage.jsx`
  * Shows how sale order, selected company, print configuration, company
    settings and the populated default bank account are combined.
* `frontend/src/pages/settings/PrintConfigDetail.jsx`
  * Defines the active sale-order print-configuration controls.
* `frontend/src/hooks/queries/companySettingsQueries.js` and
  `frontend/src/api/services/companySettings.service.js`
  * Define the company-settings request used for terms and bank details.

### Native files and responsibilities

* `src/features/saleOrderPrint/templates/createA4SaleOrderHtml.ts`
  * Escapes every dynamic value and creates the configuration-aware A4 HTML.
* `src/components/saleOrderPrint/SaleOrderPrintPreview.tsx`
  * Owns A4 WebView loading/error presentation and thermal placeholders.
* `src/components/saleOrderPrint/PrintPreviewActions.tsx`
  * Provides the fixed, safe-area-aware Phase 2 action bar.
* `src/app/sale-order-print-preview.tsx`
  * Loads the existing server records and passes them to the A4 generator.
* `src/services/companySettings.service.ts` and
  `src/hooks/queries/companySettingsQueries.ts`
  * Load existing order terms and the populated default bank account.

### Configuration and data mapping

The document uses the stored `show_print_title`, `enable_company_details`,
`enable_discount_column`, `enable_hsn`, `enable_tax_percentage`,
`enable_stock_wise_tax_amount`, `enable_tax_amount`,
`enable_terms_conditions`, `enable_bank_details`, `enable_rate`,
`enable_quantity`, `enable_stock_wise_amount` and `enable_net_amount` values.
They control document sections and columns without changing stored data.

Sale-order header, party snapshots, despatch details, items, item tax fields,
additional-charge rows, API totals and narration are read directly from the
sale-order detail response. Company identity/address/tax fields come from the
full company response. Terms and the populated default bank account come from
company settings.

Settings → Data Entry → Voucher now exposes the same company-level default-bank
selector as the web app. It searches bank-type parties and saves only the bank
party id in `dataEntry.voucher.defaultBankAccountId` through
`PUT /api/company-settings`; it does not alter Sale Order drafts, create/update
payloads, totals, tax rules or validation. The existing A4 preview receives the
populated bank object through its company-settings query.

Sale Order terms and conditions are managed independently at Settings → Data
Entry → Sale Order. The editor saves normalized non-empty lines in
`dataEntry.order.termsAndConditions`. The shared A4 renderer receives an
explicit `termsSource: "saleOrder"`, so Sale Order printouts never use the
separate Sale settings. Bank details and the authorized-signatory footer render
before terms, so terms are the final A4 document section. These company
defaults are not included in Sale Order drafts, create/update payloads,
calculations or validation.

The web A4 generator does not currently assign presentation behaviour to
`enable_discount_amount`, `enable_incl_tax_rate` or `enable_tax_analysis`.
Phase 2 leaves those three fields unmapped instead of inventing new behaviour.
The web-only optional `partyConfig.shippingNote` also has no native API source.

## Sale-order PDF flow — Phase 3

Phase 3 generates the fixed A4 PDF before previewing it. It replaces the
responsive WebView document preview; it does not change sale-order values,
calculations or print configuration behaviour.

### Screen flow

1. The existing A4 queries finish and `createA4SaleOrderHtml` creates the
   escaped document HTML.
2. `expo-print` calls `Print.printToFileAsync({ html })` once for each unique
   HTML input and keeps its temporary `uri` in screen state.
3. `react-native-pdf` displays that local URI in a light-grey canvas using
   `fitPolicy={2}`, so the complete white A4 page first fits the available
   canvas without altering the document itself.
4. Pinch, drag/pan and double-tap zoom are handled by the PDF viewer. The
   scale range is one to four; Reset View remounts the viewer to restore its
   fit-to-page state.
5. Download opens the device share/save sheet with the exact URI displayed by
   the viewer. It never regenerates another document. Print remains disabled
   with its Coming soon label.

### Fixed-layout rules and error behaviour

`createA4SaleOrderHtml` uses `@page { size: A4 portrait; margin: 0; }` and a
fixed `210mm` document width. The document no longer has a viewport meta tag,
mobile max-width rule or preview-shell padding that can cause columns or text
to compress to the device width.

The screen holds PDF-generation loading and errors separately from API-query
loading and errors. A PDF-generation or viewer-render failure shows a retry
state. A ref records the last HTML/attempt key, preventing duplicate
`printToFileAsync` calls from ordinary rerenders and React Strict Mode.

For Android, `expo-print` is explicitly given A4's 72 PPI dimensions (595 by
842) because its otherwise default file size is US Letter. The first print page
uses zero `@page` margin, while continuation pages use a small 6 mm top margin
so repeated table headers do not touch the page edge. In print mode, the article
does not force a full A4 minimum height because that height plus continuation
page margins can create a blank overflow page. Product and additional-charge
total rows are final rows in their table bodies, not `tfoot`, so only table
headers repeat. The final sections naturally follow the complete product list
and appear once. The footer always renders an empty left bank-details column,
keeping the signature in its fixed right column when no bank account is
configured.

### Item and additional-charge table totals

The item-table `Net Amt` footer reads `totals.item_total`, so it represents
only saved product amounts and does not include additional charges. The
Additional Charges table has its own footer: its Net Amount total reads
`totals.total_additional_charge`, its Tax total reads
`totals.total_additional_charge_tax_amount`, and its Amount total is derived
from the signed saved charge rows. Charge actions render as `+` for `add` and
`-` for `subtract`, which makes the effect of each row clear without changing
the saved action value.

This intentionally differs from the current web PDF helper, whose item Net
Amount footer uses `final_amount`. Mobile follows the requested server-field
separation so additional charges cannot appear in the product subtotal.

## Sale-order PDF flow — Phase 4: 80 mm Thermal

The 80 mm format has its own `createThermal80SaleOrderHtml` generator. It does
not reuse, resize or alter the A4 generator. The preview route loads the same
saved sale order, company and print configuration as A4, generates a single
temporary thermal PDF URI, and sends that exact URI to both the preview and
the PDF actions.

The thermal document is monochrome and uses a monospace font, a centred
text-only company/customer header with Bill To only, a four-column product
table (Product, Quantity, Rate and final Amount), a configuration-aware product
summary, optional additional charges, and a prominent grand total. It omits the
company logo to match the direct ESC/POS print output. It also omits Ship To,
amount-in-words, terms, bank details, payment content and the Authorized
Signatory section. Thank You remains centred at the document end.

The mobile app passes `227` by `595` print points to `expo-print`, producing an
80 mm-wide, 210 mm-high thermal PDF page. The compact header, table spacing and
summary spacing reduce receipt length; extra content flows to another thermal
page instead of being cut off. Continuation thermal pages use a 4 mm top print
margin while the first page keeps its existing top position. Each product row is
grouped so the product name and its quantity/rate/amount line move to the next
thermal page together instead of splitting across a page break. The item table
ends with one Product Total row using `item_total`, which includes product tax.
Unlike the web app, which has no thermal sale-order document implementation,
the native screen intentionally offers this compact printer format.

### Native files and dependencies

* `src/app/sale-order-print-preview.tsx`
  * Generates and stores the local PDF URI, retries generation, and uses that
    exact file for both Download and Share.
* `src/components/saleOrderPrint/SaleOrderPrintPreview.tsx`
  * Owns the fixed header, PDF canvas, zoom percentage, reset action and PDF
    rendering error presentation.
* `src/components/saleOrderPrint/PrintPreviewActions.tsx`
  * Enables Download and Share only after the displayed PDF URI exists.
* `src/features/saleOrderPrint/templates/createA4SaleOrderHtml.ts`
  * Keeps the A4 HTML fixed-width for print/PDF generation.
* `expo-print`, `react-native-pdf`, `expo-file-system` and `expo-sharing`
  * Generate the file, render it with native gestures, save a Base64 copy to an
    Android user-selected folder, and open the native iOS save/share sheet.

### Web references and intentional difference

The same web references from Phase 2 were used, especially
`frontend/src/utils/pdf/generateSaleOrderPdf.js` for A4 portrait output and
`frontend/src/components/transactions/details/SaleOrderDetailView.jsx` for the
print action context. Web directly creates a browser download; native previews
the generated local file first. Android saves the same file to a
user-selected folder, while iOS exposes Save to Files through its native save
sheet.

## Sale-order PDF flow — Phase 5: Separate Download and Share

The preview still generates exactly one temporary PDF with
`Print.printToFileAsync`. Neither Download nor Share calls the PDF generator
again; both work with the displayed `pdfUri`.

1. **Share PDF** checks whether the device share API is available, then copies
   the existing temporary PDF to a temporary, safely named
   `Sale-Order-{voucherNumber}.pdf` file before opening the native share sheet.
   The copy has the same PDF bytes and does not regenerate the document.
2. **Download PDF on Android** asks the user to select a destination folder
   with Expo FileSystem's Storage Access Framework. After permission is
   granted, it reads the temporary PDF as Base64, creates a PDF in that folder,
   writes the same Base64 content, then confirms success.
3. **Download PDF on iOS** opens a separate native sheet titled `Save Sale
   Order PDF`, where the user can select Save to Files. It uses the same
   temporary named PDF copy as Share. The app does not claim a successful save
   because the share API does not report whether that option was selected.
4. If Android folder selection is cancelled, the flow exits quietly. Download
   and Share each prevent duplicate presses and show their own loading state.

### Native files and dependencies

* `src/app/sale-order-print-preview.tsx`
  * Holds separate download/share states and platform-specific saving logic.
* `src/components/saleOrderPrint/PrintPreviewActions.tsx`
  * Renders separate Download PDF and Share PDF actions, with loading and
    disabled states. The future direct Print action remains disabled.
* `src/features/saleOrderPrint/utils/createSaleOrderPdfFileName.ts`
  * Creates a safe `Sale-Order-{voucherNumber}.pdf` name, falling back to the
    sale-order ID.
* `expo-file-system`
  * Provides Android's Storage Access Framework and Base64 file copy APIs.

### Calculations, payload and error behaviour

No totals are recalculated. Item values, discounts, tax amounts, additional
charges, round-off and final amount are formatted from existing API values.
The web amount-in-words formatter reads the existing final amount only. Phase 2
creates no backend payload and changes no voucher state. A failure in any
required A4 query shows a retry state and retries those existing reads.

## Sale-order direct thermal printing — Phase 1

Phase 1 prepares the existing 80 mm thermal receipt data in one reusable
helper. It does not add Bluetooth printing, ESC/POS output, UI changes,
navigation changes or A4 changes.

### Native files and responsibilities

* `src/features/saleOrderPrint/utils/buildSaleOrderThermalReceiptData.ts`
  * Builds the reusable thermal receipt data from the saved sale order, full
    company details and sale-order print configuration.
  * Formats the order date, monetary values, product rows, additional-charge
    rows, tax-summary rows and footer text for the current thermal receipt.
  * Keeps thermal company data text-only and does not expose a company logo,
    matching the direct ESC/POS print output.
  * Keeps the existing thermal PDF rule that the product Amount column reads
    `taxable_amount`.
* `src/features/saleOrderPrint/templates/createThermal80SaleOrderHtml.ts`
  * Consumes the prepared receipt data and remains responsible for HTML, CSS,
    escaping, table markup and PDF-specific layout.

### Behaviour kept unchanged

The 80 mm thermal PDF still renders the same company header, Bill To section,
Product / Qty / Rate / Amount table, additional-charge section, tax summary,
grand total and Thank You footer. Alternate quantity remains out of scope for
this phase, matching the approved Phase 1 constraint.

## Sale-order direct thermal printing — Phase 2

Phase 2 moves the already-working Bluetooth Classic operations out of the
temporary test route into a reusable service. It does not integrate Sale Orders,
does not add production printer UI, does not change the thermal PDF flow and
does not add generic ESC/POS helpers.

### Native files and responsibilities

* `src/services/bluetoothPrinter.service.ts`
  * Requests the required Android Bluetooth permission.
  * Checks whether Bluetooth is enabled.
  * Reads bonded Bluetooth devices.
  * Connects to a selected device.
  * Checks connection state.
  * Writes printer data with an optional encoding.
  * Disconnects from a connected device when requested.
* `src/app/bluetooth-test.tsx`
  * Keeps the temporary physical printer test screen working through the new
    service.
  * Still owns the hardcoded formatted ESC/POS test receipt until the later
    ESC/POS utility phase.

### Behaviour kept unchanged

The app still uses `react-native-bluetooth-classic`, paired Android devices,
the existing connect/write flow and the same formatted test receipt. Printer
selection is still manual from bonded devices and no printer name is hardcoded
as the only valid target.

## Sale-order direct thermal printing — Phase 3

Phase 3 moves the currently tested ESC/POS command strings and fixed-width text
helpers into a reusable utility. It does not build a Sale Order ESC/POS receipt,
does not integrate with the Sale Order preview screen and does not change PDF
generation.

### Native files and responsibilities

* `src/features/bluetoothPrinter/escposCommands.ts`
  * Exposes the tested initialize, center alignment, left alignment, right
    alignment, Font A, normal size, double size and bold on/off command strings.
  * Provides simple helpers for CRLF line feeds, separator lines, truncation,
    left padding, right padding, centered text, word wrapping and fixed-width
    column lines.
* `src/app/bluetooth-test.tsx`
  * Builds its temporary formatted test receipt with the shared ESC/POS
    commands and fixed-width helpers.
  * Still owns the hardcoded sample receipt values until the Sale Order
    ESC/POS builder phase.

### Width and text behaviour

The temporary test receipt uses a 32-character receipt width, matching the
separator width that already printed successfully on the DC MP30. Fixed-width
columns truncate text that exceeds its column width. `wrapText` is available
for later receipt builders when long names should continue onto extra lines.

### Behaviour kept unchanged

The test receipt still initializes the printer, uses Font A, centers the
receipt block, prints a larger bold company heading, returns to normal size,
prints the same sample order/customer/product/total/footer content and sends
the result with ASCII encoding through the Bluetooth service.

## Sale-order direct thermal printing — Phase 4

Phase 4 creates the pure Sale Order ESC/POS receipt builder. It consumes the
shared thermal receipt data from Phase 1 and returns printer-ready ESC/POS
content. It does not integrate with Bluetooth, does not enable the Print button
and does not modify the PDF preview/download/share flow.

### Native files and responsibilities

* `src/features/saleOrderPrint/escpos/buildSaleOrderEscPosReceipt.ts`
  * Converts `SaleOrderThermalReceiptData` into ESC/POS printable content.
  * Uses the Phase 3 command helper for initialization, Font A, center
    alignment, normal size, double size, bold and line feeds.
  * Uses fixed-width helpers for product rows, additional charges, summary rows
    and grand total rows.

### Receipt layout

The builder uses a 42-character receipt width with the printer's built-in Font
A. Font B was tested but was harder to read on the physical printer, so the
receipt keeps the older readable font and verified 42-column geometry.
Bill To and order number/date share one compact section after the title:
Bill To details print on the left, while compact `No:` and Date print on the
right. The direct ESC/POS receipt uses the printer's built-in Font A for the
company heading and body at normal body size.
Each product prints the product name left-aligned on its own full-width
line, then prints `Qty`, `Rate` and `Amount` on the next line with widths 14,
14 and 14 characters. The product Amount column uses the Phase 1 prepared
`taxableAmount`, preserving the current thermal PDF business rule. Product
names wrap to the full receipt width. Customer, address and other centered
lines wrap to 42 characters. Summary and additional-charge labels are
truncated when they exceed their fixed label column.

### Verification

Fixture checks generated receipts for one item, long product/customer text,
additional charges, no additional charges, large amounts and decimal
quantities/rates. After stripping ESC/POS control characters, every non-empty
line stayed within the configured receipt width.

## Sale-order direct thermal printing — Phase 5

Phase 5 creates the reusable printer selection and connection sheet. It does
not wire the sheet into the thermal preview Print action yet, does not print a
Sale Order and does not change PDF preview/download/share behaviour.

### Native files and responsibilities

* `src/components/bluetoothPrinter/PrinterSelectionSheet.tsx`
  * Presents a bottom sheet for choosing a paired Bluetooth printer.
  * Requests the Android Bluetooth permission when opened.
  * Checks whether Bluetooth is enabled before loading devices.
  * Lists bonded Bluetooth devices and supports manual refresh.
  * Uses a sheet-owned `BottomSheetFlatList` so long paired-device lists can
    scroll correctly inside the bottom sheet.
  * Connects to the selected device with a per-device loading state.
  * Reports the connected `BluetoothDevice` to the parent through
    `onPrinterConnected`.

### Selection and connection flow

The sheet opens, requests permission, checks Bluetooth state and loads paired
devices from the Phase 2 Bluetooth service. The user chooses one device from
the bonded-device list. While connecting, other device rows are disabled and
the selected row shows a spinner. A successful connection calls the parent
callback and closes the sheet. Permission denial, Bluetooth-off, no paired
devices and connection failures are shown inline in the sheet. Native Bluetooth
exception text is not shown directly; socket/timeout/read failures are mapped
to a clear user-facing printer connection message.

### Persistence

Phase 5 does not persist the selected printer in AsyncStorage, SecureStore or
Redux. The connected device is returned to the parent only, so persistence can
be decided during the integration phase after the production flow is verified.

## Sale-order direct thermal printing — Phase 6

Phase 6 integrates direct Bluetooth ESC/POS printing into the existing 80 mm
thermal preview only. A4 still keeps the existing PDF preview/download/share
behaviour and its Print action remains unavailable. Thermal PDF preview,
Download PDF and Share PDF continue to use the generated PDF file; direct
Bluetooth printing does not send the PDF to the printer.

### Screen flow

1. Sale Order Detail opens the existing print format picker.
2. The user selects `thermal80` and opens Print Preview.
3. The preview still loads the saved sale order, full company details and print
   configuration.
4. The preview builds the same shared thermal receipt data used by the thermal
   PDF helper.
5. The Print action becomes active after the thermal PDF URI exists.
6. If no printer is selected for the current preview, Print opens
   `PrinterSelectionSheet`.
7. After the user connects to a paired printer, the screen builds ESC/POS
   receipt content from the shared thermal receipt data and writes it to the
   connected Bluetooth printer with ASCII encoding.
8. If the selected printer is later disconnected, the selected device is
   cleared and the printer sheet is opened again.

### Native files and responsibilities

* `src/app/sale-order-print-preview.tsx`
  * Builds `thermalReceiptData` for `thermal80`.
  * Opens the printer selection sheet when a printer is needed.
  * Builds ESC/POS content with `buildSaleOrderEscPosReceipt`.
  * Writes ESC/POS text with `writeBluetoothPrinterData`.
  * Keeps the selected printer only in screen state and resets it when the
    sale-order ID or print format changes.
* `src/components/saleOrderPrint/PrintPreviewActions.tsx`
  * Keeps Download and Share PDF behaviour unchanged.
  * Enables Print only when the parent marks the current format printable.
  * Shows printing busy state while Bluetooth write is in progress.
* `src/components/bluetoothPrinter/PrinterSelectionSheet.tsx`
  * Provides permission, Bluetooth state, paired-device loading and connection
    UI used by the thermal print flow.

### Error behaviour

Permission denial, Bluetooth-off and no-paired-device states are handled inside
the printer selection sheet. A disconnected previously selected printer clears
the current selection, shows a toast and reopens the sheet. Failed Bluetooth
writes show an error toast and do not affect the existing PDF.

## Sale-order direct thermal printing — Phase 7

Phase 7 removes the temporary Bluetooth printer test surface after the
production Sale Order thermal print flow has been physically verified. It does
not remove reusable Bluetooth services, ESC/POS helpers, printer selection UI
or the integrated Sale Order thermal print action.

### Native files and responsibilities

* `src/app/bluetooth-test.tsx`
  * Removed the temporary route that listed paired devices, connected manually
    and printed a hardcoded test receipt.
* `src/components/home/PrimaryActions.tsx`
  * Restored the second home action to open the real receipt creation screen
    instead of the temporary Bluetooth test route.

### Cleanup verification

No temporary Bluetooth test route, hardcoded test receipt, `Print Hello`
button, `bluetooth-test` navigation target or known physical-printer test name
remains under `src`. The production flow still uses
`src/services/bluetoothPrinter.service.ts`,
`src/components/bluetoothPrinter/PrinterSelectionSheet.tsx` and
`src/features/saleOrderPrint/escpos/buildSaleOrderEscPosReceipt.ts`.

Android configuration was inspected only. The release package remains
`com.midhun_mohan.erpv2app`, the debug build still applies
`applicationIdSuffix ".dev"` and the signing configuration was not changed.

## Sale-order direct thermal printing — Default printer persistence

The production thermal print flow remembers the user's selected Bluetooth
thermal printer without adding a full printer settings screen.

### Native files and responsibilities

* `src/services/thermalPrinterPreference.service.ts`
  * Stores the default thermal printer as `{ name, address }` in
    `expo-secure-store` under `defaultThermalPrinter`.
  * Uses the Bluetooth address as the real identifier.
  * Restores only this small printer preference; it does not store server data,
    voucher drafts or React Query cache data.
* `src/app/sale-order-print-preview.tsx`
  * Restores the saved printer when the Thermal 80 preview opens.
  * On Print, validates the saved address against fresh bonded Bluetooth
    devices.
  * If the saved device is found, it reconnects automatically when needed and
    writes the ESC/POS receipt only after connection succeeds.
  * If no saved printer exists, or the saved printer is no longer paired, it
    opens the printer selection sheet.
  * A disconnected printer is not forgotten automatically; the next Print still
    tries to reconnect to the saved device.
* `src/components/saleOrderPrint/PrintPreviewActions.tsx`
  * Shows the saved/default printer name in the Thermal 80 action area.
  * Provides a simple `Change` action that opens the bonded-printer selector.
* `src/components/bluetoothPrinter/PrinterSelectionSheet.tsx`
  * Still lists bonded devices and connects to the chosen printer.
  * The parent saves the chosen printer as the new default after selection.

### Error behaviour

Bluetooth permission denial shows `Bluetooth permission is required to print.`
Bluetooth-off shows `Bluetooth is turned off. Turn on Bluetooth and try again.`
If the saved printer address is no longer in Android's bonded-device list, the
screen explains that the selected printer is no longer available and opens the
selector. Connection failure and write failure have separate user-facing error
messages. A success toast is shown only after the device is found, connected and
the ESC/POS content is written successfully.

### Change Printer behaviour

The Thermal 80 action area shows the saved printer name and a compact `Change`
button. Tapping `Change` opens the same bonded-device selection sheet. Choosing
another printer connects to it, saves its name/address as the new default and
uses it for future Thermal 80 prints. It does not create a separate settings
page and it does not affect A4.

## Intentional mobile differences

* The web uses desktop dialogs and sheets; native uses bottom-aligned
  confirmations for easier mobile interaction.
* Both web and native connect the confirmed series to Redux and clear unfinished
  sale-order state after leaving the sale-order context. Native does not provide
  automatic restart recovery.
* The native screen uses explicit loading, error and empty components sized for
  a section rather than the web header message layout.
* The web Redux header stores an ISO timestamp. Native stores `YYYY-MM-DD`,
  matching the existing native voucher service shape and avoiding timezone
  changes for a date-only field.
* The web selection sheet uses a browser sheet. Native uses a bottom-aligned
  `Modal` with a virtualized list for mobile performance.
* Payment and delivery terms use multiline inputs on mobile so longer terms are
  easier to review; the web currently uses single-line inputs.
* The web details card displays a required marker even though its fields and
  backend schema are optional. Native describes the fields as optional to match
  the actual validation rule.
* Native keeps product selection in a bottom modal instead of navigating to a
  separate browser page, so voucher context stays visible on mobile.
* Product filters open in a second mobile bottom modal. Like the web filter
  sheet, Reset and Apply operate on temporary choices and subcategories depend
  on the selected category.
* The web uses a select field for price levels. Native shows the confirmed
  choice in one compact row and opens a searchable bottom modal, avoiding a
  long horizontal chip row when a company has many price levels.
* Like the web create page, native keeps the main item section compact and
  opens the complete confirmed product list in a bottom sheet. Native previews
  three rows instead of the web implementation's two rows.
* Native adds a direct Remove action beside Edit on each preview and full-list
  row, protected by a confirmation sheet. The web removes through its item
  editor instead.
* The web detail provides print, edit and cancel actions. Native now presents
  those actions together with an additional Share action. Edit and cancellation
  work for open orders;
  native PDF generation remains deferred and the Print action reports that
  limitation.
* Native Share opens the platform share sheet with a text summary containing
  the order number, date, customer, status and final amount. It does not share a
  PDF because native PDF generation is not implemented yet.
* The web cancellation copy says the action can be reverted later. The current
  backend has no restore endpoint, so native does not promise restoration and
  instead explains that history remains available.
* Web and native lock customer and voucher series during edit. Native keeps the
  same bottom-modal interaction used by creation for mutable sections.
* Native stacks customer, products, charges, totals and despatch information
  vertically, while the web uses a multi-column desktop layout.
* Native also exposes quantity, edit and calculated-total controls inside the
  product selector so users can adjust the order while continuing to browse.
* Native uses rose accents for product identity and removal. Filters, pricing,
  adding, loading and the primary Continue action use the approved `#004178`
  accent. Product editing keeps its separate sky accent.
