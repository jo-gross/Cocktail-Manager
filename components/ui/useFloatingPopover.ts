import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { resolveMenuPortalTarget } from './useSelectMenuPortal';

export interface AnchorRect {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

export interface PopoverPosition {
  placement: 'top' | 'bottom';
  style: CSSProperties;
}

export interface PopoverSize {
  /** Full height of the popover. */
  preferred: number;
  /** Below this much room under the anchor the popover opens above it (like react-select's `minMenuHeight`). */
  min: number;
}

const GAP = 8;
const VIEWPORT_MARGIN = 8;

/**
 * Fixed position next to the anchor: below it when the popover fits there (or at least `size.min` of it), otherwise on
 * the side with more room. The height is capped to the room on that side.
 */
export function computePopoverPosition(anchor: AnchorRect, viewportHeight: number, size: PopoverSize): PopoverPosition {
  const below = viewportHeight - anchor.bottom - GAP - VIEWPORT_MARGIN;
  const above = anchor.top - GAP - VIEWPORT_MARGIN;
  const base: CSSProperties = { position: 'fixed', left: anchor.left, width: anchor.width };
  if (below >= size.preferred || below >= size.min || below >= above) {
    return { placement: 'bottom', style: { ...base, top: anchor.bottom + GAP, maxHeight: Math.max(below, 0) } };
  }
  return { placement: 'top', style: { ...base, bottom: viewportHeight - anchor.top + GAP, maxHeight: above } };
}

/**
 * For hand-built popovers (react-select menus: {@link useSelectMenuPortal}): render the popover into `portalTarget`
 * (the open dialog or the body) with `position`, so cards (`overflow-hidden`) and scroll containers around the anchor
 * cannot clip it. The position follows scrolling and resizing while `open`; `size` decides when it opens above the
 * anchor (pass a stable object).
 */
export function useFloatingPopover(anchorRef: RefObject<HTMLElement | null>, open: boolean, size: PopoverSize) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  const [position, setPosition] = useState<PopoverPosition | null>(null);

  useEffect(() => {
    setPortalTarget(resolveMenuPortalTarget(anchorRef.current, document.body));
  }, [anchorRef]);

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      if (anchorRef.current) setPosition(computePopoverPosition(anchorRef.current.getBoundingClientRect(), window.innerHeight, size));
    };
    update();
    // Capture: also scrolling inside containers (e.g. a scrollable dialog body).
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [anchorRef, open, size]);

  // Measured again (before paint) whenever it opens; a closed popover has no position.
  return { popoverRef, portalTarget, position: open ? position : null };
}
