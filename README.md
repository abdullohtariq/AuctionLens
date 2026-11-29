# AuctionLens — Bitcoin TPO & Volume Profile Terminal

Professional client-side Market Profile (TPO) and Trade Volume Profile charting terminal for **BTC/USDT** (Binance Spot & USD-M Perpetual Futures), inspired by Sierra Chart and TradingView.

## Key Features

- **Traditional Letter-Based TPO Profiles**: Configurable time brackets (`5m`, `15m`, `30m`, `1h`, `2h`, `4h`) with `A–Z`, `a–z`, `AA+` period printing, session open/close markers, and optional unfolded bracket columns.
- **CBOT Value Area & POC**: Exact dual-row Value Area expansion (configurable `50%–95%`, default `70%`), midpoint tie-broken Point of Control (POC), Developing POC (`dPOC`), and cross-session **Naked (Virgin) POC** rays.
- **Auction Structure Analytics**:
  - Initial Balance (`IB High`, `IB Low`, configurable first `N` brackets) & Range Extensions (`Ext Up`, `Ext Down`).
  - Interior **Single Print** liquidity voids (with cross-session fill tracking), buying/selling excess tails, **Poor Highs**, **Poor Lows**, Steidlmayer Rotation Factor, and Day Type classification.
- **Actual Trade-Based Volume Profile**: Aggregated from real Binance `aggTrades` (`VPOC`, Buy vs Sell aggressor volume, and Session Delta), cached in 10-minute chunks inside **IndexedDB**.
- **Interactive Split & Merge**: Split any TPO profile at a specific bracket letter or merge adjacent sessions into composite multi-day profiles directly on the canvas or in the Session Inspector.
- **Session Modes**: Daily, Weekly (Monday UTC anchor), and Custom duration sessions with configurable UTC opening times (Crypto `00:00`, CME/NY RTH `13:30`, London `08:00`, Asia `01:00`).
- **Real-Time Feeds & Market Replay**: Separate Binance Spot and USD-M Perpetual Futures REST + WebSocket feeds with rate-limit throttling, mirror failover, missing-data gap repair, and historical Market Replay.
- **High-Performance Architecture**: Stateful **Web Worker** offloads TPO/Volume calculations off the UI thread; dual-layer high-DPI **HTML5 Canvas** renders charts and 120Hz crosshairs; modular `OrderFlowStudyPlugin` extensions (`src/core/extensions.ts`) ready for Footprint Charts and Cumulative Volume Delta (CVD) panes.

## Local Development

```bash
npm install
npm run dev
```

## Automated Tests & Production Build

```bash
npm test
npm run build
```

## Deploying Free on GitHub Pages

Vite is configured with `base: './'` and includes `.github/workflows/deploy.yml`:
1. Push this repository to GitHub (`main` branch).
2. In **Settings → Pages**, set **Build and deployment → Source** to **GitHub Actions**.
3. Every push runs `npm test` and deploys `./dist` to GitHub Pages automatically.
