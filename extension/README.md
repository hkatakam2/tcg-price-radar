# TCG Price Radar — Chrome Extension (MV3)

Slice 1 implements the Manifest V3 Chrome extension shell with Chrome's native Side Panel API (`chrome.sidePanel`) and TCGplayer Manage Product context extraction.

## Development Commands

```bash
cd extension
npm install
npm run typecheck   # Type-check TypeScript
npm test            # Run Vitest unit tests
npm run build       # Bundle extension into extension/dist/
npm run watch       # Rebuild JS bundles on file changes
```

## Load Unpacked in Chrome

1. Run `npm run build` inside `extension/`.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select `extension/dist/`.
5. Navigate to a TCGplayer Seller Portal Manage Product page:
   `https://store.tcgplayer.com/admin/product/manage/<productId>`
6. Click the **TCG Price Radar** toolbar icon to open the Side Panel.

> **Note:** If you already had a TCGplayer tab open before loading or reloading the extension, refresh that tab once so the content script attaches.
