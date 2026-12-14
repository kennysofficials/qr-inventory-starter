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
4. Type a SKU, tap **Scan QR**, or use **scan from a photo**. A scan fills in the SKU but does not change stock until you tap **Add 1** or **Remove 1**.
5. Export the **synced** stock as CSV. Pending adjustments aren't included until they sync.

## iPhone and offline operation

- The decoder is JavaScript served with the app, not Safari’s native barcode API. Frames and photos are decoded in the device browser, not sent to the server.
- Live camera use on an iPhone requires a trusted HTTPS origin and camera permission. This app deliberately listens on loopback. For device testing, put it behind an authenticated HTTPS reverse proxy you control. A bare HTTP LAN address is not a suitable camera test. A QR photo or typed SKU is a fallback.
- Load the app once online to cache the interface and decoder. Lose connectivity, make adjustments, and return online. The queue lives in the same browser and syncs when connectivity returns or when you tap **Retry sync**. Duplicate events are deduplicated by ID on the server. **Pause sync** lets you try it without disconnecting. CSV import/export and label generation need a running server.
- Server data is in `data/events.json`, ignored by Git. Back it up before resetting a demo. Pending adjustments are stored individually in IndexedDB and shared across tabs on the same origin. Browser storage can still be cleared by a user or operating system; sync anything important promptly. When upgrading from v0.2.0, close older tabs before reopening the app so the old queue can be migrated once.

## Tests

```sh
npm test
```

Checks CSV quoting and validation, atomic imports, export/restart, QR encoding and decoding, duplicate-safe adjustments, and persistence across tab recovery, concurrent queue writes, one-time upgrade of the legacy queue, and out-of-order sync responses. A physical phone camera test is still required before claiming iPhone device compatibility.

## Scope and dependencies

This is a local single-user starter, not a hosted inventory service. No account system or multi-tenant isolation is included. Do not expose it directly to the internet or enter client data. The MIT license covers the starter source. The direct dependencies are [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0) and [node-qrcode](https://github.com/soldair/node-qrcode) (MIT); their upstream licenses apply.
