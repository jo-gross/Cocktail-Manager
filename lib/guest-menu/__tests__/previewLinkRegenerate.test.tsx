// @vitest-environment jsdom
/**
 * "Vorschau-Link erneuern" in the builder's "Auf dem Handy testen" dropdown. The dropdown is open while the focus is
 * inside it (CSS `focus-within`), so every step keeps the focus there: asking, cancelling and renewing leave it open,
 * and after renewing it shows the new link's QR code with a note.
 */
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import en from '../../../locales/en/guestMenu.json';
import type { GuestMenuDto } from '@lib/schemas/guestMenus';

const mocks = vi.hoisted(() => ({ regenerate: vi.fn(), success: vi.fn(), alertApiV1Error: vi.fn(), qr: vi.fn() }));
vi.mock('@lib/network/guestMenus', () => ({ regenerateGuestMenuPreviewToken: mocks.regenerate }));
vi.mock('@lib/network/apiV1', () => ({ alertApiV1Error: mocks.alertApiV1Error }));
vi.mock('@lib/alertService', () => ({ alertService: { success: mocks.success, error: vi.fn() } }));
vi.mock('@components/guest-menu/GuestMenuPdfExportButton', () => ({ GuestMenuPdfExportButton: () => null }));
vi.mock('qrcode', () => ({ toString: mocks.qr }));

import { BuilderTopBar } from '@components/guest-menu/builder/BuilderTopBar';
import { BuilderContext, type BuilderContextValue } from '@components/guest-menu/builder/BuilderContext';

const MENU = {
  id: 'menu',
  name: 'Abendkarte',
  publicPath: '/m/bar/abend',
  previewToken: 'old-token',
  isPublished: false,
  draft: { blocks: [] },
} as unknown as GuestMenuDto;

function Harness() {
  const [menu, setMenu] = useState(MENU);
  const value = {
    workspaceId: 'ws',
    menu,
    setMenu,
    document: menu.draft,
    locale: 'de',
    locales: ['de'],
    primaryLocale: 'de',
    previewMode: 'web',
    canEdit: true,
  };
  return (
    <BuilderContext.Provider value={value as unknown as BuilderContextValue}>
      <BuilderTopBar
        backLink="/back"
        saveStatus="saved"
        saveError={null}
        canUndo={false}
        canRedo={false}
        onUndo={vi.fn()}
        onRedo={vi.fn()}
        setLocale={vi.fn()}
        setPreviewMode={vi.fn()}
        device="phone"
        setDevice={vi.fn()}
        publishing={false}
        onPublish={vi.fn()}
        onUnpublish={vi.fn()}
      />
    </BuilderContext.Provider>
  );
}

let container: HTMLDivElement;
let root: Root;

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => undefined);
}

async function render() {
  const i18n = createInstance();
  await i18n.init({ lng: 'en', resources: { en: { guestMenu: en } }, defaultNS: 'guestMenu' });
  await act(async () =>
    root.render(
      <I18nextProvider i18n={i18n}>
        <Harness />
      </I18nextProvider>,
    ),
  );
  await flush();
}

/** The dropdown of "Test on your phone" (the trigger's parent). */
const dropdown = () => container.querySelector(`button[title="${en.builder.topBar.testOnPhone}"]`)!.parentElement!;
/** The link in the QR code (the mocked `qrcode` renders it as an attribute). */
const qrUrl = () => container.querySelector('svg[data-url]')?.getAttribute('data-url');
const isOpen = () => dropdown().contains(document.activeElement);
const button = (text: string) => [...dropdown().querySelectorAll('button')].find((candidate) => candidate.textContent?.trim() === text)!;
/** Clicks like a pointer does: the button takes the focus first. */
async function press(text: string) {
  const target = button(text);
  await act(async () => {
    target.focus();
    target.click();
  });
  await flush();
}

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.regenerate.mockReset().mockResolvedValue({ ...MENU, previewToken: 'new-token', draft: { blocks: ['server'] } });
  mocks.success.mockReset();
  mocks.alertApiV1Error.mockReset();
  mocks.qr.mockReset().mockImplementation(async (url: string) => `<svg data-url="${url}"></svg>`);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('BuilderTopBar: renewing the preview link', () => {
  it('stays open through the confirmation and shows the new link after renewing', async () => {
    await render();
    expect(qrUrl()).toBe(`${window.location.origin}/m/bar/abend?preview=old-token`);

    await press(en.builder.topBar.regeneratePreviewLink);
    expect(dropdown().textContent).toContain(en.builder.topBar.regeneratePreviewLinkConfirm);
    expect(isOpen()).toBe(true);
    // The confirmation takes the focus on its safe choice.
    expect(document.activeElement?.textContent?.trim()).toBe(en.access.cancel);

    await press(en.builder.topBar.regeneratePreviewLink);
    expect(mocks.regenerate).toHaveBeenCalledWith('ws', 'menu');
    expect(isOpen()).toBe(true);
    expect(qrUrl()).toBe(`${window.location.origin}/m/bar/abend?preview=new-token`);
    expect(dropdown().querySelector('[role="status"]')!.textContent).toBe(en.builder.topBar.previewLinkRegenerated);
    expect(dropdown().textContent).not.toContain(en.builder.topBar.regeneratePreviewLinkConfirm);
    expect(mocks.success).toHaveBeenCalledWith(en.builder.topBar.previewLinkRegenerated);
  });

  it('stays open when the confirmation is cancelled and renews nothing', async () => {
    await render();
    await press(en.builder.topBar.regeneratePreviewLink);
    await press(en.access.cancel);
    expect(isOpen()).toBe(true);
    expect(mocks.regenerate).not.toHaveBeenCalled();
    expect(dropdown().textContent).not.toContain(en.builder.topBar.regeneratePreviewLinkConfirm);
  });

  it('keeps the confirmation open after a failure, so it can be tried again', async () => {
    mocks.regenerate.mockRejectedValue(new Error('offline'));
    await render();
    await press(en.builder.topBar.regeneratePreviewLink);
    await press(en.builder.topBar.regeneratePreviewLink);
    expect(mocks.alertApiV1Error).toHaveBeenCalled();
    expect(isOpen()).toBe(true);
    expect(dropdown().textContent).toContain(en.builder.topBar.regeneratePreviewLinkConfirm);
    expect(qrUrl()).toContain('preview=old-token');
  });

  it('closing the dropdown forgets the note and the confirmation', async () => {
    await render();
    await press(en.builder.topBar.regeneratePreviewLink);
    await press(en.builder.topBar.regeneratePreviewLink);
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    await act(async () => outside.focus());
    expect(isOpen()).toBe(false);
    expect(dropdown().querySelector('[role="status"]')!.textContent).toBe('');
    outside.remove();
  });
});
