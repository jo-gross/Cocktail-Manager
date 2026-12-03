// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TagInput } from '@components/TagInput';
import { resolveMenuPortalTarget } from '@components/ui/useSelectMenuPortal';

vi.mock('next/router', () => ({ useRouter: () => ({ query: {} }) }));

const i18n = createInstance();
await i18n.init({ lng: 'de', resources: { de: { common: { tagAdd: 'Tag hinzufügen…' } } }, initAsync: false });

/** jsdom has no layout: the control sits at `controlTop`, the menu below it is 300px high, the viewport 768px. */
let controlTop = 100;
const CONTROL_HEIGHT = 44;
const MENU_HEIGHT = 300;

function rect(top: number, height: number): DOMRect {
  return { top, bottom: top + height, left: 20, right: 320, width: 300, height, x: 20, y: top, toJSON: () => ({}) } as DOMRect;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // react-select follows the control with floating-ui, which observes it.
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

let host: HTMLElement | undefined;
let root: Root | undefined;

beforeEach(() => {
  controlTop = 100;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.classList.contains('react-select__control')) return rect(controlTop, CONTROL_HEIGHT);
    if (this.classList.contains('react-select__menu-portal')) return rect(controlTop + CONTROL_HEIGHT, 0);
    if (this.classList.contains('react-select__menu')) return rect(controlTop + CONTROL_HEIGHT, MENU_HEIGHT);
    return rect(0, 0);
  });
  // react-select measures the menu against its offset parent (the portal element).
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.parentElement;
    },
  });
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.restoreAllMocks();
  delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent;
});

/** Renders the tag input inside a clipping card (`overflow-hidden`), optionally inside an open dialog. */
function renderInCard(options: { inDialog?: boolean } = {}) {
  const container = document.createElement(options.inDialog ? 'dialog' : 'div');
  if (options.inDialog) container.setAttribute('open', '');
  document.body.appendChild(container);
  const reactRoot = createRoot(container);
  host = container;
  root = reactRoot;
  act(() =>
    reactRoot.render(
      <I18nextProvider i18n={i18n}>
        <div data-testid="card" className="overflow-hidden" style={{ overflow: 'hidden' }}>
          <TagInput value={['gin', 'rum']} onChange={() => undefined} />
        </div>
      </I18nextProvider>,
    ),
  );
  const input = container.querySelector('input')!;
  const card = container.querySelector<HTMLElement>('[data-testid="card"]')!;
  return { input, card, container };
}

function openMenu(input: HTMLInputElement) {
  act(() => input.focus());
  act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  const menu = document.querySelector<HTMLElement>('.react-select__menu');
  const portal = document.querySelector<HTMLElement>('.react-select__menu-portal');
  return { menu, portal };
}

describe('resolveMenuPortalTarget', () => {
  it('uses the open dialog around the select (top layer), otherwise the body', () => {
    const dialog = document.createElement('dialog');
    const inner = document.createElement('div');
    dialog.appendChild(inner);
    expect(resolveMenuPortalTarget(inner, document.body)).toBe(dialog);
    expect(resolveMenuPortalTarget(document.createElement('div'), document.body)).toBe(document.body);
    expect(resolveMenuPortalTarget(null, document.body)).toBe(document.body);
  });
});

describe('TagInput menu', () => {
  it('opens outside the clipping card, fixed at the control and below it when there is room', () => {
    const { input, card } = renderInCard();
    const { menu, portal } = openMenu(input);

    expect(menu).not.toBeNull();
    expect(card.contains(menu)).toBe(false);
    expect(portal?.parentElement).toBe(document.body);
    expect(getComputedStyle(portal!).position).toBe('fixed');
    expect(getComputedStyle(portal!).top).toBe(`${controlTop + CONTROL_HEIGHT}px`);
    expect(menu?.className).toContain('mt-1');
    expect(menu?.textContent).toContain('gin');
  });

  it('flips above the control near the bottom edge of the viewport', () => {
    controlTop = window.innerHeight - CONTROL_HEIGHT - 20;
    const { input } = renderInCard();
    const { menu, portal } = openMenu(input);

    expect(menu?.className).toContain('mb-1');
    expect(menu?.className).not.toContain('mt-1');
    // Anchored at the top edge of the control; the menu itself grows upwards (`bottom: 100%`).
    expect(getComputedStyle(portal!).top).toBe(`${controlTop}px`);
  });

  it('stays in the dialog when the select is used inside one', () => {
    const { input, container } = renderInCard({ inDialog: true });
    const { portal } = openMenu(input);

    expect(portal?.parentElement?.tagName).toBe('DIALOG');
    expect(container.contains(portal)).toBe(true);
  });

  it('keeps the keyboard flow: Escape closes the menu and the focus stays in the input', () => {
    const { input } = renderInCard();
    openMenu(input);
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });

    expect(document.querySelector('.react-select__menu')).toBeNull();
    expect(document.activeElement).toBe(input);
  });
});
