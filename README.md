# QR Inventory Starter

Turn a simple stock spreadsheet into printable QR labels and offline-capable stock adjustments. This is a standalone local starter with fictional demo stock. It does not connect to any company, spreadsheet service, or customer data.

## Five-minute walkthrough

Requires Node.js 22 or newer.

```sh
npm ci
npm start
```

1. Open [http://localhost:3000](http://localhost:3000).
2. Download the sample CSV and import it. The required columns are `sku,name,count`. Import adds only new SKUs; duplicate SKUs reject the whole batch without altering existing counts.
3. Select the checkbox beside one or more SKUs and choose **Print selected QR labels**. Each label encodes the plain SKU, has a quiet border, and displays its name. Printing works from the browser, including its **Save as PDF** option.
4. Type a SKU, tap **Scan QR**, or use **scan from a photo**. A scan fills in the SKU but does not change stock until you enter a quantity (1–999) and tap **Add** or **Remove**. The app shows the projected counts before you commit. To scan the next label without restarting the camera, enable **Keep camera open**. Move the previous label out of frame before scanning the same SKU again.
5. Undo a synced adjustment from Recent adjustments. Undo creates a separate reversing event instead of deleting history. You can reverse an original event only once, and never into negative stock.
6. Export the **synced** stock as CSV. Pending adjustments aren't included until they sync.

### 60-second demo

Choose DEMO-101, set quantity to 3, and Add: 24 becomes 27. In Recent adjustments, Undo that +3: the count returns to 24 and both entries remain. Then choose Pause sync, add 1, and Resume sync to watch the queue clear.

## iPhone and offline operation

- The decoder is JavaScript served with the app, not Safari’s native barcode API. Frames and photos are decoded in the device browser, not sent to the server.
- Live camera use on an iPhone requires a trusted HTTPS origin and camera permission. This app deliberately listens on loopback. For device testing, put it behind an authenticated HTTPS reverse proxy you control. A bare HTTP LAN address is not a suitable camera test. A QR photo or typed SKU is a fallback.
- Load the app once online to cache the interface and decoder. Lose connectivity, make adjustments, and return online. The queue lives in the same browser and syncs when connectivity returns or when you tap **Retry sync**. Duplicate events are deduplicated by ID on the server. **Pause sync** lets you try it without disconnecting. CSV import/export and label generation need a running server.
- Server data is in `data/events.json`, ignored by Git. Back it up before resetting a demo. Pending adjustments are stored individually in IndexedDB and shared across tabs on the same origin. Browser storage can still be cleared by a user or operating system; sync anything important promptly. When upgrading from v0.2.0, close older tabs before reopening the app so the old queue can be migrated once.

## Inventory workflows (v0.4.0)

- **Stocktake:** Choose a SKU and bin, enter the physical count, review the difference, then confirm. The server rejects the correction if that bin changed since review, even if its quantity returned to the same number.
- **Movement history:** Filter by SKU, reason, and dates; download the filtered CSV. The audit includes ordinary adjustments, Undo, stocktakes, transfers, receiving discrepancies and settings changes.
- **Reorder list:** Set a minimum per SKU; 0 disables the warning. Export items at or below their minimum.
- **Bins:** Existing stock starts in UNASSIGNED. Transfer stock to a named destination bin without changing the SKU's total, then select bins for future adjustments.
- **Receiving:** Enter up to 50 expected and received SKU/bin lines, review discrepancies, then save them together. Missing quantities remain visible in the history. The delivery reference is optional; the same reviewed submission is safe to retry.
- **Labels:** Select SKUs, a 1/2/3-column A4 or Letter layout, and copies. Preview first, then print at 100% scale or use the browser’s PDF option. These are generic layouts, not templates for specific commercial adhesive sheets.
- **Supplier barcodes:** Link a check-digit-valid EAN-8, UPC-A, EAN-13, or GTIN-14 to a SKU. Scan or type its digits; leading-zero equivalents resolve to the same item. The portable image decoder covers EAN-8, UPC-A and EAN-13. Other formats require browser support or typed digits. Scanning never changes stock by itself.

Ordinary adjustments and Undo can queue offline. Stocktake, transfers, receiving, alias changes, and reorder settings require the running server so their review can be checked against current stock. Inventory CSV remains a SKU/count export, not a backup of bins and history. The project is still a local single-user starter.

## Operations (v0.5.0)

Open **Inventory operations** for these single-user workflows. They require a connection to the running starter server and do not silently queue if the server is down.

| Workflow | What it does |
|---|---|
| Reservations and picking | Set aside sellable units by bin, verify the item code while picking, and confirm the quantity that actually leaves. Unfulfilled units become available again. |
| Returns and damaged stock | Separate stock that can be sold, quarantined units and write-offs. Only put quarantined units back into sellable stock after inspection. |
| Packs and purchase orders | Record supplier SKUs, pack sizes, costs and lead times. Convert packs and loose units to stock units, and reconcile partial receipts without counting them twice. |
| Cycle counts | Schedule a SKU/bin count, enter a blind count, review the difference, and confirm it. If the stock changed during counting, start a new review. |
| Kits | Save a component recipe, consume components to assemble kits, or return the components by disassembling. |
| Serial records | Record unique unit IDs and checkout, return, repair and retirement states. Serial records are an audit tool; they do not adjust SKU quantities. |
| Usage suggestions | Estimate reorder units from recorded outbound usage and lead time. Treat suggestions as planning guidance, not an automatic purchase. |
| Column mapping | Map CSV columns, review validation problems and existing SKUs, and add new items only after confirming. |

No real orders are placed and no external inventory is connected. Test with fictional items. This remains a local pilot, not a hosted multi-user inventory service.

## Tests

```sh
npm test
```

Checks CSV quoting and validation, atomic imports, export/restart, QR encoding and decoding, duplicate-safe adjustments, and persistence across tab recovery, concurrent queue writes, one-time upgrade of the legacy queue, and out-of-order sync responses, quantity validation, and idempotent audit-preserving Undo. A physical phone camera test is still required before claiming iPhone device compatibility.

## Scope and dependencies

This is a local single-user starter, not a hosted inventory service. No account system or multi-tenant isolation is included. Do not expose it directly to the internet or enter client data. The MIT license covers the starter source. The direct dependencies are [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0) and [node-qrcode](https://github.com/soldair/node-qrcode) (MIT); their upstream licenses apply.

### Dashboard

The home dashboard uses the last confirmed stock snapshot. Its queue link shows
changes still waiting or rejected; they are not added to the four stock totals.
Expand an alert and tap its row to go to the corresponding workflow or SKU.
An open purchase order is flagged when any unreceived line is past its saved
lead-time estimate from the date it was opened (not a supplier promise).
The 7- and 30-day charts use UTC calendar days, including today. They count
delivery/pack/PO receipts and confirmed pick departures, excluding manual
adjustments, transfers, and stocktake corrections.
