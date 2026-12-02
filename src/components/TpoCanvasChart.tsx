import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { aggregateKlineBars } from '../core/candleAggregator';
import { formatInstrumentPrice } from '../core/instruments';
import { priceToTickIndex } from '../core/sessionUtils';
import { getPeriodColor } from '../core/themes';
import type {
  CandleInterval,
  ChartDisplaySettings,
  ChartThemeColors,
  ChartViewMode,
  KlineBar,
  TpoLetterCell,
  TpoProfile,
  TpoRow,
} from '../core/types';

export type InteractionTool = 'cursor' | 'split' | 'merge';

interface ProfileSlotLayout {
  profile: TpoProfile;
  index: number;
  xStart: number;
  xEnd: number;
  volLeft: number;
  volRight: number;
  ibX: number;
  tpoLeft: number;
  tpoRight: number;
  candlesLeft: number;
  candlesRight: number;
  cellWidth: number;
}

interface HoveredInspection {
  x: number;
  y: number;
  price: number;
  snappedTickPrice: number;
  profile: TpoProfile | null;
  row: TpoRow | null;
  letterCell: TpoLetterCell | null;
  candle: KlineBar | null;
  mergePair: [TpoProfile, TpoProfile] | null;
}

export interface TpoCanvasChartProps {
  profiles: TpoProfile[];
  bars1m: KlineBar[];
  viewMode: ChartViewMode;
  candleInterval: CandleInterval;
  tickSize: number;
  colors: ChartThemeColors;
  display: ChartDisplaySettings;
  activeTool: InteractionTool;
  selectedProfileId: string | null;
  lastPrice: number | null;
  onSelectProfile: (profileId: string) => void;
  onSplitProfile: (profileId: string, splitBracketIndex: number) => void;
  onMergeProfiles: (firstId: string, secondId: string) => void;
  onReachLeftEdge?: () => void;
  historicalLoading?: boolean;
  resetViewSignal: number;
}

const DEFAULT_ZOOM_X = 0.76;
const MIN_ZOOM_X = 0.08;
const MAX_ZOOM_X = 4.5;

function intervalToMinutes(interval: CandleInterval): number {
  switch (interval) {
    case '1m':
      return 1;
    case '5m':
      return 5;
    case '15m':
      return 15;
    case '30m':
      return 30;
  }
}

function formatPrice(price: number, tickSize: number): string {
  return formatInstrumentPrice(price, tickSize);
}

