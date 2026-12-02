export type MarketType = 'spot' | 'perp';

export type SessionMode = 'daily' | 'weekly' | 'custom';

export type ChartViewMode = 'tpo' | 'candles' | 'combined';

export type CandleInterval = '1m' | '5m' | '15m' | '30m';

export type FetchKlineInterval = '1m' | '5m' | '15m' | '30m';

export interface KlineBar {
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
  trades: number;
  takerBuyBaseVolume: number;
  takerBuyQuoteVolume: number;
}

export interface AggTrade {
  id: number;
  price: number;
  qty: number;
  time: number;
  /** true when the buyer is the limit maker -> market sell aggressor */
  isBuyerMaker: boolean;
}

export interface SessionConfig {
  mode: SessionMode;
  /** UTC hour (0-23) when daily/weekly/custom session anchor begins */
  openHourUTC: number;
  /** UTC minute (0-59) when session anchor begins */
  openMinuteUTC: number;
  /** Duration in minutes when mode === 'custom' (e.g., 480 for 8h sessions) */
  customDurationMinutes: number;
  /** Time bracket per TPO letter in minutes (default 30) */
  bracketMinutes: number;
  /** Number of initial brackets forming the Initial Balance (default 2 -> 60m for 30m brackets) */
  ibBrackets: number;
  /** Value Area percentage (default 70) */
  valueAreaPct: number;
  /** Price increment per TPO row in USD (e.g., 25, 50, 100) */
  tickSize: number;
}

export type ProfileOperation =
  | {
      id: string;
      type: 'split';
      targetProfileId: string;
      /** Bracket index within targetProfile where the right split starts (1 <= idx < brackets.length) */
      splitBracketIndex: number;
    }
  | {
      id: string;
      type: 'merge';
      firstProfileId: string;
      secondProfileId: string;
    };

export interface TpoLetterCell {
  letter: string;
  bracketIndex: number;
  openTime: number;
  isSessionOpen?: boolean;
  isSessionClose?: boolean;
}

export interface TpoRow {
  tickIndex: number;
  /** Price at lower bound of row: tickIndex * tickSize */
  price: number;
  letters: TpoLetterCell[];
  tpoCount: number;
  inValueArea: boolean;
  isPOC: boolean;
  isSinglePrint: boolean;
  isUpperTail: boolean;
  isLowerTail: boolean;
  volume: number;
  buyVolume: number;
  sellVolume: number;
  delta: number;
  tradeCount: number;
  inVolumeValueArea: boolean;
  isVPOC: boolean;
}

export interface SinglePrintZone {
  lowPrice: number;
  highPrice: number;
  tickCount: number;
  letter: string;
  bracketIndex: number;
  /** Timestamp when a subsequent bracket or later session traded into this zone, or null if still unfilled */
  filledTime: number | null;
}

export interface BracketSummary {
  bracketIndex: number;
  letter: string;
  openTime: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
  delta: number;
}

export interface DevelopingPoint {
  time: number;
  poc: number;
  vah: number;
  val: number;
  vpoc: number;
  cvd: number;
}

export type AuctionDayType =
  | 'Normal'
  | 'Normal Variation'
  | 'Trend'
  | 'Double Distribution'
  | 'Neutral'
  | 'Developing';

export interface TpoProfile {
  id: string;
  label: string;
  startTime: number;
  endTime: number;
  isDeveloping: boolean;
  isComposite: boolean;
  isSplit: boolean;
  openPrice: number;
  closePrice: number;
  highPrice: number;
  lowPrice: number;
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  isNakedPOC: boolean;
  pocTestedTime: number | null;
  ibHigh: number;
  ibLow: number;
  ibComplete: boolean;
  rangeExtensionUp: number;
  rangeExtensionDown: number;
  ibExtUpLetter: string | null;
  ibExtDownLetter: string | null;
  isPoorHigh: boolean;
  isPoorLow: boolean;
  upperTailTicks: number;
  lowerTailTicks: number;
  singlePrintZones: SinglePrintZone[];
  totalTpoCount: number;
  rotationFactor: number;
  dayType: AuctionDayType;
  totalVolume: number;
  totalBuyVolume: number;
  totalSellVolume: number;
  cumulativeDelta: number;
  vpocPrice: number;
  vvahPrice: number;
  vvalPrice: number;
  volumeSource: 'trades' | 'klines' | 'hybrid';
  rows: TpoRow[];
  brackets: BracketSummary[];
  developingSeries: DevelopingPoint[];
}

export interface ChartThemeColors {
  background: string;
  grid: string;
  text: string;
  textMuted: string;
  tpoValueArea: string;
  tpoOutValueArea: string;
  pocLine: string;
  nakedPocLine: string;
  vahLine: string;
  valLine: string;
  ibBar: string;
  singlePrintFill: string;
  poorExtremeLine: string;
  developingPocLine: string;
  volumeVaBar: string;
  volumeOutBar: string;
  volumeBuyDelta: string;
  volumeSellDelta: string;
  candleUp: string;
  candleDown: string;
  openMarker: string;
  closeMarker: string;
}

export interface ChartDisplaySettings {
  showVolumeProfile: boolean;
  showDeltaColoring: boolean;
  showPOC: boolean;
  showNakedPOC: boolean;
  showValueAreaLines: boolean;
  showInitialBalance: boolean;
  showSinglePrints: boolean;
  showPoorHighLow: boolean;
  showDevelopingPOC: boolean;
  showPeriodColors: boolean;
  unfoldLetters: boolean;
  showGrid: boolean;
}

export interface FeedConnectionState {
  status: 'connecting' | 'connected' | 'reconnecting' | 'offline' | 'error';
  market: MarketType;
  reconnectAttempt: number;
  lastMessageTime: number | null;
  rateLimitWeightUsed: number;
  historicalLoading: boolean;
  tradeBackfillProgress: number; // 0 to 100
  missingGapsRepaired: number;
  errorMessage: string | null;
}
