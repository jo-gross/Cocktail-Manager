// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EntityCombobox } from '@components/cocktail-import/EntityCombobox';
import { computePopoverPosition } from '@components/ui/useFloatingPopover';

const i18n = createInstance();
await i18n.init({ lng: 'de', resources: { de: { common: { search: 'Suche...' }, import: { noResults: 'Keine Ergebnisse' } } }, initAsync: false });

const SIZE = { preferred: 320, min: 200 };
const anchorAt = (top: number) => ({ top, bottom: top + 32, left: 40, width: 300 });

describe('computePopoverPosition', () => {
  it('opens below the anchor when the popover fits there', () => {
    expect(computePopoverPosition(anchorAt(100), 900, SIZE)).toEqual({
      placement: 'bottom',
      style: { position: 'fixed', left: 40, width: 300, top: 140, maxHeight: 900 - 132 - 16 },
    });
  });

  it('stays below with a capped height while there is room for the minimum', () => {
    const { placement, style } = computePopoverPosition(anchorAt(600), 900, SIZE);
    expect(placement).toBe('bottom');
    expect(style.maxHeight).toBe(900 - 632 - 16);
  });

  it('flips above the anchor near the bottom edge', () => {
    const { placement, style } = computePopoverPosition(anchorAt(800), 900, SIZE);
    expect(placement).toBe('top');
    expect(style).toMatchObject({ bottom: 900 - 800 + 8, maxHeight: 800 - 16 });
    expect(style.top).toBeUndefined();
  });

  it('keeps the side with more room when neither fits', () => {
    expect(computePopoverPosition(anchorAt(130), 330, SIZE).placement).toBe('bottom');
    expect(computePopoverPosition(anchorAt(170), 330, SIZE).placement).toBe('top');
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

/** The combobox in a clipping card inside an open dialog, like in the import wizards; the trigger sits at `top`. */
async function renderCombobox(top: number) {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('open', '');
  document.body.appendChild(dialog);
  const onChange = vi.fn();
  const fetchOptions = vi.fn(async () => [
    { id: 'gin', name: 'Gin' },
    { id: 'rum', name: 'Rum' },
  ]);
  host = dialog;
  root = createRoot(dialog);
  act(() =>
    root!.render(
      <I18nextProvider i18n={i18n}>
        <div data-testid="card" style={{ overflow: 'hidden' }}>
          <EntityCombobox
            value={null}
            onChange={onChange}
            fetchOptions={fetchOptions}
            getOptionLabel={(option) => option.name}
            getOptionValue={(option) => option.id}
            placeholder="Zutat auswählen"
          />
        </div>
      </I18nextProvider>,
    ),
  );
  const card = dialog.querySelector<HTMLElement>('[data-testid="card"]')!;
  const anchor = card.firstElementChild as HTMLElement;
  vi.spyOn(anchor, 'getBoundingClientRect').mockReturnValue({ ...anchorAt(top), right: 340, height: 32, x: 40, y: top, toJSON: () => ({}) } as DOMRect);
  const trigger = anchor.querySelector('button')!;
  await act(async () => trigger.click());
  const popover = document.querySelector<HTMLElement>('[data-combobox-popover]');
  return { dialog, card, trigger, popover, onChange };
}

describe('EntityCombobox popover', () => {
  it('opens outside the clipping card, in the dialog, fixed below the trigger with the search focused', async () => {
    const { dialog, card, popover } = await renderCombobox(100);

    expect(popover).not.toBeNull();
    expect(card.contains(popover)).toBe(false);
    expect(popover?.parentElement).toBe(dialog);
    expect(popover?.style.position).toBe('fixed');
    expect(popover?.style.top).toBe('140px');
    expect(document.activeElement).toBe(popover?.querySelector('input'));
    expect(popover?.textContent).toContain('Gin');
  });

  it('flips above the trigger near the bottom edge of the viewport', async () => {
    const { popover } = await renderCombobox(window.innerHeight - 60);

    expect(popover?.style.top).toBe('');
    expect(popover?.style.bottom).toBe('68px');
  });

  it('selects an option and closes; clicks inside the popover keep it open, clicks outside close it', async () => {
    const { popover, onChange } = await renderCombobox(100);
    act(() => popover!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(document.querySelector('[data-combobox-popover]')).not.toBeNull();

    const rum = [...popover!.querySelectorAll('button')].find((button) => button.textContent === 'Rum')!;
    act(() => rum.click());
    expect(onChange).toHaveBeenCalledWith('rum');
    expect(document.querySelector('[data-combobox-popover]')).toBeNull();
  });

  it('closes on a click outside', async () => {
    await renderCombobox(100);
    act(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(document.querySelector('[data-combobox-popover]')).toBeNull();
  });
});