function formatUtcTime(ms: number): string {
  const d = new Date(ms);
  const mon = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mon} ${day} ${hh}:${mm} UTC`;
}

export const TpoCanvasChart: React.FC<TpoCanvasChartProps> = ({
  profiles,
  bars1m,
  viewMode,
  candleInterval,
  tickSize,
  colors,
  display,
  activeTool,
  selectedProfileId,
  lastPrice,
  onSelectProfile,
  onSplitProfile,
  onMergeProfiles,
  onReachLeftEdge,
  historicalLoading = false,
  resetViewSignal,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastAutoLoadAtRef = useRef<number>(0);

  const [size, setSize] = useState({ width: 960, height: 640 });
  const [zoomX, setZoomX] = useState(DEFAULT_ZOOM_X);
  const [panX, setPanX] = useState(0);
  const [autoScaleY, setAutoScaleY] = useState(true);
  const [manualPriceRange, setManualPriceRange] = useState<{
    min: number;
    max: number;
  } | null>(null);

  const isCompactMobile = size.width < 640;
  const extraAxisW = tickSize < 0.0001 ? 22 : tickSize < 0.01 ? 10 : 0;
  const priceAxisWidth = (isCompactMobile ? 62 : 82) + extraAxisW;
  const timeAxisHeight = isCompactMobile ? 24 : 28;

  const hoverRef = useRef<HoveredInspection | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{
    startDist: number;
    startMidX: number;
    startMidY: number;
    initialZoomX: number;
    initialPanX: number;
    initialPriceMin: number;
    initialPriceMax: number;
  } | null>(null);

  const dragStateRef = useRef<{
    mode: 'chart' | 'price-axis' | 'time-axis';
    startX: number;
    startY: number;
    initialPanX: number;
    initialZoomX: number;
    initialPriceMin: number;
    initialPriceMax: number;
    moved: boolean;
  } | null>(null);

  const aggregatedCandles = useMemo(() => {
    if (viewMode !== 'candles') return [];
    return aggregateKlineBars(bars1m, intervalToMinutes(candleInterval));
  }, [bars1m, viewMode, candleInterval]);

  useEffect(() => {
    setPanX(0);
    setZoomX(DEFAULT_ZOOM_X);
    setAutoScaleY(true);
    setManualPriceRange(null);
  }, [resetViewSignal]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(240, Math.floor(entry.contentRect.width));
        const h = Math.max(180, Math.floor(entry.contentRect.height));
        setSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const plotWidth = Math.max(120, size.width - priceAxisWidth);
  const plotHeight = Math.max(120, size.height - timeAxisHeight);

  // Compute horizontal layout slots for TPO & Combined modes (compact-aware on mobile)
  const profileLayouts = useMemo<ProfileSlotLayout[]>(() => {
    if (viewMode === 'candles' || profiles.length === 0) return [];

    const densityFactor = isCompactMobile ? 0.78 : 1.0;
    const effZoom = zoomX * densityFactor;
    const cellWidth = Math.max(4, Math.round(11 * effZoom));
    const volWidth = display.showVolumeProfile
      ? Math.round((isCompactMobile ? 38 : 58) * Math.sqrt(zoomX))
      : 0;
    const ibZoneWidth = display.showInitialBalance ? (isCompactMobile ? 8 : 10) : 4;
    const sessionGap = Math.round((isCompactMobile ? 14 : 24) * zoomX);

    const slotWidths = profiles.map((p) => {
      let maxCols = 4;
      if (display.unfoldLetters) {
        maxCols = Math.max(4, p.brackets.length);
      } else {
        for (const r of p.rows) {
          if (r.tpoCount > maxCols) maxCols = r.tpoCount;
        }
      }
      const maxCap = Math.round((isCompactMobile ? 260 : 520) * zoomX);
      const tpoWidth = Math.min(maxCap, maxCols * cellWidth + 12);
      const candleSpanWidth =
        viewMode === 'combined'
          ? Math.max(
              isCompactMobile ? 64 : 90,
              p.brackets.length * Math.max(4, Math.round(8 * effZoom)) + 12
            )
          : 0;
      return volWidth + ibZoneWidth + tpoWidth + candleSpanWidth + sessionGap;
    });

    const totalWidth = slotWidths.reduce((acc, w) => acc + w, 0);
    const rightMargin = isCompactMobile ? 12 : 28;
    const rightAnchor = plotWidth - rightMargin + panX;
    let cursorX = rightAnchor - totalWidth;

    return profiles.map((p, idx) => {
      const w = slotWidths[idx];
      const xStart = cursorX;
      const xEnd = cursorX + w - sessionGap;
      const volLeft = xStart + 2;
      const volRight = volLeft + volWidth;
      const ibX = volRight + Math.floor(ibZoneWidth / 2);
      const tpoLeft = volRight + ibZoneWidth + 2;

      let maxCols = 4;
      if (display.unfoldLetters) {
        maxCols = Math.max(4, p.brackets.length);
      } else {
        for (const r of p.rows) {
          if (r.tpoCount > maxCols) maxCols = r.tpoCount;
        }
      }
      const maxCap = Math.round((isCompactMobile ? 260 : 520) * zoomX);
      const tpoWidth = Math.min(maxCap, maxCols * cellWidth + 12);
      const tpoRight = tpoLeft + tpoWidth;
      const candlesLeft = viewMode === 'combined' ? tpoRight + 6 : tpoRight;
      const candlesRight = xEnd;

      cursorX += w;

      return {
        profile: p,
        index: idx,
        xStart,
        xEnd,
        volLeft,
        volRight,
        ibX,
        tpoLeft,
        tpoRight,
        candlesLeft,
        candlesRight,
        cellWidth,
      };
    });
  }, [
    profiles,
    viewMode,
    zoomX,
    panX,
    plotWidth,
    isCompactMobile,
    display.showVolumeProfile,
    display.showInitialBalance,
    display.unfoldLetters,
  ]);

  const candleBarSpacing = Math.max(3, Math.round((isCompactMobile ? 7 : 9) * zoomX));
  const candleRightOffset =
    plotWidth - (display.showVolumeProfile ? (isCompactMobile ? 64 : 105) : 18) + panX;

  // Lookahead prefetch: trigger older history fetch 1.25x viewport widths BEFORE reaching the left edge
  useEffect(() => {
    if (!onReachLeftEdge || historicalLoading) return;
    if (panX <= 40 && zoomX >= DEFAULT_ZOOM_X) return;

    let leftMostX = -Infinity;
    if (viewMode === 'candles') {
      if (aggregatedCandles.length > 0) {
        leftMostX =
          candleRightOffset - (aggregatedCandles.length - 1) * candleBarSpacing;
      }
    } else if (profileLayouts.length > 0) {
      leftMostX = profileLayouts[0].xStart;
    }

    const prefetchThreshold = -Math.max(400, plotWidth * 1.25);
    if (leftMostX > prefetchThreshold && Date.now() - lastAutoLoadAtRef.current > 450) {
      lastAutoLoadAtRef.current = Date.now();
      onReachLeftEdge();
    }
  }, [
    panX,
    zoomX,
    plotWidth,
    viewMode,
    profileLayouts,
    aggregatedCandles.length,
    candleRightOffset,
    candleBarSpacing,
    historicalLoading,
    onReachLeftEdge,
  ]);

  const effectivePriceRange = useMemo(() => {
    if (!autoScaleY && manualPriceRange && manualPriceRange.max > manualPriceRange.min) {
      return manualPriceRange;
    }

    let minP = Infinity;
    let maxP = -Infinity;

    if (viewMode === 'candles') {
      const n = aggregatedCandles.length;
      for (let i = 0; i < n; i++) {
        const x = candleRightOffset - (n - 1 - i) * candleBarSpacing;
        if (x < -candleBarSpacing || x > plotWidth + candleBarSpacing) continue;
        const c = aggregatedCandles[i];
        if (c.low < minP) minP = c.low;
        if (c.high > maxP) maxP = c.high;
      }
    } else {
      for (const slot of profileLayouts) {
        if (slot.xEnd < 0 || slot.xStart > plotWidth) continue;
        if (slot.profile.lowPrice < minP) minP = slot.profile.lowPrice;
        if (slot.profile.highPrice + tickSize > maxP) {
          maxP = slot.profile.highPrice + tickSize;
        }
      }
    }

    if (minP === Infinity || maxP === -Infinity) {
      if (profiles.length > 0) {
        const latest = profiles[profiles.length - 1];
        minP = latest.lowPrice;
        maxP = latest.highPrice + tickSize;
      } else if (bars1m.length > 0) {
        const latest = bars1m[bars1m.length - 1];
        const padRange = Math.max(tickSize * 10, latest.close * 0.01);
        minP = latest.low - padRange;
        maxP = latest.high + padRange;
      } else if (lastPrice !== null && lastPrice > 0) {
        minP = lastPrice * 0.98;
        maxP = lastPrice * 1.02;
      } else {
        minP = 95;
        maxP = 105;
      }
    }

    const span = Math.max(tickSize * 6, maxP - minP);
    const pad = span * 0.08;
    return {
      min: minP - pad,
      max: maxP + pad,
    };
  }, [
    autoScaleY,
    manualPriceRange,
    viewMode,
    aggregatedCandles,
    candleRightOffset,
    candleBarSpacing,
    plotWidth,
    profileLayouts,
    profiles,
    bars1m,
    lastPrice,
    tickSize,
  ]);

  const priceToY = useCallback(
    (price: number): number => {
      const span = Math.max(1e-6, effectivePriceRange.max - effectivePriceRange.min);
      return ((effectivePriceRange.max - price) / span) * plotHeight;
    },
    [effectivePriceRange, plotHeight]
  );

  const yToPrice = useCallback(
    (y: number): number => {
      const span = Math.max(1e-6, effectivePriceRange.max - effectivePriceRange.min);
      return effectivePriceRange.max - (y / plotHeight) * span;
    },
    [effectivePriceRange, plotHeight]
  );

  // Draw Base Layer Canvas
  useEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = colors.background;
    ctx.fillRect(0, 0, size.width, size.height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotWidth, plotHeight);
    ctx.clip();

    const priceSpan = effectivePriceRange.max - effectivePriceRange.min;
    const rawStep = priceSpan / Math.max(4, Math.floor(plotHeight / (isCompactMobile ? 48 : 56)));
    const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1e-10, rawStep))));
    const norm = rawStep / mag;
    const niceStep = Number(
      ((norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag).toPrecision(8)
    );
    const firstGridPrice = Math.ceil(effectivePriceRange.min / niceStep) * niceStep;

    if (display.showGrid) {
      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let p = firstGridPrice; p <= effectivePriceRange.max; p += niceStep) {
        const y = Math.round(priceToY(p)) + 0.5;
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
      }
      ctx.stroke();
    }

    const rowPxHeight = Math.abs(priceToY(0) - priceToY(tickSize));

    if (viewMode === 'tpo' || viewMode === 'combined') {
      for (let sIdx = 0; sIdx < profileLayouts.length; sIdx++) {
        const slot = profileLayouts[sIdx];
        const prof = slot.profile;

        if (display.showSinglePrints && prof.singlePrintZones.length > 0) {
          for (const sp of prof.singlePrintZones) {
            const yTop = priceToY(sp.highPrice);
            const yBot = priceToY(sp.lowPrice);
            if (yBot < 0 || yTop > plotHeight) continue;

            let rayEndX = plotWidth;
            if (sp.filledTime !== null) {
              const filledSlot = profileLayouts.find(
                (sl) =>
                  sl.index > sIdx &&
                  sp.filledTime! >= sl.profile.startTime &&
                  sp.filledTime! < sl.profile.endTime
              );
              if (filledSlot) rayEndX = filledSlot.xStart;
            }
            const startX = Math.max(0, slot.tpoLeft);
            if (rayEndX > startX) {
              ctx.fillStyle = colors.singlePrintFill;
              ctx.fillRect(
                startX,
                yTop,
                Math.min(plotWidth, rayEndX) - startX,
                Math.max(1.5, yBot - yTop)
              );
            }
          }
        }

        if (display.showNakedPOC && (prof.isNakedPOC || prof.pocTestedTime !== null)) {
          const yPoc = Math.round(priceToY(prof.pocPrice + tickSize * 0.5)) + 0.5;
          if (yPoc >= 0 && yPoc <= plotHeight) {
            let rayEndX = plotWidth;
            if (!prof.isNakedPOC && prof.pocTestedTime !== null) {
              const testedSlot = profileLayouts.find(
                (sl) =>
                  sl.index > sIdx &&
                  prof.pocTestedTime! >= sl.profile.startTime &&
                  prof.pocTestedTime! < sl.profile.endTime
              );
              if (testedSlot) rayEndX = testedSlot.xStart;
            }

            if (rayEndX > slot.xEnd) {
              ctx.save();
              ctx.strokeStyle = prof.isNakedPOC
                ? colors.nakedPocLine
                : 'rgba(251, 113, 133, 0.35)';
              ctx.lineWidth = prof.isNakedPOC ? 1.5 : 1;
              ctx.setLineDash(prof.isNakedPOC ? [5, 4] : [2, 4]);
              ctx.beginPath();
              ctx.moveTo(Math.max(0, slot.tpoRight), yPoc);
              ctx.lineTo(Math.min(plotWidth, rayEndX), yPoc);
              ctx.stroke();

              if (prof.isNakedPOC && plotWidth - slot.tpoRight > 40) {
                ctx.fillStyle = colors.nakedPocLine;
                ctx.font = `600 ${isCompactMobile ? 9 : 10}px "JetBrains Mono", monospace`;
                ctx.textAlign = 'right';
                ctx.fillText(
                  `nPOC ${formatPrice(prof.pocPrice, tickSize)}`,
                  plotWidth - 4,
                  yPoc - 4
                );
              }
              ctx.restore();
            }
          }
        }
      }

      const cellWidthSample = profileLayouts[0]?.cellWidth ?? 10;
      const fontSize = Math.max(
        7,
        Math.min(12, Math.floor(Math.min(rowPxHeight * 0.85, cellWidthSample * 1.05)))
      );
      const renderLettersText = rowPxHeight >= 6.8 && slotCellCanRead(cellWidthSample);

      for (const slot of profileLayouts) {
        if (slot.xEnd < -20 || slot.xStart > plotWidth + 20) continue;
        const prof = slot.profile;
        const isSelected = prof.id === selectedProfileId;

        ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.45)' : colors.grid;
        ctx.lineWidth = isSelected ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(slot.xStart) + 0.5, 0);
        ctx.lineTo(Math.round(slot.xStart) + 0.5, plotHeight);
        ctx.stroke();

        if (isSelected) {
          ctx.fillStyle = 'rgba(56, 189, 248, 0.03)';
          ctx.fillRect(slot.xStart, 0, slot.xEnd - slot.xStart, plotHeight);
        }

        const yVahTop = priceToY(prof.vahPrice + tickSize);
        const yValBot = priceToY(prof.valPrice);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
        ctx.fillRect(
          slot.tpoLeft - 2,
          yVahTop,
          slot.tpoRight - slot.tpoLeft + 4,
          Math.max(2, yValBot - yVahTop)
        );

        if (display.showInitialBalance) {
          const yHigh = priceToY(prof.highPrice + tickSize);
          const yLow = priceToY(prof.lowPrice);
          const yIbHigh = priceToY(prof.ibHigh + tickSize * 0.2);
          const yIbLow = priceToY(prof.ibLow);

          ctx.strokeStyle = 'rgba(168, 85, 247, 0.32)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(slot.ibX, yHigh);
          ctx.lineTo(slot.ibX, yLow);
          ctx.stroke();

          ctx.strokeStyle = colors.ibBar;
          ctx.lineWidth = isCompactMobile ? 3 : 4;
          ctx.beginPath();
          ctx.moveTo(slot.ibX, yIbHigh);
          ctx.lineTo(slot.ibX, yIbLow);
          ctx.stroke();
        }

        if (display.showVolumeProfile && slot.volRight > slot.volLeft) {
          let maxRowVol = 0;
          for (const r of prof.rows) {
            if (r.volume > maxRowVol) maxRowVol = r.volume;
          }
          const availVolW = slot.volRight - slot.volLeft - 2;
          if (maxRowVol > 0 && availVolW > 4) {
            for (const r of prof.rows) {
              if (r.volume <= 0) continue;
              const yTop = priceToY(r.price + tickSize);
              const yBot = priceToY(r.price);
              if (yBot < 0 || yTop > plotHeight) continue;
              const barH = Math.max(1, yBot - yTop - (rowPxHeight > 4 ? 0.8 : 0));
              const totalW = (r.volume / maxRowVol) * availVolW;

              if (display.showDeltaColoring) {
                const buyW = (r.buyVolume / maxRowVol) * availVolW;
                const sellW = (r.sellVolume / maxRowVol) * availVolW;
                ctx.fillStyle = colors.volumeBuyDelta;
                ctx.fillRect(slot.volRight - buyW, yTop, buyW, barH);
                ctx.fillStyle = colors.volumeSellDelta;
                ctx.fillRect(slot.volRight - buyW - sellW, yTop, sellW, barH);
              } else {
                ctx.fillStyle = r.inVolumeValueArea
                  ? colors.volumeVaBar
                  : colors.volumeOutBar;
                ctx.fillRect(slot.volRight - totalW, yTop, totalW, barH);
              }

              if (r.isVPOC) {
                ctx.strokeStyle = colors.pocLine;
                ctx.lineWidth = 1;
                ctx.strokeRect(slot.volRight - totalW, yTop, totalW, barH);
              }
            }
          }
        }

        ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';

        for (const r of prof.rows) {
          if (r.tpoCount === 0) continue;
          const yTop = priceToY(r.price + tickSize);
          const yBot = priceToY(r.price);
          if (yBot < -4 || yTop > plotHeight + 4) continue;
          const yMid = (yTop + yBot) * 0.5;
          const blockH = Math.max(1.2, yBot - yTop - (rowPxHeight > 5 ? 1 : 0));

          if (display.showPOC && r.isPOC) {
            ctx.fillStyle = 'rgba(245, 158, 11, 0.20)';
            ctx.fillRect(
              slot.tpoLeft - 1,
              yTop,
              Math.min(slot.tpoRight - slot.tpoLeft, r.tpoCount * slot.cellWidth + 8),
              Math.max(2, yBot - yTop)
            );
          }

          for (let cIdx = 0; cIdx < r.letters.length; cIdx++) {
            const cell = r.letters[cIdx];
            const colIndex = display.unfoldLetters ? cell.bracketIndex : cIdx;
            const cellX = slot.tpoLeft + colIndex * slot.cellWidth;
            if (cellX > slot.tpoRight - 2) break;

            let color = r.inValueArea ? colors.tpoValueArea : colors.tpoOutValueArea;
            if (display.showPeriodColors) {
              color = getPeriodColor(cell.bracketIndex);
            } else if (r.isPOC && display.showPOC) {
              color = colors.pocLine;
            } else if (r.isSinglePrint && display.showSinglePrints) {
              color = colors.nakedPocLine;
            }

            if (renderLettersText) {
              if (cell.isSessionOpen || cell.isSessionClose) {
                ctx.fillStyle = cell.isSessionOpen
                  ? 'rgba(34, 197, 94, 0.28)'
                  : 'rgba(249, 115, 22, 0.28)';
                ctx.fillRect(cellX, yTop + 0.5, slot.cellWidth - 1, blockH);
              }
              ctx.fillStyle = color;
              ctx.fillText(cell.letter, cellX + slot.cellWidth * 0.5, yMid + 0.5);
            } else {
              ctx.fillStyle = color;
              ctx.fillRect(
                cellX,
                yTop,
                Math.max(2, slot.cellWidth - (slot.cellWidth > 5 ? 1 : 0)),
                blockH
              );
            }
          }
        }

        const yOpen = priceToY(prof.openPrice);
        ctx.fillStyle = colors.openMarker;
        ctx.beginPath();
        ctx.moveTo(slot.tpoLeft - 5, yOpen - 3.5);
        ctx.lineTo(slot.tpoLeft - 1, yOpen);
        ctx.lineTo(slot.tpoLeft - 5, yOpen + 3.5);
        ctx.closePath();
        ctx.fill();

        const lastColCount = display.unfoldLetters
          ? prof.brackets.length
          : Math.max(1, ...prof.rows.map((r) => r.tpoCount));
        const closeX = Math.min(
          slot.tpoRight,
          slot.tpoLeft + lastColCount * slot.cellWidth + 4
        );
        const yClose = priceToY(prof.closePrice);
        ctx.fillStyle = colors.closeMarker;
        ctx.beginPath();
        ctx.moveTo(closeX + 4.5, yClose - 3.5);
        ctx.lineTo(closeX, yClose);
        ctx.lineTo(closeX + 4.5, yClose + 3.5);
        ctx.closePath();
        ctx.fill();

        if (display.showValueAreaLines) {
          const yVah = Math.round(priceToY(prof.vahPrice + tickSize)) + 0.5;
          const yVal = Math.round(priceToY(prof.valPrice)) + 0.5;

          ctx.strokeStyle = colors.vahLine;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(slot.tpoLeft - 2, yVah);
          ctx.lineTo(slot.xEnd, yVah);
          ctx.stroke();

          ctx.strokeStyle = colors.valLine;
          ctx.beginPath();
          ctx.moveTo(slot.tpoLeft - 2, yVal);
          ctx.lineTo(slot.xEnd, yVal);
          ctx.stroke();
        }

        if (display.showPOC) {
          const yPoc = Math.round(priceToY(prof.pocPrice + tickSize * 0.5)) + 0.5;
          ctx.strokeStyle = colors.pocLine;
          ctx.lineWidth = 1.75;
          ctx.beginPath();
          ctx.moveTo(slot.volLeft, yPoc);
          ctx.lineTo(slot.xEnd, yPoc);
          ctx.stroke();
        }

        if (display.showPoorHighLow) {
          ctx.save();
          ctx.strokeStyle = colors.poorExtremeLine;
          ctx.fillStyle = colors.poorExtremeLine;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 3]);
          ctx.font = '600 9px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';

          if (prof.isPoorHigh) {
            const yPh = Math.round(priceToY(prof.highPrice + tickSize)) + 0.5;
            ctx.beginPath();
            ctx.moveTo(slot.tpoLeft, yPh);
            ctx.lineTo(slot.tpoRight, yPh);
            ctx.stroke();
            ctx.fillText('POOR HI', slot.tpoLeft + 2, yPh - 5);
          }
          if (prof.isPoorLow) {
            const yPl = Math.round(priceToY(prof.lowPrice)) + 0.5;
            ctx.beginPath();
            ctx.moveTo(slot.tpoLeft, yPl);
            ctx.lineTo(slot.tpoRight, yPl);
            ctx.stroke();
            ctx.fillText('POOR LO', slot.tpoLeft + 2, yPl + 10);
          }
          ctx.restore();
        }

        if (
          display.showDevelopingPOC &&
          prof.developingSeries.length > 1 &&
          (display.unfoldLetters || viewMode === 'combined')
        ) {
          ctx.save();
          ctx.strokeStyle = colors.developingPocLine;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          const series = prof.developingSeries;
          for (let dIdx = 0; dIdx < series.length; dIdx++) {
            const pt = series[dIdx];
            const px =
              viewMode === 'combined'
                ? slot.candlesLeft +
                  ((dIdx + 0.5) / Math.max(1, prof.brackets.length)) *
                    (slot.candlesRight - slot.candlesLeft)
                : slot.tpoLeft + (dIdx + 0.5) * slot.cellWidth;
            const py = priceToY(pt.poc + tickSize * 0.5);
            if (dIdx === 0) ctx.moveTo(px, py);
            else {
              const prevPy = priceToY(series[dIdx - 1].poc + tickSize * 0.5);
              ctx.lineTo(px, prevPy);
              ctx.lineTo(px, py);
            }
          }
          ctx.stroke();
          ctx.restore();
        }

        if (viewMode === 'combined' && prof.brackets.length > 0) {
          const spanW = Math.max(20, slot.candlesRight - slot.candlesLeft);
          const stepW = spanW / prof.brackets.length;
          const bodyW = Math.max(2, Math.min(12, stepW * 0.68));

          for (let bIdx = 0; bIdx < prof.brackets.length; bIdx++) {
            const br = prof.brackets[bIdx];
            const cx = slot.candlesLeft + (bIdx + 0.5) * stepW;
            const yO = priceToY(br.open);
            const yC = priceToY(br.close);
            const yH = priceToY(br.high);
            const yL = priceToY(br.low);
            const isUp = br.close >= br.open;

            ctx.strokeStyle = isUp ? colors.candleUp : colors.candleDown;
            ctx.fillStyle = isUp ? colors.candleUp : colors.candleDown;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(Math.round(cx) + 0.5, yH);
            ctx.lineTo(Math.round(cx) + 0.5, yL);
            ctx.stroke();

            const top = Math.min(yO, yC);
            const h = Math.max(1.5, Math.abs(yC - yO));
            ctx.fillRect(cx - bodyW * 0.5, top, bodyW, h);
          }
        }
      }
    } else {
      const n = aggregatedCandles.length;
      const bodyW = Math.max(1.5, Math.min(18, candleBarSpacing * 0.7));

      const timeToCandleX = (timeMs: number): number => {
        if (n === 0) return 0;
        const intervalMs = intervalToMinutes(candleInterval) * 60_000;
        const lastOpen = aggregatedCandles[n - 1].openTime;
        const diffBars = (lastOpen - timeMs) / intervalMs;
        return candleRightOffset - diffBars * candleBarSpacing;
      };

      for (const prof of profiles) {
        const sx = timeToCandleX(prof.startTime);
        const ex = Math.min(
          plotWidth,
          timeToCandleX(
            prof.brackets.length > 0
              ? prof.brackets[prof.brackets.length - 1].closeTime
              : prof.endTime
          )
        );
        if (ex < -100 && !prof.isNakedPOC) continue;

        if (sx >= 0 && sx <= plotWidth) {
          ctx.save();
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.20)';
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(Math.round(sx) + 0.5, 0);
          ctx.lineTo(Math.round(sx) + 0.5, plotHeight);
          ctx.stroke();
          ctx.restore();
        }

        const clampedSx = Math.max(0, sx);
        const clampedEx = Math.min(plotWidth, Math.max(clampedSx + 4, ex));

        if (clampedEx > clampedSx && sx < plotWidth) {
          if (display.showValueAreaLines) {
            const yVah = priceToY(prof.vahPrice + tickSize);
            const yVal = priceToY(prof.valPrice);
            ctx.fillStyle = 'rgba(56, 189, 248, 0.05)';
            ctx.fillRect(clampedSx, yVah, clampedEx - clampedSx, Math.max(1, yVal - yVah));

            ctx.strokeStyle = colors.vahLine;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(clampedSx, yVah);
            ctx.lineTo(clampedEx, yVah);
            ctx.stroke();

            ctx.strokeStyle = colors.valLine;
            ctx.beginPath();
            ctx.moveTo(clampedSx, yVal);
            ctx.lineTo(clampedEx, yVal);
            ctx.stroke();
          }

          if (display.showPOC) {
            const yPoc = Math.round(priceToY(prof.pocPrice + tickSize * 0.5)) + 0.5;
            ctx.strokeStyle = colors.pocLine;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(clampedSx, yPoc);
            ctx.lineTo(clampedEx, yPoc);
            ctx.stroke();
          }

          if (display.showDevelopingPOC && prof.developingSeries.length > 1) {
            ctx.strokeStyle = colors.developingPocLine;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            for (let i = 0; i < prof.developingSeries.length; i++) {
              const pt = prof.developingSeries[i];
              const px = timeToCandleX(pt.time);
              const py = priceToY(pt.poc + tickSize * 0.5);
              if (i === 0) ctx.moveTo(px, py);
              else {
                const prevPy = priceToY(prof.developingSeries[i - 1].poc + tickSize * 0.5);
                ctx.lineTo(px, prevPy);
                ctx.lineTo(px, py);
              }
            }
            ctx.stroke();
          }
        }

        if (display.showNakedPOC && prof.isNakedPOC) {
          const yPoc = Math.round(priceToY(prof.pocPrice + tickSize * 0.5)) + 0.5;
          ctx.save();
          ctx.strokeStyle = colors.nakedPocLine;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(Math.max(0, ex), yPoc);
          ctx.lineTo(plotWidth, yPoc);
          ctx.stroke();
          ctx.restore();
        }
      }

      for (let i = 0; i < n; i++) {
        const x = candleRightOffset - (n - 1 - i) * candleBarSpacing;
        if (x < -candleBarSpacing || x > plotWidth + candleBarSpacing) continue;
        const c = aggregatedCandles[i];
        const yO = priceToY(c.open);
        const yC = priceToY(c.close);
        const yH = priceToY(c.high);
        const yL = priceToY(c.low);
        const isUp = c.close >= brCloseFallback(c);

        ctx.strokeStyle = isUp ? colors.candleUp : colors.candleDown;
        ctx.fillStyle = isUp ? colors.candleUp : colors.candleDown;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, yH);
        ctx.lineTo(Math.round(x) + 0.5, yL);
        ctx.stroke();

        const top = Math.min(yO, yC);
        const h = Math.max(1.5, Math.abs(yC - yO));
        ctx.fillRect(x - bodyW * 0.5, top, bodyW, h);
      }

      if (display.showVolumeProfile && profiles.length > 0) {
        const activeProf =
          profiles.find((p) => p.id === selectedProfileId) ??
          profiles[profiles.length - 1];
        let maxVol = 0;
        for (const r of activeProf.rows) if (r.volume > maxVol) maxVol = r.volume;
        const maxBarW = isCompactMobile ? 50 : 84;
        if (maxVol > 0) {
          for (const r of activeProf.rows) {
            if (r.volume <= 0) continue;
            const yTop = priceToY(r.price + tickSize);
            const yBot = priceToY(r.price);
            if (yBot < 0 || yTop > plotHeight) continue;
            const barH = Math.max(1, yBot - yTop - 0.6);
            const w = (r.volume / maxVol) * maxBarW;
            ctx.fillStyle = r.inVolumeValueArea
              ? colors.volumeVaBar
              : colors.volumeOutBar;
            ctx.fillRect(plotWidth - w, yTop, w, barH);
          }
        }
      }
    }

    if (lastPrice !== null) {
      const yLast = Math.round(priceToY(lastPrice)) + 0.5;
      if (yLast >= 0 && yLast <= plotHeight) {
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, yLast);
        ctx.lineTo(plotWidth, yLast);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();

    // Right Price Axis
    ctx.fillStyle = '#0c1017';
    ctx.fillRect(plotWidth, 0, priceAxisWidth, size.height);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotWidth + 0.5, 0);
    ctx.lineTo(plotWidth + 0.5, size.height);
    ctx.stroke();

    ctx.fillStyle = colors.textMuted;
    ctx.font = `500 ${isCompactMobile ? 9.5 : 11}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (let p = firstGridPrice; p <= effectivePriceRange.max; p += niceStep) {
      const y = priceToY(p);
      if (y < 10 || y > plotHeight - 10) continue;
      ctx.strokeStyle = '#334155';
      ctx.beginPath();
      ctx.moveTo(plotWidth, Math.round(y) + 0.5);
      ctx.lineTo(plotWidth + 3.5, Math.round(y) + 0.5);
      ctx.stroke();
      ctx.fillText(formatPrice(p, tickSize), plotWidth + (isCompactMobile ? 5 : 8), y);
    }

    const refProfile =
      profiles.find((p) => p.id === selectedProfileId) ??
      profiles[profiles.length - 1] ??
      null;

    const drawAxisBadge = (price: number, bg: string, fg: string) => {
      const y = priceToY(price);
      if (y < 8 || y > plotHeight - 8) return;
      ctx.fillStyle = bg;
      ctx.fillRect(plotWidth + 1, y - 8.5, priceAxisWidth - 2, 17);
      ctx.fillStyle = fg;
      ctx.font = `600 ${isCompactMobile ? 9.5 : 10.5}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        formatPrice(price, tickSize),
        plotWidth + (isCompactMobile ? 4.5 : 6),
        y + 0.5
      );
    };

    if (refProfile) {
      if (display.showValueAreaLines) {
        drawAxisBadge(refProfile.vahPrice + tickSize, 'rgba(34, 211, 238, 0.18)', '#67e8f9');
        drawAxisBadge(refProfile.valPrice, 'rgba(129, 140, 248, 0.18)', '#a5b4fc');
      }
      if (display.showPOC) {
        drawAxisBadge(refProfile.pocPrice, 'rgba(245, 158, 11, 0.25)', '#fcd34d');
      }
    }

    if (lastPrice !== null) {
      drawAxisBadge(lastPrice, '#0284c7', '#f8fafc');
    }

    // Bottom Time / Session Axis
    ctx.fillStyle = '#0c1017';
    ctx.fillRect(0, plotHeight, plotWidth, timeAxisHeight);
    ctx.strokeStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(0, plotHeight + 0.5);
    ctx.lineTo(size.width, plotHeight + 0.5);
    ctx.stroke();

    ctx.font = `500 ${isCompactMobile ? 9.5 : 11}px "JetBrains Mono", monospace`;
    ctx.textBaseline = 'middle';

    if (viewMode === 'tpo' || viewMode === 'combined') {
      let lastLabelRight = -100;
      for (const slot of profileLayouts) {
        if (slot.xEnd < 0 || slot.xStart > plotWidth) continue;
        const center = Math.max(
          28,
          Math.min(plotWidth - 28, (slot.xStart + slot.xEnd) * 0.5)
        );
        if (center - 36 < lastLabelRight) continue;
        const isSel = slot.profile.id === selectedProfileId;
        ctx.fillStyle = isSel ? '#38bdf8' : colors.text;
        ctx.textAlign = 'center';
        const tag = slot.profile.isDeveloping
          ? isCompactMobile
            ? `${slot.profile.label}*`
            : `${slot.profile.label} • LIVE`
          : slot.profile.label;
        ctx.fillText(tag, center, plotHeight + timeAxisHeight * 0.5);
        lastLabelRight = center + ctx.measureText(tag).width * 0.5 + 10;
      }
    } else {
      const n = aggregatedCandles.length;
      const stepBars = Math.max(1, Math.ceil((isCompactMobile ? 84 : 110) / candleBarSpacing));
      ctx.fillStyle = colors.textMuted;
      ctx.textAlign = 'center';
      for (let i = n - 1; i >= 0; i -= stepBars) {
        const x = candleRightOffset - (n - 1 - i) * candleBarSpacing;
        if (x < 30 || x > plotWidth - 30) continue;
        const d = new Date(aggregatedCandles[i].openTime);
        const hh = String(d.getUTCHours()).padStart(2, '0');
        const mm = String(d.getUTCMinutes()).padStart(2, '0');
        const label =
          hh === '00' && mm === '00'
            ? `${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${d.getUTCDate()}`
            : `${hh}:${mm}`;
        ctx.fillText(label, x, plotHeight + timeAxisHeight * 0.5);
      }
    }
  }, [
    size,
    plotWidth,
    plotHeight,
    priceAxisWidth,
    timeAxisHeight,
    isCompactMobile,
    colors,
    display,
    viewMode,
    profileLayouts,
    aggregatedCandles,
    candleBarSpacing,
    candleRightOffset,
    candleInterval,
    profiles,
    selectedProfileId,
    lastPrice,
    effectivePriceRange,
    priceToY,
    tickSize,
  ]);

  // Draw Crosshair & Clamped Mobile-Safe HUD Overlay
  const drawOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    if (
      canvas.width !== Math.floor(size.width * dpr) ||
      canvas.height !== Math.floor(size.height * dpr)
    ) {
      canvas.width = Math.floor(size.width * dpr);
      canvas.height = Math.floor(size.height * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);

    const h = hoverRef.current;
    if (!h) return;

    if (h.x >= 0 && h.x <= plotWidth && h.y >= 0 && h.y <= plotHeight) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(Math.round(h.x) + 0.5, 0);
      ctx.lineTo(Math.round(h.x) + 0.5, plotHeight);
      ctx.moveTo(0, Math.round(h.y) + 0.5);
      ctx.lineTo(plotWidth, Math.round(h.y) + 0.5);
      ctx.stroke();
      ctx.restore();

      // Price Axis Crosshair Pill
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(plotWidth + 1, h.y - 9.5, priceAxisWidth - 2, 19);
      ctx.strokeStyle = '#475569';
      ctx.strokeRect(plotWidth + 1.5, h.y - 9, priceAxisWidth - 3, 18);
      ctx.fillStyle = '#f8fafc';
      ctx.font = `600 ${isCompactMobile ? 9.5 : 11}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        formatPrice(h.snappedTickPrice, tickSize),
        plotWidth + (isCompactMobile ? 4.5 : 6),
        h.y + 0.5
      );

      if (activeTool === 'split' && h.profile && h.letterCell && h.letterCell.bracketIndex > 0) {
        ctx.save();
        ctx.fillStyle = 'rgba(245, 158, 11, 0.92)';
        const badgeText = isCompactMobile
          ? `Split @ [${h.letterCell.letter}]`
          : `Click to Split "${h.profile.label}" at Period ${h.letterCell.letter}`;
        ctx.font = '600 11px Inter, sans-serif';
        const bw = Math.min(plotWidth - 12, ctx.measureText(badgeText).width + 18);
        const bx = Math.min(plotWidth - bw - 6, Math.max(6, h.x - bw * 0.5));
        const by = Math.max(8, h.y - 34);
        ctx.fillRect(bx, by, bw, 22);
        ctx.fillStyle = '#090c10';
        ctx.textAlign = 'center';
        ctx.fillText(badgeText, bx + bw * 0.5, by + 11.5);
        ctx.restore();
      }

      if (activeTool === 'merge' && h.mergePair) {
        const [first, second] = h.mergePair;
        ctx.save();
        ctx.fillStyle = 'rgba(56, 189, 248, 0.92)';
        const badgeText = isCompactMobile
          ? `Merge ${first.label}+${second.label}`
          : `Click to Merge "${first.label}" + "${second.label}"`;
        ctx.font = '600 11px Inter, sans-serif';
        const bw = Math.min(plotWidth - 12, ctx.measureText(badgeText).width + 18);
        const bx = Math.min(plotWidth - bw - 6, Math.max(6, h.x - bw * 0.5));
        const by = Math.max(8, h.y - 34);
        ctx.fillRect(bx, by, bw, 22);
        ctx.fillStyle = '#090c10';
        ctx.textAlign = 'center';
        ctx.fillText(badgeText, bx + bw * 0.5, by + 11.5);
        ctx.restore();
      }

      // Clamped HUD Tooltip (never exceeds plotWidth on mobile screens)
      ctx.save();
      const lines: string[] = [];
      if (h.profile && h.row) {
        const flags: string[] = [];
        if (h.row.isPOC) flags.push('POC');
        if (h.row.isVPOC) flags.push('VPOC');
        if (h.row.inValueArea) flags.push('VA');
        if (h.row.isSinglePrint) flags.push('SP');

        lines.push(
          `${h.profile.label} · $${formatPrice(h.row.price, tickSize)}${flags.length ? ` [${flags.join('·')}]` : ''}`
        );
        const maxLet = isCompactMobile ? 10 : 24;
        const letterStr = h.row.letters.map((c) => c.letter).join('');
        const shortLetters =
          letterStr.length > maxLet ? `${letterStr.slice(0, maxLet)}…` : letterStr;
        lines.push(
          `TPO ${h.row.tpoCount} (${shortLetters}) · Vol ${h.row.volume.toFixed(1)} · Δ ${h.row.delta >= 0 ? '+' : ''}${h.row.delta.toFixed(1)}`
        );
        if (h.letterCell) {
          lines.push(`[${h.letterCell.letter}] ${formatUtcTime(h.letterCell.openTime)}`);
        }
      } else if (h.candle) {
        const c = h.candle;
        const delta = c.takerBuyBaseVolume - (c.volume - c.takerBuyBaseVolume);
        lines.push(formatUtcTime(c.openTime));
        if (isCompactMobile) {
          lines.push(
            `O ${formatPrice(c.open, tickSize)} H ${formatPrice(c.high, tickSize)} L ${formatPrice(c.low, tickSize)} C ${formatPrice(c.close, tickSize)}`
          );
          lines.push(
            `Vol ${c.volume.toFixed(1)} · Δ ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}`
          );
        } else {
          lines.push(
            `O ${formatPrice(c.open, tickSize)}  H ${formatPrice(c.high, tickSize)}  L ${formatPrice(c.low, tickSize)}  C ${formatPrice(c.close, tickSize)}  Vol ${c.volume.toFixed(2)}  Δ ${delta >= 0 ? '+' : ''}${delta.toFixed(2)}`
          );
        }
      }

      if (lines.length > 0) {
        const hudFont = isCompactMobile ? 9.5 : 11;
        const lineStep = isCompactMobile ? 14 : 17;
        ctx.font = `500 ${hudFont}px "JetBrains Mono", monospace`;
        const maxAllowedW = Math.max(110, plotWidth - 14);
        let maxW = 0;
        for (const ln of lines) {
          const w = ctx.measureText(ln).width;
          if (w > maxW) maxW = w;
        }
        const boxW = Math.min(maxAllowedW, maxW + 16);
        const boxH = lines.length * lineStep + 10;
        ctx.fillStyle = 'rgba(15, 20, 28, 0.90)';
        ctx.strokeStyle = 'rgba(51, 65, 85, 0.85)';
        ctx.lineWidth = 1;
        ctx.fillRect(6, 6, boxW, boxH);
        ctx.strokeRect(6.5, 6.5, boxW - 1, boxH - 1);

        ctx.beginPath();
        ctx.rect(7, 7, boxW - 2, boxH - 2);
        ctx.clip();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        lines.forEach((ln, idx) => {
          ctx.fillStyle = idx === 0 ? '#f8fafc' : '#94a3b8';
          ctx.fillText(ln, 13, 11 + idx * lineStep);
        });
      }
      ctx.restore();
    }
  }, [size, plotWidth, plotHeight, priceAxisWidth, isCompactMobile, tickSize, activeTool]);

  const computeHoverInspection = useCallback(
    (x: number, y: number): HoveredInspection => {
      const rawPrice = yToPrice(y);
      const tickIdx = priceToTickIndex(rawPrice, tickSize);
      const snappedTickPrice = tickIdx * tickSize;

      let profile: TpoProfile | null = null;
      let row: TpoRow | null = null;
      let letterCell: TpoLetterCell | null = null;
      let candle: KlineBar | null = null;
      let mergePair: [TpoProfile, TpoProfile] | null = null;

      if (viewMode === 'tpo' || viewMode === 'combined') {
        const slot = profileLayouts.find((s) => x >= s.xStart && x <= s.xEnd) ?? null;
        if (slot) {
          profile = slot.profile;
          row = slot.profile.rows.find((r) => r.tickIndex === tickIdx) ?? null;
          if (row && x >= slot.tpoLeft && x <= slot.tpoRight) {
            const colIdx = Math.floor((x - slot.tpoLeft) / slot.cellWidth);
            if (display.unfoldLetters) {
              letterCell = row.letters.find((c) => c.bracketIndex === colIdx) ?? null;
            } else if (colIdx >= 0 && colIdx < row.letters.length) {
              letterCell = row.letters[colIdx];
            }
          }
          if (!letterCell && activeTool === 'split' && slot.profile.brackets.length > 1) {
            const rel = Math.max(
              0,
              Math.min(0.999, (x - slot.tpoLeft) / Math.max(1, slot.tpoRight - slot.tpoLeft))
            );
            const bIdx = Math.max(1, Math.floor(rel * slot.profile.brackets.length));
            const br = slot.profile.brackets[bIdx];
            if (br) {
              letterCell = {
                letter: br.letter,
                bracketIndex: bIdx,
                openTime: br.openTime,
              };
            }
          }
        }

        if (profileLayouts.length >= 2) {
          let bestDist = Infinity;
          for (let i = 0; i < profileLayouts.length - 1; i++) {
            const boundaryX =
              (profileLayouts[i].xEnd + profileLayouts[i + 1].xStart) * 0.5;
            const dist = Math.abs(x - boundaryX);
            if (dist < bestDist) {
              bestDist = dist;
              mergePair = [profileLayouts[i].profile, profileLayouts[i + 1].profile];
            }
          }
        }
      } else if (aggregatedCandles.length > 0) {
        const n = aggregatedCandles.length;
        const idx = n - 1 - Math.round((candleRightOffset - x) / candleBarSpacing);
        if (idx >= 0 && idx < n) {
          candle = aggregatedCandles[idx];
        }
      }

      return {
        x,
        y,
        price: rawPrice,
        snappedTickPrice,
        profile,
        row,
        letterCell,
        candle,
        mergePair,
      };
    },
    [
      yToPrice,
      tickSize,
      viewMode,
      profileLayouts,
      display.unfoldLetters,
      activeTool,
      aggregatedCandles,
      candleRightOffset,
      candleBarSpacing,
    ]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    e.currentTarget.setPointerCapture(e.pointerId);
    activePointersRef.current.set(e.pointerId, { x, y });

    // Multi-touch 2-finger pinch-to-zoom initialization
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchStateRef.current = {
        startDist: dist,
        startMidX: (pts[0].x + pts[1].x) * 0.5,
        startMidY: (pts[0].y + pts[1].y) * 0.5,
        initialZoomX: zoomX,
        initialPanX: panX,
        initialPriceMin: effectivePriceRange.min,
        initialPriceMax: effectivePriceRange.max,
      };
      dragStateRef.current = null;
      return;
    }

    const mode: 'chart' | 'price-axis' | 'time-axis' =
      x > plotWidth ? 'price-axis' : y > plotHeight ? 'time-axis' : 'chart';

    dragStateRef.current = {
      mode,
      startX: x,
      startY: y,
      initialPanX: panX,
      initialZoomX: zoomX,
      initialPriceMin: effectivePriceRange.min,
      initialPriceMax: effectivePriceRange.max,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x, y });
    }

    // Handle 2-finger touch pinch-to-zoom & pan
    if (activePointersRef.current.size === 2 && pinchStateRef.current) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const pinch = pinchStateRef.current;

      const scale = dist / pinch.startDist;
      const nextZoom = Math.max(
        MIN_ZOOM_X,
        Math.min(MAX_ZOOM_X, pinch.initialZoomX * scale)
      );
      const ratio = nextZoom / pinch.initialZoomX;
      const rightM = isCompactMobile ? 12 : 28;
      const distFromRight = plotWidth - rightM - pinch.startMidX + pinch.initialPanX;
      const panShift = midX - pinch.startMidX;
      const nextPan = distFromRight * ratio - (plotWidth - rightM - pinch.startMidX) + panShift;

      setZoomX(nextZoom);
      setPanX(nextPan);
      return;
    }

    const drag = dragStateRef.current;
    if (drag) {
      const dx = x - drag.startX;
      const dy = y - drag.startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        drag.moved = true;
      }

      if (drag.mode === 'chart') {
        setPanX(drag.initialPanX + dx);
        if (!autoScaleY) {
          const span = drag.initialPriceMax - drag.initialPriceMin;
          const priceShift = (dy / plotHeight) * span;
          setManualPriceRange({
            min: drag.initialPriceMin + priceShift,
            max: drag.initialPriceMax + priceShift,
          });
        }
      } else if (drag.mode === 'price-axis') {
        const factor = Math.pow(1.006, dy);
        const mid = (drag.initialPriceMax + drag.initialPriceMin) * 0.5;
        const halfSpan = Math.max(
          tickSize * 3,
          (drag.initialPriceMax - drag.initialPriceMin) * 0.5 * factor
        );
        setAutoScaleY(false);
        setManualPriceRange({
          min: mid - halfSpan,
          max: mid + halfSpan,
        });
      } else if (drag.mode === 'time-axis') {
        const nextZoom = Math.max(
          MIN_ZOOM_X,
          Math.min(MAX_ZOOM_X, drag.initialZoomX * Math.pow(1.005, dx))
        );
        setZoomX(nextZoom);
      }
    }

    hoverRef.current = computeHoverInspection(x, y);
    drawOverlay();
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }

    // If 1 finger remains after a 2-finger pinch, reset single-finger baseline cleanly
    if (activePointersRef.current.size === 1) {
      const [remPt] = Array.from(activePointersRef.current.values());
      dragStateRef.current = {
        mode: 'chart',
        startX: remPt.x,
        startY: remPt.y,
        initialPanX: panX,
        initialZoomX: zoomX,
        initialPriceMin: effectivePriceRange.min,
        initialPriceMax: effectivePriceRange.max,
        moved: true,
      };
    }

    const drag = dragStateRef.current;
    if (activePointersRef.current.size === 0) {
      dragStateRef.current = null;
    }

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (!drag || drag.moved) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    if (x > plotWidth || y > plotHeight) return;

    const info = computeHoverInspection(x, y);

    // On touch tap, keep inspection visible at tapped coordinate
    if (e.pointerType === 'touch') {
      hoverRef.current = info;
      drawOverlay();
    }

    if (activeTool === 'split' && info.profile && info.letterCell) {
      if (info.letterCell.bracketIndex > 0) {
        onSplitProfile(info.profile.id, info.letterCell.bracketIndex);
      }
      return;
    }

    if (activeTool === 'merge' && info.mergePair) {
      onMergeProfiles(info.mergePair[0].id, info.mergePair[1].id);
      return;
    }

    if (info.profile) {
      onSelectProfile(info.profile.id);
    }
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerType === 'touch') return;
    hoverRef.current = null;
    drawOverlay();
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x >= plotWidth) {
      setAutoScaleY(true);
      setManualPriceRange(null);
    } else {
      setPanX(0);
      setAutoScaleY(true);
      setManualPriceRange(null);
    }
  };

  // Attach non-passive wheel listener so preventDefault() never triggers passive warnings
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;

    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      if (x > plotWidth || e.ctrlKey || e.metaKey || e.altKey) {
        const anchorPrice = yToPrice(Math.min(plotHeight, Math.max(0, y)));
        const factor = e.deltaY > 0 ? 1.12 : 0.89;
        const newMin = anchorPrice - (anchorPrice - effectivePriceRange.min) * factor;
        const newMax = anchorPrice + (effectivePriceRange.max - anchorPrice) * factor;
        if (newMax - newMin >= tickSize * 4) {
          setAutoScaleY(false);
          setManualPriceRange({ min: newMin, max: newMax });
        }
        return;
      }

      const zoomFactor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextZoom = Math.max(MIN_ZOOM_X, Math.min(MAX_ZOOM_X, zoomX * zoomFactor));
      if (nextZoom !== zoomX) {
        const ratio = nextZoom / zoomX;
        const rightM = isCompactMobile ? 12 : 28;
        const distFromRight = plotWidth - rightM - x + panX;
        const nextPan = distFromRight * ratio - (plotWidth - rightM - x);
        setZoomX(nextZoom);
        setPanX(nextPan);
      }
    };

    canvas.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onNativeWheel);
  }, [
    plotWidth,
    plotHeight,
    yToPrice,
    effectivePriceRange,
    tickSize,
    zoomX,
    panX,
    isCompactMobile,
  ]);

  const cursorClass =
    activeTool === 'split'
      ? 'cursor-col-resize'
      : activeTool === 'merge'
        ? 'cursor-cell'
        : 'cursor-crosshair';

  return (
    <div
      ref={containerRef}
      id="tpo-chart-surface"
      className="relative w-full h-full select-none overflow-hidden bg-[#090c10]"
    >
      <canvas
        ref={baseCanvasRef}
        style={{ width: size.width, height: size.height }}
        className="absolute inset-0 block pointer-events-none"
      />
      <canvas
        ref={overlayCanvasRef}
        style={{ width: size.width, height: size.height, touchAction: 'none' }}
        aria-label="Crypto TPO and Volume Profile interactive chart canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={handleDoubleClick}
        className={`absolute inset-0 block ${cursorClass}`}
      />

      {historicalLoading && (
        <div className="absolute left-2 bottom-7 px-2 py-0.5 rounded bg-slate-900/90 border border-sky-500/35 text-[10px] font-mono-tabular text-sky-300 pointer-events-none">
          Loading history…
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          setAutoScaleY((prev) => {
            if (!prev) setManualPriceRange(null);
            return !prev;
          });
        }}
        title="Toggle automatic price axis scaling (or double-click price axis)"
        className={`absolute right-1 bottom-0.5 px-1.5 py-0.5 text-[9.5px] sm:text-[10px] font-mono-tabular font-semibold rounded border transition-colors ${
          autoScaleY
            ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
            : 'bg-slate-800/80 text-slate-400 border-slate-700 hover:text-slate-200'
        }`}
      >
        AUTO
      </button>
    </div>
  );
};

function slotCellCanRead(cellWidth: number): boolean {
  return cellWidth >= 6.5;
}

function brCloseFallback(c: KlineBar): number {
  return c.open;
}
