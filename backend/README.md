# TCG Price Radar Backend

Thin **Node.js / TypeScript** HTTP API (Fastify) that keeps marketplace API credentials server-side and normalizes live offers for the Chrome extension.

## Quick Start

1. Install dependencies:
   ```bash
   cd backend
   npm install
   ```

2. Create your local environment file:
   ```bash
   cp .env.example .env
   ```

3. Configure eBay credentials in `.env`:
   - **Sandbox (default):**
     ```env
     EBAY_MODE=live
     EBAY_ENV=sandbox
     EBAY_CLIENT_ID=<your-sandbox-app-id>
     EBAY_CLIENT_SECRET=<your-sandbox-cert-id>
     ```
   - **Production:**
     ```env
     EBAY_MODE=live
     EBAY_ENV=production
     EBAY_CLIENT_ID=<your-prod-app-id>
     EBAY_CLIENT_SECRET=<your-prod-cert-id>
     ```
   - **Offline UI / fixture mode** (runs real normalization & sorting against raw eBay JSON fixture):
     ```env
     EBAY_MODE=mock
     ```

4. Run in development mode:
   ```bash
   npm run dev
   ```

## Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Health check returning server mode, eBay env, and whether credentials are configured. |
| `GET` | `/api/prices?productId=<id>&title=<title>&isSealed=<bool>&limit=<n>` | Queries eBay Browse API (`FIXED_PRICE`, `NEW`), sorts by lowest landed cost, and returns normalized `Offer[]`. |

## Scripts

- `npm run dev` — Run with `tsx watch`
- `npm run typecheck` — TypeScript type check (`tsc --noEmit`)
- `npm test` — Run unit tests (`vitest run`)
- `npm run build` — Compile to `dist/`
- `npm start` — Run compiled server (`node dist/index.js`)
