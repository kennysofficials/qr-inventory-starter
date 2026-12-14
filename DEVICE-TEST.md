# Physical-device smoke test

Use demo SKUs and an access-controlled HTTPS test origin. Record device, OS, Safari version, results, and any fixes under a tagged version. Do not include real stock names, photos, credentials, or company identifiers in public issues.

- Import example CSV; check both added SKUs and opening counts.
- Print a label or display the PDF on another screen. Scan it with rear camera and confirm the SKU without changing stock.
- Try photo fallback and permission-denied/manual entry.
- Add one while offline, reload the app, and verify one pending event.
- Reconnect, verify one synced event and exact count. Export CSV and compare.
- Scan a QR with an unknown SKU and verify that it cannot update stock.
