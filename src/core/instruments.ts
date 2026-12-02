export interface CryptoInstrument {
  symbol: string;       // e.g. 'BTCUSDT'
  baseAsset: string;    // e.g. 'BTC'
  quoteAsset: string;   // e.g. 'USDT'
  name: string;         // e.g. 'Bitcoin'
  category: 'Major' | 'Layer 1' | 'DeFi & AI' | 'Meme' | 'All';
  defaultTick: number;
}

export const FEATURED_INSTRUMENTS: CryptoInstrument[] = [
  { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', name: 'Bitcoin', category: 'Major', defaultTick: 50 },
  { symbol: 'ETHUSDT', baseAsset: 'ETH', quoteAsset: 'USDT', name: 'Ethereum', category: 'Major', defaultTick: 5 },
  { symbol: 'SOLUSDT', baseAsset: 'SOL', quoteAsset: 'USDT', name: 'Solana', category: 'Major', defaultTick: 0.5 },
  { symbol: 'BNBUSDT', baseAsset: 'BNB', quoteAsset: 'USDT', name: 'BNB', category: 'Major', defaultTick: 1 },
  { symbol: 'XRPUSDT', baseAsset: 'XRP', quoteAsset: 'USDT', name: 'XRP', category: 'Major', defaultTick: 0.005 },
  { symbol: 'DOGEUSDT', baseAsset: 'DOGE', quoteAsset: 'USDT', name: 'Dogecoin', category: 'Meme', defaultTick: 0.0005 },
  { symbol: 'SUIUSDT', baseAsset: 'SUI', quoteAsset: 'USDT', name: 'Sui', category: 'Layer 1', defaultTick: 0.01 },
  { symbol: 'ADAUSDT', baseAsset: 'ADA', quoteAsset: 'USDT', name: 'Cardano', category: 'Layer 1', defaultTick: 0.0025 },
  { symbol: 'AVAXUSDT', baseAsset: 'AVAX', quoteAsset: 'USDT', name: 'Avalanche', category: 'Layer 1', defaultTick: 0.1 },
  { symbol: 'LINKUSDT', baseAsset: 'LINK', quoteAsset: 'USDT', name: 'Chainlink', category: 'DeFi & AI', defaultTick: 0.05 },
  { symbol: 'LTCUSDT', baseAsset: 'LTC', quoteAsset: 'USDT', name: 'Litecoin', category: 'Major', defaultTick: 0.25 },
  { symbol: 'TONUSDT', baseAsset: 'TON', quoteAsset: 'USDT', name: 'Toncoin', category: 'Layer 1', defaultTick: 0.02 },
  { symbol: 'TRXUSDT', baseAsset: 'TRX', quoteAsset: 'USDT', name: 'TRON', category: 'Layer 1', defaultTick: 0.001 },
  { symbol: 'DOTUSDT', baseAsset: 'DOT', quoteAsset: 'USDT', name: 'Polkadot', category: 'Layer 1', defaultTick: 0.025 },
  { symbol: 'NEARUSDT', baseAsset: 'NEAR', quoteAsset: 'USDT', name: 'NEAR Protocol', category: 'DeFi & AI', defaultTick: 0.025 },
  { symbol: 'APTUSDT', baseAsset: 'APT', quoteAsset: 'USDT', name: 'Aptos', category: 'Layer 1', defaultTick: 0.05 },
  { symbol: 'AAVEUSDT', baseAsset: 'AAVE', quoteAsset: 'USDT', name: 'Aave', category: 'DeFi & AI', defaultTick: 1 },
  { symbol: 'UNIUSDT', baseAsset: 'UNI', quoteAsset: 'USDT', name: 'Uniswap', category: 'DeFi & AI', defaultTick: 0.05 },
  { symbol: 'INJUSDT', baseAsset: 'INJ', quoteAsset: 'USDT', name: 'Injective', category: 'DeFi & AI', defaultTick: 0.1 },
  { symbol: 'TAOUSDT', baseAsset: 'TAO', quoteAsset: 'USDT', name: 'Bittensor', category: 'DeFi & AI', defaultTick: 2.5 },
  { symbol: 'RENDERUSDT', baseAsset: 'RENDER', quoteAsset: 'USDT', name: 'Render', category: 'DeFi & AI', defaultTick: 0.025 },
  { symbol: 'ARBUSDT', baseAsset: 'ARB', quoteAsset: 'USDT', name: 'Arbitrum', category: 'Layer 1', defaultTick: 0.005 },
  { symbol: 'OPUSDT', baseAsset: 'OP', quoteAsset: 'USDT', name: 'Optimism', category: 'Layer 1', defaultTick: 0.01 },
  { symbol: 'PEPEUSDT', baseAsset: 'PEPE', quoteAsset: 'USDT', name: 'Pepe', category: 'Meme', defaultTick: 0.00000005 },
  { symbol: 'SHIBUSDT', baseAsset: 'SHIB', quoteAsset: 'USDT', name: 'Shiba Inu', category: 'Meme', defaultTick: 0.0000001 },
  { symbol: 'WIFUSDT', baseAsset: 'WIF', quoteAsset: 'USDT', name: 'dogwifhat', category: 'Meme', defaultTick: 0.01 },
  { symbol: 'BONKUSDT', baseAsset: 'BONK', quoteAsset: 'USDT', name: 'Bonk', category: 'Meme', defaultTick: 0.0000001 },
];

/**
 * Rounds an arbitrary positive number to a clean 1 / 2 / 2.5 / 5 * 10^k tick step.
 */
export function roundToNiceTick(rawTick: number): number {
  if (!Number.isFinite(rawTick) || rawTick <= 0) return 1;
  const exp = Math.floor(Math.log10(rawTick));
  const base = Math.pow(10, exp);
  const norm = rawTick / base;

  let niceMult = 1;
  if (norm < 1.5) niceMult = 1;
  else if (norm < 2.25) niceMult = 2;
  else if (norm < 3.75) niceMult = 2.5;
  else if (norm < 7.5) niceMult = 5;
  else niceMult = 10;

  return Number((niceMult * base).toPrecision(6));
}

/**
 * Computes an ideal default TPO row increment (tickSize) from a reference price
 * and optional recent session range so any asset produces ~30-45 crisp TPO rows.
 */
export function computeAutoTickSize(price: number, sessionRange?: number): number {
  if (!Number.isFinite(price) || price <= 0) return 50;
  const estRange =
    sessionRange && sessionRange > 0 ? sessionRange : price * 0.032;
  const raw = estRange / 36;
  return Math.max(1e-9, roundToNiceTick(raw));
}

/**
 * Builds a dynamic 7-step tick dropdown ladder centered around a reference price or tick size.
 */
export function buildTickLadder(referencePrice: number | null, currentTick: number): number[] {
  const anchor =
    referencePrice && referencePrice > 0
      ? computeAutoTickSize(referencePrice)
      : currentTick > 0
        ? currentTick
        : 50;

  const multipliers = [0.1, 0.25, 0.5, 1, 2, 5, 10];
  const set = new Set<number>();
  for (const m of multipliers) {
    set.add(roundToNiceTick(anchor * m));
  }
  return Array.from(set)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);
}

