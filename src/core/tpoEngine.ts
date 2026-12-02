import {
  formatSessionLabel,
  getSessionWindow,
  indexToTpoLetter,
  priceToTickIndex,
  tickIndexToPrice,
} from './sessionUtils';
import type {
  AggTrade,
  AuctionDayType,
  BracketSummary,
  DevelopingPoint,
  KlineBar,
  ProfileOperation,
  SessionConfig,
  SinglePrintZone,
  TpoLetterCell,
  TpoProfile,
  TpoRow,
} from './types';

const MS_PER_MINUTE = 60_000;

interface BracketSeed {
  origBracketIndex: number;
  letter: string;
  openTime: number;
  closeTime: number;
  bars: KlineBar[];
  trades: AggTrade[];
}

interface SessionSeed {
  id: string;
  label: string;
  startTime: number;
  endTime: number;
  isDeveloping: boolean;
  isComposite: boolean;
  isSplit: boolean;
  brackets: BracketSeed[];
}

/**
 * Binary search lower bound on sorted AggTrade[] by time.
 */
function lowerBoundTrades(trades: AggTrade[], targetTime: number): number {
  let lo = 0;
  let hi = trades.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (trades[mid].time < targetTime) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

/**
 * Computes CBOT / Sierra Chart standard Value Area (default 70%) around a given POC row index.
 * Uses dual-row comparison above vs below POC, expanding outward until target count/volume is reached.
 */
export function computeValueAreaBounds(
  weights: ArrayLike<number>,
  pocIdx: number,
  valueAreaPct: number,
  tieBreakerVolumes?: ArrayLike<number>
): { lowIdx: number; highIdx: number } {
  const n = weights.length;
  if (n === 0) return { lowIdx: 0, highIdx: 0 };
  const clampedPoc = Math.max(0, Math.min(n - 1, pocIdx));

  let total = 0;
  for (let i = 0; i < n; i++) {
    total += weights[i];
  }
  if (total <= 0) {
    return { lowIdx: clampedPoc, highIdx: clampedPoc };
  }

  const ratio = Math.max(1, Math.min(100, valueAreaPct)) / 100;
  const target = total * ratio;

  let accumulated = weights[clampedPoc];
  let lowIdx = clampedPoc;
  let highIdx = clampedPoc;
  let upCursor = clampedPoc + 1;
  let downCursor = clampedPoc - 1;

  while (accumulated + 1e-9 < target && (upCursor < n || downCursor >= 0)) {
    if (upCursor >= n) {
      const step = Math.min(2, downCursor + 1);
      for (let k = 0; k < step; k++) {
        accumulated += weights[downCursor];
        lowIdx = downCursor;
        downCursor--;
      }
      continue;
    }

    if (downCursor < 0) {
      const step = Math.min(2, n - upCursor);
      for (let k = 0; k < step; k++) {
        accumulated += weights[upCursor];
        highIdx = upCursor;
        upCursor++;
      }
      continue;
    }

    const upCount = Math.min(2, n - upCursor);
    let upSum = 0;
    let upVol = 0;
    for (let k = 0; k < upCount; k++) {
      upSum += weights[upCursor + k];
      if (tieBreakerVolumes) upVol += tieBreakerVolumes[upCursor + k];
    }

    const downCount = Math.min(2, downCursor + 1);
    let downSum = 0;
    let downVol = 0;
    for (let k = 0; k < downCount; k++) {
      downSum += weights[downCursor - k];
      if (tieBreakerVolumes) downVol += tieBreakerVolumes[downCursor - k];
    }

    let goUp: boolean;
    if (upSum > downSum + 1e-9) {
      goUp = true;
    } else if (downSum > upSum + 1e-9) {
      goUp = false;
    } else if (tieBreakerVolumes && Math.abs(upVol - downVol) > 1e-9) {
      goUp = upVol >= downVol;
    } else {
      // Standard tie-breaker: prefer side closer to center or upper pair
      goUp = true;
    }

    if (goUp) {
      for (let k = 0; k < upCount; k++) {
        accumulated += weights[upCursor];
        highIdx = upCursor;
        upCursor++;
      }
    } else {
      for (let k = 0; k < downCount; k++) {
        accumulated += weights[downCursor];
        lowIdx = downCursor;
        downCursor--;
      }
    }
  }

  return { lowIdx, highIdx };
}

/**
 * Selects POC row index using CBOT rule:
 * 1. Highest TPO count
 * 2. Tie-breaker: closest to profile range midpoint
 * 3. Second tie-breaker: higher row volume, else lower price
 */
export function findPocIndex(
  tpoCounts: ArrayLike<number>,
  rowVolumes?: ArrayLike<number>
): number {
  const n = tpoCounts.length;
  if (n === 0) return 0;

  let maxCount = -1;
  for (let i = 0; i < n; i++) {
    if (tpoCounts[i] > maxCount) {
      maxCount = tpoCounts[i];
    }
  }

  const midIdx = (n - 1) / 2;
  let bestIdx = 0;
  let bestDist = Infinity;
  let bestVol = -1;

  for (let i = 0; i < n; i++) {
    if (tpoCounts[i] !== maxCount) continue;
    const dist = Math.abs(i - midIdx);
    const vol = rowVolumes ? rowVolumes[i] : 0;
    if (
      dist < bestDist - 1e-9 ||
      (Math.abs(dist - bestDist) <= 1e-9 && vol > bestVol + 1e-9)
    ) {
      bestDist = dist;
      bestIdx = i;
      bestVol = vol;
    }
  }

  return bestIdx;
}

function classifyDayType(params: {
  isDeveloping: boolean;
  ibRange: number;
  totalRange: number;
  extUp: number;
  extDown: number;
  singlePrintZoneCount: number;
}): AuctionDayType {
  if (params.isDeveloping) return 'Developing';
  const { ibRange, totalRange, extUp, extDown, singlePrintZoneCount } = params;
  if (ibRange <= 0) return 'Normal';

  if (extUp > 0 && extDown > 0) {
    return 'Neutral';
  }
  if (singlePrintZoneCount > 0 && totalRange >= ibRange * 1.8) {
    return 'Double Distribution';
  }
  if (totalRange >= ibRange * 2.0) {
    return 'Trend';
  }
  if (totalRange > ibRange * 1.05) {
    return 'Normal Variation';
  }
  return 'Normal';
}

/**
 * Builds raw session seeds from sorted KlineBar[] and sorted AggTrade[].
 */
function buildSessionSeeds(
  bars: KlineBar[],
  trades: AggTrade[],
  config: SessionConfig,
  referenceNowMs: number
): SessionSeed[] {
  if (bars.length === 0) return [];

  const bracketMs = Math.max(1, config.bracketMinutes) * MS_PER_MINUTE;
  const sessionMap = new Map<string, { windowStart: number; windowEnd: number; label: string; bars: KlineBar[] }>();

  for (const bar of bars) {
    const win = getSessionWindow(bar.openTime, config);
    let entry = sessionMap.get(win.id);
    if (!entry) {
      entry = {
        windowStart: win.startTime,
        windowEnd: win.endTime,
        label: win.label,
        bars: [],
      };
      sessionMap.set(win.id, entry);
    }
    entry.bars.push(bar);
  }

  const sortedSessions = Array.from(sessionMap.entries()).sort(
    (a, b) => a[1].windowStart - b[1].windowStart
  );

  const seeds: SessionSeed[] = [];

  for (const [id, sessionData] of sortedSessions) {
    const { windowStart, windowEnd, label, bars: sBars } = sessionData;
    const bracketMap = new Map<number, KlineBar[]>();

    for (const b of sBars) {
      const bIdx = Math.max(0, Math.floor((b.openTime - windowStart) / bracketMs));
      let list = bracketMap.get(bIdx);
      if (!list) {
        list = [];
        bracketMap.set(bIdx, list);
      }
      list.push(b);
    }

    // Slice trades inside [windowStart, windowEnd)
    const tradeStartIdx = lowerBoundTrades(trades, windowStart);
    const tradeEndIdx = lowerBoundTrades(trades, windowEnd);

    const tradesByBracket = new Map<number, AggTrade[]>();
    for (let ti = tradeStartIdx; ti < tradeEndIdx; ti++) {
      const tr = trades[ti];
      const bIdx = Math.max(0, Math.floor((tr.time - windowStart) / bracketMs));
      let list = tradesByBracket.get(bIdx);
      if (!list) {
        list = [];
        tradesByBracket.set(bIdx, list);
      }
      list.push(tr);
    }

    const sortedBIndices = Array.from(bracketMap.keys()).sort((a, b) => a - b);
    const brackets: BracketSeed[] = sortedBIndices.map((bIdx) => {
      const bOpen = windowStart + bIdx * bracketMs;
      const bClose = Math.min(windowEnd, bOpen + bracketMs);
      return {
        origBracketIndex: bIdx,
        letter: indexToTpoLetter(bIdx),
        openTime: bOpen,
        closeTime: bClose,
        bars: bracketMap.get(bIdx) ?? [],
        trades: tradesByBracket.get(bIdx) ?? [],
      };
    });

    if (brackets.length === 0) continue;

    const isDeveloping = referenceNowMs >= windowStart && referenceNowMs < windowEnd;

    seeds.push({
      id,
      label,
      startTime: windowStart,
      endTime: windowEnd,
      isDeveloping,
      isComposite: false,
      isSplit: false,
      brackets,
    });
  }

  return seeds;
}

/**
 * Applies interactive Split & Merge operations sequentially to SessionSeed[].
 */
function applySeedOperations(
  initialSeeds: SessionSeed[],
  operations: ProfileOperation[],
  config: SessionConfig
): SessionSeed[] {
  let seeds = initialSeeds.slice();

  for (const op of operations) {
    if (op.type === 'split') {
      const idx = seeds.findIndex((s) => s.id === op.targetProfileId);
      if (idx === -1) continue;
      const target = seeds[idx];
      if (
        op.splitBracketIndex <= 0 ||
        op.splitBracketIndex >= target.brackets.length
      ) {
        continue;
      }

      const leftBrackets = target.brackets.slice(0, op.splitBracketIndex);
      const rightBrackets = target.brackets.slice(op.splitBracketIndex);
      const splitTime = rightBrackets[0].openTime;

      const leftLetterSpan = `${leftBrackets[0].letter}-${leftBrackets[leftBrackets.length - 1].letter}`;
      const rightLetterSpan = `${rightBrackets[0].letter}-${rightBrackets[rightBrackets.length - 1].letter}`;
      const baseLabel = target.label.replace(/\s*\[.*\]$/, '');

      const leftSeed: SessionSeed = {
        id: `${target.id}::L${op.splitBracketIndex}`,
        label: `${baseLabel} [${leftLetterSpan}]`,
        startTime: target.startTime,
        endTime: splitTime,
        isDeveloping: false,
        isComposite: target.isComposite,
        isSplit: true,
        brackets: leftBrackets,
      };

      const rightSeed: SessionSeed = {
        id: `${target.id}::R${op.splitBracketIndex}`,
        label: `${baseLabel} [${rightLetterSpan}]`,
        startTime: splitTime,
        endTime: target.endTime,
        isDeveloping: target.isDeveloping,
        isComposite: target.isComposite,
        isSplit: true,
        brackets: rightBrackets,
      };

      seeds.splice(idx, 1, leftSeed, rightSeed);
    } else if (op.type === 'merge') {
      const idxA = seeds.findIndex((s) => s.id === op.firstProfileId);
      const idxB = seeds.findIndex((s) => s.id === op.secondProfileId);
      if (idxA === -1 || idxB === -1 || Math.abs(idxA - idxB) !== 1) continue;

      const firstIdx = Math.min(idxA, idxB);
      const first = seeds[firstIdx];
      const second = seeds[firstIdx + 1];

      const mergedBrackets = [...first.brackets, ...second.brackets];
      const firstShort = formatSessionLabel(first.startTime, config);
      const secondShort = formatSessionLabel(second.startTime, config);

      const mergedSeed: SessionSeed = {
        id: `${first.id}+${second.id}`,
        label: firstShort === secondShort ? `${firstShort} (Merged)` : `${firstShort}–${secondShort}`,
        startTime: first.startTime,
        endTime: second.endTime,
        isDeveloping: first.isDeveloping || second.isDeveloping,
        isComposite: true,
        isSplit: false,
        brackets: mergedBrackets,
      };

      seeds.splice(firstIdx, 2, mergedSeed);
    }
  }

  return seeds;
}

/**
 * Computes a complete TpoProfile from a single SessionSeed.
 */
function computeSingleProfile(seed: SessionSeed, config: SessionConfig): TpoProfile {
  const tickSize = Math.max(1e-9, config.tickSize);

  // Determine overall tick bounds across all bars and trades in this profile
  let minTick = Infinity;
  let maxTick = -Infinity;
  let openPrice = 0;
  let closePrice = 0;
  let highPrice = -Infinity;
  let lowPrice = Infinity;
  let hasAnyBar = false;

  for (const br of seed.brackets) {
    for (const bar of br.bars) {
      if (!hasAnyBar) {
        openPrice = bar.open;
        hasAnyBar = true;
      }
      closePrice = bar.close;
      if (bar.high > highPrice) highPrice = bar.high;
      if (bar.low < lowPrice) lowPrice = bar.low;
      const loT = priceToTickIndex(bar.low, tickSize);
      const hiT = priceToTickIndex(bar.high, tickSize);
      if (loT < minTick) minTick = loT;
      if (hiT > maxTick) maxTick = hiT;
    }
    for (const tr of br.trades) {
      if (tr.price > highPrice) highPrice = tr.price;
      if (tr.price < lowPrice) lowPrice = tr.price;
      const tIdx = priceToTickIndex(tr.price, tickSize);
      if (tIdx < minTick) minTick = tIdx;
      if (tIdx > maxTick) maxTick = tIdx;
    }
  }

  if (!hasAnyBar || minTick > maxTick) {
    minTick = 0;
    maxTick = 0;
    highPrice = 0;
    lowPrice = 0;
  }

  // Cap extreme runaway row count if user enters tiny tickSize on huge range
  const rawRowCount = maxTick - minTick + 1;
  const effectiveTickSize =
    rawRowCount > 4000
      ? Number(((highPrice - lowPrice) / 1500).toPrecision(6))
      : tickSize;

  if (effectiveTickSize !== tickSize) {
    minTick = priceToTickIndex(lowPrice, effectiveTickSize);
    maxTick = priceToTickIndex(highPrice, effectiveTickSize);
  }

  const rowCount = Math.max(1, maxTick - minTick + 1);
  const rows: TpoRow[] = new Array(rowCount);
  for (let i = 0; i < rowCount; i++) {
    const tickIdx = minTick + i;
    rows[i] = {
      tickIndex: tickIdx,
      price: tickIndexToPrice(tickIdx, effectiveTickSize),
      letters: [],
      tpoCount: 0,
      inValueArea: false,
      isPOC: false,
      isSinglePrint: false,
      isUpperTail: false,
      isLowerTail: false,
      volume: 0,
      buyVolume: 0,
      sellVolume: 0,
      delta: 0,
      tradeCount: 0,
      inVolumeValueArea: false,
      isVPOC: false,
    };
  }

  const openTickIdx = priceToTickIndex(openPrice, effectiveTickSize);
  const closeTickIdx = priceToTickIndex(closePrice, effectiveTickSize);

  const bracketSummaries: BracketSummary[] = [];
  const developingSeries: DevelopingPoint[] = [];
  const runningTpoCounts = new Float64Array(rowCount);
  const runningVolumes = new Float64Array(rowCount);

  let totalTradeCoveredBars = 0;
  let totalNonZeroBars = 0;
  let runningCvd = 0;

  for (let seqIdx = 0; seqIdx < seed.brackets.length; seqIdx++) {
    const br = seed.brackets[seqIdx];
    if (br.bars.length === 0 && br.trades.length === 0) continue;

    let brOpen = br.bars.length > 0 ? br.bars[0].open : br.trades[0].price;
    let brClose =
      br.bars.length > 0
        ? br.bars[br.bars.length - 1].close
        : br.trades[br.trades.length - 1].price;
    let brHigh = -Infinity;
    let brLow = Infinity;
    let brVol = 0;
    let brBuyVol = 0;
    let brSellVol = 0;

    // Track unique ticks visited during this bracket
    const visitedRowOffsets = new Set<number>();

    for (const bar of br.bars) {
      if (bar.high > brHigh) brHigh = bar.high;
      if (bar.low < brLow) brLow = bar.low;

      const loOffset = Math.max(0, priceToTickIndex(bar.low, effectiveTickSize) - minTick);
      const hiOffset = Math.min(
        rowCount - 1,
        priceToTickIndex(bar.high, effectiveTickSize) - minTick
      );
      for (let r = loOffset; r <= hiOffset; r++) {
        visitedRowOffsets.add(r);
      }
    }

    // Aggregate actual trade volume from AggTrades when available
    if (br.trades.length > 0) {
      for (const tr of br.trades) {
        if (tr.price > brHigh) brHigh = tr.price;
        if (tr.price < brLow) brLow = tr.price;
        const offset = Math.max(
          0,
          Math.min(rowCount - 1, priceToTickIndex(tr.price, effectiveTickSize) - minTick)
        );
        visitedRowOffsets.add(offset);
        const row = rows[offset];
        row.volume += tr.qty;
        runningVolumes[offset] += tr.qty;
        row.tradeCount += 1;
        if (tr.isBuyerMaker) {
          row.sellVolume += tr.qty;
          brSellVol += tr.qty;
        } else {
          row.buyVolume += tr.qty;
          brBuyVol += tr.qty;
        }
        brVol += tr.qty;
      }

      // Check if any bars in this bracket lie outside the covered trade range
      const firstTradeTime = br.trades[0].time;
      const lastTradeTime = br.trades[br.trades.length - 1].time;
      for (const bar of br.bars) {
        if (bar.volume <= 0) continue;
        totalNonZeroBars++;
        const covered = bar.closeTime >= firstTradeTime && bar.openTime <= lastTradeTime + 60_000;
        if (covered) {
          totalTradeCoveredBars++;
        } else {
          // Hybrid fallback for uncovered sub-bars in this bracket
          const loOffset = Math.max(0, priceToTickIndex(bar.low, effectiveTickSize) - minTick);
          const hiOffset = Math.min(
            rowCount - 1,
            priceToTickIndex(bar.high, effectiveTickSize) - minTick
          );
          const span = Math.max(1, hiOffset - loOffset + 1);
          const perRowVol = bar.volume / span;
          const perRowBuy = bar.takerBuyBaseVolume / span;
          const perRowSell = Math.max(0, bar.volume - bar.takerBuyBaseVolume) / span;
          for (let r = loOffset; r <= hiOffset; r++) {
            rows[r].volume += perRowVol;
            rows[r].buyVolume += perRowBuy;
            rows[r].sellVolume += perRowSell;
            rows[r].tradeCount += Math.round(bar.trades / span);
            runningVolumes[r] += perRowVol;
          }
          brVol += bar.volume;
          brBuyVol += bar.takerBuyBaseVolume;
          brSellVol += Math.max(0, bar.volume - bar.takerBuyBaseVolume);
        }
      }
    } else {
      // Kline volume distribution fallback until raw aggTrades finish backfilling
      for (const bar of br.bars) {
        if (bar.volume > 0) totalNonZeroBars++;
        const loOffset = Math.max(0, priceToTickIndex(bar.low, effectiveTickSize) - minTick);
        const hiOffset = Math.min(
          rowCount - 1,
          priceToTickIndex(bar.high, effectiveTickSize) - minTick
        );
        const span = Math.max(1, hiOffset - loOffset + 1);
        const perRowVol = bar.volume / span;
        const perRowBuy = bar.takerBuyBaseVolume / span;
        const perRowSell = Math.max(0, bar.volume - bar.takerBuyBaseVolume) / span;
        for (let r = loOffset; r <= hiOffset; r++) {
          rows[r].volume += perRowVol;
          rows[r].buyVolume += perRowBuy;
          rows[r].sellVolume += perRowSell;
          rows[r].tradeCount += Math.round(bar.trades / span);
          runningVolumes[r] += perRowVol;
        }
        brVol += bar.volume;
        brBuyVol += bar.takerBuyBaseVolume;
        brSellVol += Math.max(0, bar.volume - bar.takerBuyBaseVolume);
      }
    }

    const isFirstBracket = seqIdx === 0;
    const isLastBracket = seqIdx === seed.brackets.length - 1;

    // Stamp TPO letter into each visited row for this bracket
    const sortedVisited = Array.from(visitedRowOffsets).sort((a, b) => a - b);
    for (const rOffset of sortedVisited) {
      const row = rows[rOffset];
      const cell: TpoLetterCell = {
        letter: br.letter,
        bracketIndex: seqIdx,
        openTime: br.openTime,
        isSessionOpen: isFirstBracket && row.tickIndex === openTickIdx,
        isSessionClose: isLastBracket && row.tickIndex === closeTickIdx,
      };
      row.letters.push(cell);
      row.tpoCount += 1;
      runningTpoCounts[rOffset] += 1;
    }

    const brDelta = brBuyVol - brSellVol;
    runningCvd += brDelta;

    bracketSummaries.push({
      bracketIndex: seqIdx,
      letter: br.letter,
      openTime: br.openTime,
      closeTime: br.closeTime,
      open: brOpen,
      high: brHigh === -Infinity ? brOpen : brHigh,
      low: brLow === Infinity ? brOpen : brLow,
      close: brClose,
      volume: brVol,
      buyVolume: brBuyVol,
      sellVolume: brSellVol,
      delta: brDelta,
    });

    // Compute Developing POC / Developing VA snapshot at end of this bracket (zero array copy)
    const dPocIdx = findPocIndex(runningTpoCounts, runningVolumes);
    const dVa = computeValueAreaBounds(
      runningTpoCounts,
      dPocIdx,
      config.valueAreaPct,
      runningVolumes
    );
    let dVpocIdx = 0;
    let maxRunVol = -1;
    for (let r = 0; r < rowCount; r++) {
      if (runningVolumes[r] > maxRunVol) {
        maxRunVol = runningVolumes[r];
        dVpocIdx = r;
      }
    }

    developingSeries.push({
      time: br.openTime,
      poc: rows[dPocIdx].price,
      vah: rows[dVa.highIdx].price,
      val: rows[dVa.lowIdx].price,
      vpoc: rows[dVpocIdx].price,
      cvd: runningCvd,
    });
  }

  // Finalize row deltas
  let totalTpoCount = 0;
  let totalVolume = 0;
  let totalBuyVolume = 0;
  let totalSellVolume = 0;
  const tpoCountsArr = new Array<number>(rowCount);
  const rowVolsArr = new Array<number>(rowCount);

  for (let i = 0; i < rowCount; i++) {
    const row = rows[i];
    row.delta = row.buyVolume - row.sellVolume;
    totalTpoCount += row.tpoCount;
    totalVolume += row.volume;
    totalBuyVolume += row.buyVolume;
    totalSellVolume += row.sellVolume;
    tpoCountsArr[i] = row.tpoCount;
    rowVolsArr[i] = row.volume;
  }

  // Compute final TPO POC and Value Area
  const pocIdx = findPocIndex(tpoCountsArr, rowVolsArr);
  rows[pocIdx].isPOC = true;
  const pocPrice = rows[pocIdx].price;

  const tpoVa = computeValueAreaBounds(
    tpoCountsArr,
    pocIdx,
    config.valueAreaPct,
    rowVolsArr
  );
  for (let i = tpoVa.lowIdx; i <= tpoVa.highIdx; i++) {
    rows[i].inValueArea = true;
  }
  const valPrice = rows[tpoVa.lowIdx].price;
  const vahPrice = rows[tpoVa.highIdx].price;

  // Compute Volume POC (VPOC) and Volume Value Area (VVAH / VVAL)
  const vpocIdx = findPocIndex(rowVolsArr);
  rows[vpocIdx].isVPOC = true;
  const vpocPrice = rows[vpocIdx].price;

  const volVa = computeValueAreaBounds(rowVolsArr, vpocIdx, config.valueAreaPct);
  for (let i = volVa.lowIdx; i <= volVa.highIdx; i++) {
    rows[i].inVolumeValueArea = true;
  }
  const vvalPrice = rows[volVa.lowIdx].price;
  const vvahPrice = rows[volVa.highIdx].price;

  // Compute Initial Balance (IB) & Range Extensions
  const ibCount = Math.max(1, config.ibBrackets);
  let ibHigh = -Infinity;
  let ibLow = Infinity;
  const actualIbBrackets = Math.min(ibCount, bracketSummaries.length);

  for (let i = 0; i < actualIbBrackets; i++) {
    if (bracketSummaries[i].high > ibHigh) ibHigh = bracketSummaries[i].high;
    if (bracketSummaries[i].low < ibLow) ibLow = bracketSummaries[i].low;
  }
  if (actualIbBrackets === 0) {
    ibHigh = highPrice;
    ibLow = lowPrice;
  }

  const ibComplete = !seed.isDeveloping || bracketSummaries.length >= ibCount;
  let rangeExtensionUp = 0;
  let rangeExtensionDown = 0;
  let ibExtUpLetter: string | null = null;
  let ibExtDownLetter: string | null = null;

  for (let i = ibCount; i < bracketSummaries.length; i++) {
    const b = bracketSummaries[i];
    if (b.high > ibHigh) {
      const ext = b.high - ibHigh;
      if (ext > rangeExtensionUp) rangeExtensionUp = ext;
      if (!ibExtUpLetter) ibExtUpLetter = b.letter;
    }
    if (b.low < ibLow) {
      const ext = ibLow - b.low;
      if (ext > rangeExtensionDown) rangeExtensionDown = ext;
      if (!ibExtDownLetter) ibExtDownLetter = b.letter;
    }
  }

  // Compute Upper Selling Tail, Lower Buying Tail, Poor High/Low, and Interior Single Prints
  let upperTailEnd = rowCount - 1;
  while (upperTailEnd >= 0 && rows[upperTailEnd].tpoCount === 1) {
    upperTailEnd--;
  }
  const upperTailTicks = rowCount - 1 - upperTailEnd;
  if (upperTailTicks >= 2) {
    for (let i = upperTailEnd + 1; i < rowCount; i++) {
      rows[i].isUpperTail = true;
    }
  }

  let lowerTailEnd = 0;
  while (lowerTailEnd < rowCount && rows[lowerTailEnd].tpoCount === 1) {
    lowerTailEnd++;
  }
  const lowerTailTicks = lowerTailEnd;
  if (lowerTailTicks >= 2) {
    for (let i = 0; i < lowerTailEnd; i++) {
      rows[i].isLowerTail = true;
    }
  }

  // Poor High / Poor Low: blunt auction extreme with >= 2 TPOs at extreme (no excess tail)
  const hasMultipleBrackets = bracketSummaries.length >= 2;
  const topRowTpos = rows[rowCount - 1].tpoCount;
  const secondTopTpos = rowCount >= 2 ? rows[rowCount - 2].tpoCount : 0;
  const isPoorHigh =
    hasMultipleBrackets &&
    (topRowTpos >= 2 || (upperTailTicks === 1 && secondTopTpos >= 3));

  const bottomRowTpos = rows[0].tpoCount;
  const secondBottomTpos = rowCount >= 2 ? rows[1].tpoCount : 0;
  const isPoorLow =
    hasMultipleBrackets &&
    (bottomRowTpos >= 2 || (lowerTailTicks === 1 && secondBottomTpos >= 3));

  // Interior Single Prints (strictly between lower tail and upper tail)
  const interiorStart = Math.max(1, lowerTailEnd);
  const interiorEnd = Math.min(rowCount - 2, upperTailEnd);
  const singlePrintZones: SinglePrintZone[] = [];

  let cursor = interiorStart;
  while (cursor <= interiorEnd) {
    if (rows[cursor].tpoCount === 1) {
      const zoneStart = cursor;
      const firstCell = rows[cursor].letters[0];
      while (
        cursor <= interiorEnd &&
        rows[cursor].tpoCount === 1 &&
        rows[cursor].letters[0]?.bracketIndex === firstCell?.bracketIndex
      ) {
        rows[cursor].isSinglePrint = true;
        cursor++;
      }
      const zoneEnd = cursor - 1;
      singlePrintZones.push({
        lowPrice: rows[zoneStart].price,
        highPrice: tickIndexToPrice(rows[zoneEnd].tickIndex + 1, effectiveTickSize),
        tickCount: zoneEnd - zoneStart + 1,
        letter: firstCell?.letter ?? '?',
        bracketIndex: firstCell?.bracketIndex ?? 0,
        filledTime: null,
      });
    } else {
      cursor++;
    }
  }

  // Steidlmayer Rotation Factor across sequential brackets
  let rotationFactor = 0;
  for (let i = 1; i < bracketSummaries.length; i++) {
    const prev = bracketSummaries[i - 1];
    const curr = bracketSummaries[i];
    if (curr.high > prev.high) rotationFactor += 1;
    else if (curr.high < prev.high) rotationFactor -= 1;
    if (curr.low > prev.low) rotationFactor += 1;
    else if (curr.low < prev.low) rotationFactor -= 1;
  }

  const volumeSource: 'trades' | 'klines' | 'hybrid' =
    totalNonZeroBars === 0
      ? seed.brackets.some((b) => b.trades.length > 0)
        ? 'trades'
        : 'klines'
      : totalTradeCoveredBars >= totalNonZeroBars * 0.95
        ? 'trades'
        : totalTradeCoveredBars > 0
          ? 'hybrid'
          : 'klines';

  const dayType = classifyDayType({
    isDeveloping: seed.isDeveloping,
    ibRange: ibHigh - ibLow,
    totalRange: highPrice - lowPrice,
    extUp: rangeExtensionUp,
    extDown: rangeExtensionDown,
    singlePrintZoneCount: singlePrintZones.length,
  });

  return {
    id: seed.id,
    label: seed.label,
    startTime: seed.startTime,
    endTime: seed.endTime,
    isDeveloping: seed.isDeveloping,
    isComposite: seed.isComposite,
    isSplit: seed.isSplit,
    openPrice,
    closePrice,
    highPrice,
    lowPrice,
    pocPrice,
    vahPrice,
    valPrice,
    isNakedPOC: false,
    pocTestedTime: null,
    ibHigh,
    ibLow,
    ibComplete,
    rangeExtensionUp,
    rangeExtensionDown,
    ibExtUpLetter,
    ibExtDownLetter,
    isPoorHigh,
    isPoorLow,
    upperTailTicks,
    lowerTailTicks,
    singlePrintZones,
    totalTpoCount,
    rotationFactor,
    dayType,
    totalVolume,
    totalBuyVolume,
    totalSellVolume,
    cumulativeDelta: totalBuyVolume - totalSellVolume,
    vpocPrice,
    vvahPrice,
    vvalPrice,
    volumeSource,
    rows,
    brackets: bracketSummaries,
    developingSeries,
  };
}

/**
 * Resolves Naked (Virgin) POCs and Single Print fill timestamps across subsequent sessions.
 */
function resolveCrossSessionLevels(profiles: TpoProfile[], tickSize: number): void {
  const safeTick = Math.max(1e-9, tickSize);

  for (let i = 0; i < profiles.length; i++) {
    const p = profiles[i];
    // Developing (latest active) profile is not a historical naked POC
    if (i === profiles.length - 1 && p.isDeveloping) {
      p.isNakedPOC = false;
      p.pocTestedTime = null;
      continue;
    }

    const pocTick = priceToTickIndex(p.pocPrice, safeTick);
    let testedTime: number | null = null;

    for (let j = i + 1; j < profiles.length && testedTime === null; j++) {
      const nextProf = profiles[j];
      if (
        priceToTickIndex(nextProf.highPrice, safeTick) < pocTick ||
        priceToTickIndex(nextProf.lowPrice, safeTick) > pocTick
      ) {
        continue;
      }
      for (const br of nextProf.brackets) {
        const brLo = priceToTickIndex(br.low, safeTick);
        const brHi = priceToTickIndex(br.high, safeTick);
        if (pocTick >= brLo && pocTick <= brHi) {
          testedTime = br.openTime;
          break;
        }
      }
    }

    p.pocTestedTime = testedTime;
    p.isNakedPOC = testedTime === null && i < profiles.length - 1;

    // Check whether each SinglePrintZone was filled by subsequent profiles
    for (const zone of p.singlePrintZones) {
      const zoneLoTick = priceToTickIndex(zone.lowPrice, safeTick);
      const zoneHiTick = priceToTickIndex(zone.highPrice - safeTick * 0.5, safeTick);
      for (let j = i + 1; j < profiles.length && zone.filledTime === null; j++) {
        const nextProf = profiles[j];
        if (nextProf.highPrice < zone.lowPrice || nextProf.lowPrice > zone.highPrice) {
          continue;
        }
        for (const br of nextProf.brackets) {
          const brLo = priceToTickIndex(br.low, safeTick);
          const brHi = priceToTickIndex(br.high, safeTick);
          if (brHi >= zoneLoTick && brLo <= zoneHiTick) {
            zone.filledTime = br.openTime;
            break;
          }
        }
      }
    }
  }
}

export interface ComputeProfilesInput {
  bars: KlineBar[];
  trades: AggTrade[];
  config: SessionConfig;
  operations?: ProfileOperation[];
  referenceNowMs?: number;
}

/**
 * Main entry point to compute TPO & Volume Profiles across historical + live data.
 */
export function computeTpoProfiles(input: ComputeProfilesInput): TpoProfile[] {
  const {
    bars,
    trades,
    config,
    operations = [],
    referenceNowMs = Date.now(),
  } = input;

  if (bars.length === 0 && trades.length === 0) return [];

  // Synthesize minimal 1m bars if caller supplied only raw trades (e.g. pure trade tests)
  let effectiveBars = bars;
  if (effectiveBars.length === 0 && trades.length > 0) {
    const byMinute = new Map<number, KlineBar>();
    for (const t of trades) {
      const openTime = Math.floor(t.time / MS_PER_MINUTE) * MS_PER_MINUTE;
      let b = byMinute.get(openTime);
      if (!b) {
        b = {
          openTime,
          closeTime: openTime + MS_PER_MINUTE - 1,
          open: t.price,
          high: t.price,
          low: t.price,
          close: t.price,
          volume: 0,
          quoteVolume: 0,
          trades: 0,
          takerBuyBaseVolume: 0,
          takerBuyQuoteVolume: 0,
        };
        byMinute.set(openTime, b);
      }
      if (t.price > b.high) b.high = t.price;
      if (t.price < b.low) b.low = t.price;
      b.close = t.price;
      b.volume += t.qty;
      b.trades += 1;
      if (!t.isBuyerMaker) b.takerBuyBaseVolume += t.qty;
    }
    effectiveBars = Array.from(byMinute.values()).sort((a, b) => a.openTime - b.openTime);
  }

  const initialSeeds = buildSessionSeeds(effectiveBars, trades, config, referenceNowMs);
  const transformedSeeds = applySeedOperations(initialSeeds, operations, config);
  const profiles = transformedSeeds.map((seed) => computeSingleProfile(seed, config));
  resolveCrossSessionLevels(profiles, config.tickSize);

  return profiles;
}
