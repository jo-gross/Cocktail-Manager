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

export interface MenuAnchorRect extends AnchorRect {
  right: number;
}

export interface MenuLayout {
  placement: 'top' | 'bottom';
  left: number;
  top: number;
  maxHeight: number;
  maxWidth: number;
}

/**
 * Menus with their own width (ui/Dropdown), in viewport coordinates: on the preferred side when the menu fits there,
 * otherwise on the side where it fits or that has more room (height capped to that room). Aligned to the anchor's
 * start or end edge and kept inside the viewport horizontally.
 */
export function computeMenuLayout(
  anchor: MenuAnchorRect,
  viewport: { width: number; height: number },
  menu: { width: number; height: number },
  options: { align: 'start' | 'end'; placement: 'top' | 'bottom' },
): MenuLayout {
  const below = viewport.height - anchor.bottom - GAP - VIEWPORT_MARGIN;
  const above = anchor.top - GAP - VIEWPORT_MARGIN;
  const fitsBelow = below >= menu.height;
  const fitsAbove = above >= menu.height;
  const placement =
    options.placement === 'top'
      ? fitsAbove || (!fitsBelow && above >= below)
        ? 'top'
        : 'bottom'
      : fitsBelow || (!fitsAbove && below >= above)
        ? 'bottom'
        : 'top';
  const room = Math.max(placement === 'top' ? above : below, 0);
  const height = Math.min(menu.height, room);
  const maxWidth = Math.max(viewport.width - 2 * VIEWPORT_MARGIN, 0);
  const width = Math.min(menu.width, maxWidth);
  const preferredLeft = options.align === 'end' ? anchor.right - width : anchor.left;
  const left = Math.min(Math.max(preferredLeft, VIEWPORT_MARGIN), viewport.width - VIEWPORT_MARGIN - width);
  return { placement, left, top: placement === 'top' ? anchor.top - GAP - height : anchor.bottom + GAP, maxHeight: room, maxWidth };
}

/** Where `position: fixed` coordinates start: the viewport, or the nearest ancestor with a transform, filter, … */
function fixedContainingBlockOffset(element: HTMLElement): { x: number; y: number } {
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    const style = getComputedStyle(ancestor);
    const createsBlock =
      [style.transform, style.filter, style.backdropFilter, style.perspective].some((value) => value && value !== 'none') ||
      /paint|layout|strict|content/.test(style.contain ?? '') ||
      /transform|filter|perspective/.test(style.willChange ?? '');
    if (createsBlock) {
      const rect = ancestor.getBoundingClientRect();
      return { x: rect.left + ancestor.clientLeft, y: rect.top + ancestor.clientTop };
    }
  }
  return { x: 0, y: 0 };
}

/**
 * Same technique for menus that stay in place in the DOM (ui/Dropdown opens by CSS `focus-within`, so a portal would
 * break it): while `open`, the menu is positioned `fixed` per {@link computeMenuLayout}, so `overflow` containers
 * around it and the viewport edges cannot cut it off. Follows scrolling and resizing. Returns the inline style to apply.
 */
export function useFloatingMenu(
  anchorRef: RefObject<HTMLElement | null> | null,
  menuRef: RefObject<HTMLElement | null>,
  open: boolean,
  align: 'start' | 'end',
  placement: 'top' | 'bottom',
): CSSProperties | null {
  const [style, setStyle] = useState<CSSProperties | null>(null);

  useLayoutEffect(() => {
    const anchor = anchorRef?.current;
    const menu = menuRef.current;
    if (!open || !anchor || !menu) return;
    const size = { width: menu.offsetWidth, height: menu.scrollHeight };
    const update = () => {
      const viewport = { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight };
      const layout = computeMenuLayout(anchor.getBoundingClientRect(), viewport, size, { align, placement });
      const offset = fixedContainingBlockOffset(menu);
      setStyle({
        position: 'fixed',
        left: layout.left - offset.x,
        top: layout.top - offset.y,
        right: 'auto',
        bottom: 'auto',
        margin: 0,
        maxHeight: layout.maxHeight,
        maxWidth: layout.maxWidth,
        overflowY: 'auto',
        // The menu's own transition must not animate the jump to the fixed position.
        transitionProperty: 'opacity, transform, visibility',
      });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [anchorRef, menuRef, open, align, placement]);

  return open ? style : null;
}

const TOOLTIP_GAP = 10;

/**
 * A tooltip for a point (viewport coordinates): centred above it, below it when there is no room above, and moved
 * sideways to stay inside the viewport.
 */
export function computeTooltipLayout(
  point: { x: number; y: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): { placement: 'top' | 'bottom'; left: number; top: number } {
  const roomAbove = point.y - TOOLTIP_GAP - VIEWPORT_MARGIN;
  const roomBelow = viewport.height - point.y - TOOLTIP_GAP - VIEWPORT_MARGIN;
  const placement = roomAbove >= size.height || roomAbove >= roomBelow ? 'top' : 'bottom';
  const top = placement === 'top' ? point.y - TOOLTIP_GAP - size.height : point.y + TOOLTIP_GAP;
  const left = Math.max(VIEWPORT_MARGIN, Math.min(point.x - size.width / 2, viewport.width - VIEWPORT_MARGIN - size.width));
  return { placement, left, top };
}

/**
 * Same technique for chart tooltips: `fixed` at the hovered point (`x`/`y` relative to `containerRef`), so the cards
 * around the chart (`overflow-hidden`) and the viewport edges cannot cut it off. `contentKey` changes when the
 * tooltip's content (and size) changes. Returns the inline style, or null while hidden.
 */
export function useFloatingTooltip(
  containerRef: RefObject<HTMLElement | null>,
  tooltipRef: RefObject<HTMLElement | null>,
  point: { x: number; y: number } | null,
  contentKey: string,
): CSSProperties | null {
  const [style, setStyle] = useState<CSSProperties | null>(null);
  const x = point?.x;
  const y = point?.y;

  useLayoutEffect(() => {
    const container = containerRef.current;
    const tooltip = tooltipRef.current;
    if (x === undefined || y === undefined || !container || !tooltip) return;
    const update = () => {
      const rect = container.getBoundingClientRect();
      const viewport = { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight };
      const layout = computeTooltipLayout({ x: rect.left + x, y: rect.top + y }, { width: tooltip.offsetWidth, height: tooltip.offsetHeight }, viewport);
      const offset = fixedContainingBlockOffset(tooltip);
      setStyle({ position: 'fixed', left: layout.left - offset.x, top: layout.top - offset.y, transform: 'none', margin: 0 });
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [containerRef, tooltipRef, x, y, contentKey]);

  return point ? style : null;
}