/**
 * Determines clean decimal precision for formatting prices & ticks across $60,000 BTC down to $0.00001 PEPE.
 */
export function getDecimalsForTick(tickSize: number, referencePrice?: number): number {
  const ref = tickSize > 0 ? tickSize : referencePrice ?? 1;
  if (ref >= 5) return 0;
  if (ref >= 1) return 1;
  if (ref >= 0.1) {
    // e.g. 0.25 needs 2 decimals, 0.5 needs 1-2 decimals
    const s = Number(ref.toPrecision(4)).toString();
    const dot = s.indexOf('.');
    return dot >= 0 ? Math.max(2, s.length - dot - 1) : 2;
  }
  const logDigits = Math.ceil(-Math.log10(ref));
  const extra = Math.abs((ref * Math.pow(10, logDigits)) % 1) > 1e-4 ? 1 : 0;
  return Math.min(9, Math.max(2, logDigits + extra));
}

export function formatInstrumentPrice(price: number, tickSize: number): string {
  if (!Number.isFinite(price)) return '0';
  const decimals = getDecimalsForTick(tickSize, Math.abs(price));
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatTickLabel(tick: number): string {
  if (tick >= 1) return `$${tick}`;
  const dec = getDecimalsForTick(tick);
  return `$${tick.toFixed(dec).replace(/0+$/, '').replace(/\.$/, '')}`;
}

export function getBaseAssetFromSymbol(symbol: string): string {
  if (symbol.endsWith('USDT')) return symbol.slice(0, -4);
  if (symbol.endsWith('USDC')) return symbol.slice(0, -4);
  return symbol;
}
