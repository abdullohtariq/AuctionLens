import React, { useCallback, useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

export interface MobileStatsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}

/**
 * Native top-layer swipeable drawer built on <dialog>, CSS scroll-snap,
 * scroll-driven backdrop fade, and IntersectionObserver state tracking.
 */
export const MobileStatsDrawer: React.FC<MobileStatsDrawerProps> = ({
  open,
  onOpenChange,
  children,
}) => {
  const drawerRef = useRef<HTMLDialogElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();

  const animateClose = useCallback(() => {
    const drawer = drawerRef.current;
    const scroller = scrollerRef.current;
    if (!drawer || !drawer.open || !scroller) {
      onOpenChange(false);
      return;
    }
    scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
  }, [onOpenChange]);

  // Open or close drawer when `open` prop changes
  useEffect(() => {
    const drawer = drawerRef.current;
    const scroller = scrollerRef.current;
    if (!drawer || !scroller) return;

    let cancelled = false;

    if (open && !drawer.open) {
      (async () => {
        drawer.showModal();
        if (
          typeof CSS === 'undefined' ||
          !CSS.supports('scroll-initial-target', 'nearest')
        ) {
          scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'instant' as ScrollBehavior });
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          );
        }
        if (!cancelled && drawer.open) {
          scroller.scrollTo({ left: 0, behavior: 'auto' });
        }
      })();
    } else if (!open && drawer.open) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: 'auto' });
    }

    return () => {
      cancelled = true;
    };
  }, [open]);

  // IntersectionObserver + scroll backdrop fallback + light-dismiss & Escape handlers
  useEffect(() => {
    const drawer = drawerRef.current;
    const scroller = scrollerRef.current;
    const sheet = sheetRef.current;
    if (!drawer || !scroller || !sheet) return;

    const visibleThreshold = 1 / Math.max(320, window.innerWidth);
    let hasEnteredOnce = false;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry || !drawer.open) return;
        if (entry.intersectionRatio > 0.5) {
          hasEnteredOnce = true;
        }
        if (hasEnteredOnce && entry.intersectionRatio < visibleThreshold) {
          hasEnteredOnce = false;
          drawer.close();
          onOpenChange(false);
        }
      },
      { root: drawer, threshold: [visibleThreshold, 0.6, 1] }
    );
    observer.observe(sheet);

    // Fallback for browsers without scroll-driven animation-timeline
    let onScrollFallback: (() => void) | null = null;
    if (typeof CSS === 'undefined' || !CSS.supports('animation-timeline: scroll()')) {
      onScrollFallback = () => {
        const w = Math.max(1, sheet.offsetWidth);
        const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / w));
        drawer.style.setProperty('--drawer-backdrop', String(ratio));
      };
      scroller.addEventListener('scroll', onScrollFallback, { passive: true });
    }

    const onDialogClick = (e: MouseEvent) => {
      if (!sheet.contains(e.target as Node)) {
        animateClose();
      }
    };

    const onCancel = (e: Event) => {
      if (e.cancelable) {
        e.preventDefault();
        animateClose();
      } else {
        onOpenChange(false);
      }
    };

    const onNativeClose = () => {
      hasEnteredOnce = false;
      drawer.returnValue = '';
      onOpenChange(false);
    };

    drawer.addEventListener('click', onDialogClick);
    drawer.addEventListener('cancel', onCancel);
    drawer.addEventListener('close', onNativeClose);

    return () => {
      observer.disconnect();
      if (onScrollFallback) {
        scroller.removeEventListener('scroll', onScrollFallback);
      }
      drawer.removeEventListener('click', onDialogClick);
      drawer.removeEventListener('cancel', onCancel);
      drawer.removeEventListener('close', onNativeClose);
    };
  }, [animateClose, onOpenChange]);

  return (
    <dialog
      ref={drawerRef}
      id="mobile-stats-drawer"
      aria-labelledby={titleId}
      className="Drawer lg:hidden"
    >
      <div ref={scrollerRef} className="Drawer-scroller">
        <div ref={sheetRef} className="Drawer-sheet">
          <div className="flex items-center justify-between px-3.5 py-2.5 bg-[#131923] border-b border-slate-800 sticky top-0 z-10">
            <h2 id={titleId} className="text-xs font-semibold uppercase tracking-wider text-sky-400">
              Session Auction Stats
            </h2>
            <button
              type="button"
              {...({ autofocus: '' } as Record<string, string>)}
              aria-label="Close session stats drawer"
              onClick={animateClose}
              className="p-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-300"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0">{children}</div>
        </div>
      </div>
    </dialog>
  );
};
