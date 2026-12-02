// @vitest-environment jsdom
import React, { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { useWindowOrigin } from '@lib/navigation/useWindowOrigin';

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function BarLink() {
  return <span>{`${useWindowOrigin()}/m/bar`}</span>;
}

/** The pattern the guest menu list used before: a different text on the server and in the hydration pass. */
function WindowCheckLink() {
  return <span>{`${typeof window === 'undefined' ? '' : window.location.origin}/m/bar`}</span>;
}

/** Server HTML (as Next renders it, without a window) hydrated in the browser; answers the text and React's recoverable errors. */
async function hydrate(Component: React.ComponentType, serverHtml: string) {
  const container = document.createElement('div');
  container.innerHTML = serverHtml;
  document.body.appendChild(container);
  const onRecoverableError = vi.fn();
  const root = await act(async () => hydrateRoot(container, <Component />, { onRecoverableError }));
  const text = container.textContent;
  act(() => root.unmount());
  container.remove();
  return { text, onRecoverableError };
}

describe('useWindowOrigin', () => {
  it('renders no origin on the server', () => {
    expect(renderToString(<BarLink />)).toBe('<span>/m/bar</span>');
  });

  it('hydrates without a mismatch and shows the origin afterwards', async () => {
    const { text, onRecoverableError } = await hydrate(BarLink, '<span>/m/bar</span>');
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(text).toBe(`${window.location.origin}/m/bar`);
  });

  it('(control) a window check during render does mismatch', async () => {
    const { onRecoverableError } = await hydrate(WindowCheckLink, '<span>/m/bar</span>');
    expect(onRecoverableError).toHaveBeenCalled();
    expect(String(onRecoverableError.mock.calls[0][0])).toMatch(/hydrat/i);
  });
});
