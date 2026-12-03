// @vitest-environment jsdom
import React, { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Dropdown, DropdownContent } from '@components/ui/Dropdown';
import { computeMenuLayout, computeTooltipLayout, useFloatingTooltip } from '@components/ui/useFloatingPopover';

const VIEWPORT = { width: 390, height: 844 };
const anchor = (left: number, top: number, width = 120, height = 36) => ({ left, top, width, right: left + width, bottom: top + height });

describe('computeMenuLayout', () => {
  it('opens below, aligned to the end of the anchor', () => {
    expect(computeMenuLayout(anchor(200, 100), VIEWPORT, { width: 150, height: 200 }, { align: 'end', placement: 'bottom' })).toEqual({
      placement: 'bottom',
      left: 170,
      top: 144,
      maxHeight: 844 - 136 - 16,
      maxWidth: 374,
    });
  });

  it('stays inside the viewport when the end-aligned menu would leave it on the left (mobile header)', () => {
    const layout = computeMenuLayout(anchor(-40, 100), VIEWPORT, { width: 256, height: 46 }, { align: 'end', placement: 'bottom' });
    expect(layout.left).toBe(8);
  });

  it('flips above near the bottom edge and keeps the preferred top side when it fits', () => {
    expect(computeMenuLayout(anchor(200, 780), VIEWPORT, { width: 240, height: 200 }, { align: 'end', placement: 'bottom' })).toMatchObject({
      placement: 'top',
      top: 780 - 8 - 200,
    });
    expect(computeMenuLayout(anchor(200, 500), VIEWPORT, { width: 240, height: 200 }, { align: 'end', placement: 'top' }).placement).toBe('top');
    expect(computeMenuLayout(anchor(200, 60), VIEWPORT, { width: 240, height: 200 }, { align: 'end', placement: 'top' }).placement).toBe('bottom');
  });

  it('caps a menu that fits nowhere to the larger side and the viewport width', () => {
    const layout = computeMenuLayout(anchor(10, 300), VIEWPORT, { width: 500, height: 900 }, { align: 'start', placement: 'bottom' });
    expect(layout).toMatchObject({ placement: 'bottom', left: 8, top: 344, maxHeight: 844 - 336 - 16, maxWidth: 374 });
  });
});

describe('computeTooltipLayout', () => {
  const size = { width: 220, height: 70 };
  it('centres the tooltip above the point', () => {
    expect(computeTooltipLayout({ x: 300, y: 400 }, size, { width: 1440, height: 900 })).toEqual({ placement: 'top', left: 190, top: 320 });
  });

  it('moves it inside the viewport at the right and left edges of a chart', () => {
    expect(computeTooltipLayout({ x: 1430, y: 400 }, size, { width: 1440, height: 900 }).left).toBe(1440 - 8 - 220);
    expect(computeTooltipLayout({ x: 5, y: 400 }, size, { width: 1440, height: 900 }).left).toBe(8);
  });

  it('shows it below the point when there is no room above', () => {
    expect(computeTooltipLayout({ x: 300, y: 40 }, size, { width: 1440, height: 900 })).toMatchObject({ placement: 'bottom', top: 50 });
  });
});

let root: Root | undefined;
let host: HTMLElement | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.restoreAllMocks();
});

function render(element: React.ReactElement) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(element));
  return host;
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

describe('Dropdown', () => {
  /** An end-aligned menu in a clipping card; the trigger sits at `left`/`top` (jsdom viewport: 1024 × 768). */
  function renderDropdown(left: number, top: number) {
    const container = render(
      <div style={{ overflow: 'hidden' }}>
        <Dropdown align="end">
          <button type="button">Mehr</button>
          <DropdownContent>
            <button type="button">Löschen</button>
          </DropdownContent>
        </Dropdown>
      </div>,
    );
    const group = container.querySelector<HTMLElement>('div.group')!;
    const menu = group.querySelector<HTMLElement>(':scope > div[tabindex]')!;
    vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(rect(left, top, 40, 36));
    Object.defineProperty(menu, 'offsetWidth', { configurable: true, value: 240 });
    Object.defineProperty(menu, 'scrollHeight', { configurable: true, value: 200 });
    return { trigger: group.querySelector('button')!, menu };
  }

  it('positions the open menu fixed, inside the viewport, and releases it when the focus leaves', () => {
    const { trigger, menu } = renderDropdown(10, 100);
    act(() => trigger.focus());
    expect(menu.style.position).toBe('fixed');
    expect(menu.style.left).toBe('8px');
    expect(menu.style.top).toBe('144px');

    // Moving into the menu keeps it open (as `focus-within` does).
    act(() => menu.querySelector('button')!.focus());
    expect(menu.style.position).toBe('fixed');

    act(() => trigger.blur());
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(menu.style.position).toBe('');
  });

  it('opens above the trigger near the bottom edge', () => {
    const { trigger, menu } = renderDropdown(600, 720);
    act(() => trigger.focus());
    expect(menu.style.top).toBe(`${720 - 8 - 200}px`);
    expect(menu.style.left).toBe(`${640 - 240}px`);
  });
});

describe('useFloatingTooltip', () => {
  function ChartLike({ x, y }: { x: number; y: number }) {
    const containerRef = useRef<HTMLDivElement>(null);
    const tooltipRef = useRef<HTMLDivElement>(null);
    const style = useFloatingTooltip(containerRef, tooltipRef, { x, y }, 'key');
    return (
      <div ref={containerRef} data-testid="chart" style={{ overflow: 'hidden' }}>
        <div ref={tooltipRef} data-testid="tooltip" style={style ?? { position: 'absolute', left: x, top: y }} />
      </div>
    );
  }

  it('places the tooltip of a point at the right edge of the chart inside the viewport', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.dataset.testid === 'chart' ? rect(700, 300, 320, 200) : rect(0, 0, 0, 0);
    });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(220);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(70);
    const container = render(<ChartLike x={315} y={100} />);
    const tooltip = container.querySelector<HTMLElement>('[data-testid="tooltip"]')!;

    expect(tooltip.style.position).toBe('fixed');
    // Point at 1015 / 400 in a 1024 px wide viewport: moved left to end 8 px before the edge, above the point.
    expect(tooltip.style.left).toBe(`${1024 - 8 - 220}px`);
    expect(tooltip.style.top).toBe(`${400 - 10 - 70}px`);
  });
});
