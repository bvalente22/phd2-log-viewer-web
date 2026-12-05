import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Click-to-open ⓘ popover. The panel is portalled to <body> and placed with
 * fixed coordinates under the trigger, so it escapes the issue table's
 * `overflow: hidden` cells. Closes on Escape, an outside pointerdown, scroll
 * or resize. The trigger's `title` gives the same summary on hover.
 */
export function InfoPopover({
  title,
  ariaLabel,
  width = 320,
  triggerClassName = '',
  label,
  children,
}: {
  title?: string;
  /** Text after the ⓘ on the trigger. */
  label?: string;
  ariaLabel: string;
  width?: number;
  triggerClassName?: string;
  children: ReactNode;
}) {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const onDown = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!panelRef.current?.contains(n) && !btnRef.current?.contains(n)) close();
    };
    const onScroll = (e: Event) => {
      if (!panelRef.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [pos]);

  const toggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (pos) { setPos(null); return; }
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPos({ left, top: r.bottom + 4 });
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        title={title}
        aria-label={ariaLabel}
        aria-expanded={pos != null}
        className={`inline-flex items-center justify-center leading-none ${triggerClassName}`}
      >
        ⓘ{label ? <span className="ms-1">{label}</span> : null}
      </button>
      {pos && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={ariaLabel}
          className="nh fixed z-50 rounded border border-slate-700 bg-slate-900 p-3 text-xs text-slate-200 shadow-lg"
          style={{ left: pos.left, top: pos.top, width }}
          onClick={(e) => e.stopPropagation()}
        >
          {children}
        </div>,
        document.body,
      )}
    </>
  );
}
