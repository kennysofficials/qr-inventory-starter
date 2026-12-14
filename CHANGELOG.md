# Changelog

## 0.6.0

- Add a mobile dashboard with stock totals, actionable alerts, shortcuts, movement history, and visible sync state.

## 0.5.0

- Add reservations and scan-verified pick lists with actual departures and shortage handling.
- Add returns, quarantine/restock, damage and write-offs, plus kit assembly/disassembly.
- Add pack conversions, supplier mappings, and partial purchase-order reconciliation.
- Add scheduled blind cycle counts, usage-based reorder suggestions, and unit serial records.
- Add spreadsheet column mapping and add-only import review.

## 0.4.0

- Add conflict-checked stocktakes, per-bin transfers, and atomic receiving review.
- Add searchable movement history, reason capture, and filtered CSV export.
- Add reorder minimums and CSV; add label layouts, copies, and print preview.
- Add supplier barcode aliases with native and portable retail barcode scanning.

## 0.3.0

- Adjust 1–999 units at once with a projected stock count.
- Undo a synced adjustment once without deleting either audit entry.
- Keep the camera open between labels with repeat-scan protection.

## 0.2.1

- Store offline adjustments as individual IndexedDB records so two tabs cannot overwrite one another.
- Migrate pending adjustments from v0.2.0 and ignore stale inventory responses arriving out of order. Close older tabs before upgrading.

## 0.2.0

- Import new SKUs from a CSV without overwriting existing counts.
- Export synchronized stock in a spreadsheet-readable CSV.
- Print selected QR labels with a SKU and item name.
- Decode QR codes locally in JavaScript from a camera or a photo, including browsers without native barcode detection.
- Add tests for CSV round-trips, rejecting duplicate imports, and decoding generated QR labels.

## 0.1.0

- Initial synthetic catalog, stock adjustments, offline queue, and duplicate-safe synchronization.
