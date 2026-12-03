import { useEffect, useRef, useState } from 'react';
import type { CSSObjectWithLabel } from 'react-select';

/** Where a react-select menu is rendered: into the open `<dialog>` around `element` (top layer), otherwise into the body. */
export function resolveMenuPortalTarget(element: Element | null, body: HTMLElement): HTMLElement {
  return element?.closest('dialog') ?? body;
}

const menuPortalStyles = { menuPortal: (base: CSSObjectWithLabel) => ({ ...base, zIndex: 50 }) };

/**
 * Lets a react-select menu escape the cards (`overflow-hidden`) and scroll containers around the select: the menu is
 * portalled (see {@link resolveMenuPortalTarget}) and positioned `fixed` at the control, follows it while scrolling and
 * opens above it when there is too little room below (`menuPlacement="auto"`).
 *
 * Put `ref` on an element around the select and spread `menuProps` into it.
 */
export function useSelectMenuPortal<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T>(null);
  const [menuPortalTarget, setMenuPortalTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setMenuPortalTarget(resolveMenuPortalTarget(ref.current, document.body));
  }, []);

  return {
    ref,
    menuProps: { menuPortalTarget, menuPosition: 'fixed' as const, menuPlacement: 'auto' as const, styles: menuPortalStyles },
  };
}
