import { useCallback, useRef, useState } from 'react';
import type React from 'react';

/**
 * Enables smooth X & Y axis click-and-drag panning on any `overflow-auto` container
 * (e.g. wide/tall Markdown tables, Excel grids, CSV tables) while preserving normal clicks.
 */
export function useDragPanScroll<T extends HTMLElement = HTMLDivElement>() {
  const containerRef = useRef<T | null>(null);
  const [dragging, setDragging] = useState(false);

  const onMouseDown = useCallback((e: React.MouseEvent<T>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('a, button, input, textarea, select, [data-no-pan]')) return;

    const el = containerRef.current;
    if (!el) return;
    const canScrollX = el.scrollWidth > el.clientWidth + 1;
    const canScrollY = el.scrollHeight > el.clientHeight + 1;
    if (!canScrollX && !canScrollY) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const origLeft = el.scrollLeft;
    const origTop = el.scrollTop;
    let moved = false;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!moved && Math.hypot(dx, dy) < 4) return;
      if (!moved) {
        moved = true;
        setDragging(true);
        document.body.style.userSelect = 'none';
      }
      if (canScrollX) el.scrollLeft = origLeft - dx;
      if (canScrollY) el.scrollTop = origTop - dy;
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (moved) {
        setDragging(false);
        document.body.style.userSelect = '';
        // Prevent accidental click trigger right after a drag pan
        const suppressClick = (ce: MouseEvent) => {
          ce.preventDefault();
          ce.stopPropagation();
        };
        el.addEventListener('click', suppressClick, { capture: true, once: true });
        setTimeout(() => el.removeEventListener('click', suppressClick, true), 50);
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  return { containerRef, dragging, onMouseDown };
}
