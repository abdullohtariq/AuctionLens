import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search, Sparkles, X } from 'lucide-react';
import {
  FEATURED_INSTRUMENTS,
  type CryptoInstrument,
} from '../core/instruments';
import type { MarketType } from '../core/types';
import { fetchExchangeUsdtSymbols } from '../services/binanceRest';

export interface SymbolSearchDialogProps {
  open: boolean;
  onClose: () => void;
  currentSymbol: string;
  market: MarketType;
  onSelectInstrument: (instrument: CryptoInstrument) => void;
}

const CATEGORIES: Array<CryptoInstrument['category'] | 'All Pairs'> = [
  'All Pairs',
  'Gold & Metals',
  'Major',
  'Layer 1',
  'DeFi & AI',
  'Meme',
  'TradFi',
];

const QUICK_CHIPS = [
  'BTCUSDT',
  'XAUUSDT',
  'PAXGUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'XAGUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'SUIUSDT',
];

export const SymbolSearchDialog: React.FC<SymbolSearchDialogProps> = ({
  open,
  onClose,
  currentSymbol,
  market,
  onSelectInstrument,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();

  const [query, setQuery] = useState('');
  const [category, setCategory] =
    useState<CryptoInstrument['category'] | 'All Pairs'>('All Pairs');
  const [catalog, setCatalog] = useState<CryptoInstrument[]>(FEATURED_INSTRUMENTS);
  const [loadingCatalog, setLoadingCatalog] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
      setQuery('');
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoadingCatalog(true);
    fetchExchangeUsdtSymbols(market)
      .then((items) => {
        if (active) setCatalog(items);
      })
      .finally(() => {
        if (active) setLoadingCatalog(false);
      });
    return () => {
      active = false;
    };
  }, [open, market]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleNativeClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleNativeClose);

    let cleanupFallback: (() => void) | null = null;
    if (
      typeof HTMLDialogElement !== 'undefined' &&
      !('closedBy' in HTMLDialogElement.prototype)
    ) {
      const outside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      let pressedOutside = false;
      const onDown = (e: PointerEvent) => {
        pressedOutside = e.target === dialog && outside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && e.target === dialog && outside(e)) {
          dialog.close();
        }
        pressedOutside = false;
      };
      dialog.addEventListener('pointerdown', onDown);
      dialog.addEventListener('pointerup', onUp);
      cleanupFallback = () => {
        dialog.removeEventListener('pointerdown', onDown);
        dialog.removeEventListener('pointerup', onUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleNativeClose);
      cleanupFallback?.();
    };
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return catalog.filter((item) => {
      if (category !== 'All Pairs' && item.category !== category) {
        return false;
      }
      if (!q) return true;
      return (
        item.symbol.toLowerCase().includes(q) ||
        item.baseAsset.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [catalog, category, query]);

  const quickItems = useMemo(() => {
    const bySym = new Map(catalog.map((c) => [c.symbol, c]));
    for (const f of FEATURED_INSTRUMENTS) {
      if (!bySym.has(f.symbol)) bySym.set(f.symbol, f);
    }
    return QUICK_CHIPS.map((s) => bySym.get(s)).filter(
      (x): x is CryptoInstrument => Boolean(x)
    );
  }, [catalog]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-[calc(100vw-1rem)] sm:w-full max-w-xl rounded-lg bg-[#0f141c] text-slate-100 border border-slate-700 shadow-2xl p-0 open:flex open:flex-col max-h-[86dvh]"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-[#131923] shrink-0">
        <div className="flex items-center gap-2">
          <h1 id={titleId} className="text-xs sm:text-sm font-semibold text-slate-100">
            Select Market (Crypto, Gold & Metals)
          </h1>
          <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px] font-mono-tabular">
            {market === 'spot' ? 'BINANCE SPOT' : 'USD-M PERP'} · {catalog.length} Pairs
          </span>
        </div>
        <form method="dialog">
          <button
            type="submit"
            value="close"
            aria-label="Close symbol selector"
            className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </form>
      </div>

      {/* Search Input & Quick Chips */}
      <div className="p-3 border-b border-slate-800 space-y-2.5 shrink-0 bg-[#111722]">
        <div className="relative">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Gold (XAU, PAXG, XAUT), Silver (XAG), BTC, ETH, SOL…"
            aria-label="Search cryptocurrency and gold pairs"
            className="w-full bg-[#161d29] border border-slate-700 rounded-md pl-9 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
          />
        </div>

        {/* Popular 1-Tap Quick Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
          {quickItems.map((inst) => {
            const active = inst.symbol === currentSymbol;
            const isGold =
              inst.symbol === 'XAUUSDT' ||
              inst.symbol === 'PAXGUSDT' ||
              inst.symbol === 'XAUTUSDT';
            const chipLabel =
              inst.symbol === 'XAUUSDT' ? 'GOLD (XAU)' : inst.baseAsset;
            return (
              <button
                key={inst.symbol}
                type="button"
                onClick={() => {
                  onSelectInstrument(inst);
                  onClose();
                }}
                className={`px-2 py-1 rounded text-[11px] font-mono-tabular font-semibold border shrink-0 transition-colors ${
                  active
                    ? 'bg-sky-500/25 text-sky-300 border-sky-400/60'
                    : isGold
                      ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40'
                      : 'bg-[#161d29] hover:bg-slate-800 text-slate-300 border-slate-800'
                }`}
              >
                {chipLabel}
              </button>
            );
          })}
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1 overflow-x-auto">
          {CATEGORIES.map((cat) => {
            const isGoldTab = cat === 'Gold & Metals';
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium shrink-0 transition-colors ${
                  category === cat
                    ? isGoldTab
                      ? 'bg-amber-500/25 text-amber-200 border border-amber-500/45'
                      : 'bg-slate-700 text-slate-100'
                    : isGoldTab
                      ? 'text-amber-300/90 hover:text-amber-200 hover:bg-amber-500/10'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                }`}
              >
                {cat}
              </button>
            );
          })}
          {loadingCatalog && (
            <span className="ml-auto text-[10px] text-sky-400 font-mono-tabular shrink-0">
              Syncing…
            </span>
          )}
        </div>
      </div>

      {/* Scrollable Instrument List */}
      <div className="flex-1 overflow-y-auto terminal-scroller divide-y divide-slate-800/60 text-xs min-h-[220px]">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-slate-500">
            No active USDT pairs matching &ldquo;{query}&rdquo;.
          </div>
        ) : (
          filtered.slice(0, 300).map((item) => {
            const isSelected = item.symbol === currentSymbol;
            const isPerpOnly =
              item.supportedMarkets &&
              item.supportedMarkets.length === 1 &&
              item.supportedMarkets[0] === 'perp';
            const isGoldMetal = item.category === 'Gold & Metals';

            return (
              <button
                key={item.symbol}
                type="button"
                onClick={() => {
                  onSelectInstrument(item);
                  onClose();
                }}
                className={`w-full flex items-center justify-between px-4 py-2.5 text-left transition-colors ${
                  isSelected
                    ? 'bg-sky-500/15 text-sky-200'
                    : 'hover:bg-[#161d29] text-slate-200'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`font-mono-tabular font-bold min-w-[6.5rem] shrink-0 ${
                      isGoldMetal ? 'text-amber-300' : 'text-slate-100'
                    }`}
                  >
                    {item.baseAsset}
                    <span className="text-slate-500 font-normal">/USDT</span>
                  </span>
                  {item.name !== item.baseAsset && (
                    <span className="text-slate-400 truncate">{item.name}</span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isPerpOnly && (
                    <span className="px-1.5 py-0.5 rounded bg-purple-500/15 text-[10px] text-purple-300 border border-purple-500/35 font-mono-tabular">
                      PERP
                    </span>
                  )}
                  {item.category !== 'All' && (
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] border ${
                        isGoldMetal
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                          : 'bg-slate-800/90 text-slate-400 border-slate-700/70'
                      }`}
                    >
                      {item.category}
                    </span>
                  )}
                  {isSelected && (
                    <span className="flex items-center gap-1 text-[10px] font-semibold text-sky-400">
                      <Sparkles className="w-3 h-3" aria-hidden="true" />
                      Active
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </dialog>
  );
};
