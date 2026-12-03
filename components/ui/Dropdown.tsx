import React, { createContext, useContext, useRef, useState, type RefObject } from 'react';
import { cn } from './cn';
import { useFloatingMenu } from './useFloatingPopover';

export type DropdownAlign = 'start' | 'end';
export type DropdownPlacement = 'top' | 'bottom';

const DropdownContext = createContext<{
  align: DropdownAlign;
  placement: DropdownPlacement;
  anchorRef: RefObject<HTMLDivElement | null> | null;
  open: boolean;
}>({
  align: 'start',
  placement: 'bottom',
  anchorRef: null,
  open: false,
});

export interface DropdownProps extends React.HTMLAttributes<HTMLDivElement> {
  align?: DropdownAlign;
  /** Where the menu opens relative to the trigger. */
  placement?: DropdownPlacement;
}

/**
 * Dropdown container. The first child is the trigger; a <DropdownContent> child
 * is revealed while the trigger or content has focus (CSS `focus-within`).
 * While open, the content is positioned `fixed` (see useFloatingMenu), so cards,
 * scroll containers and the viewport edges cannot cut it off.
 */
export function Dropdown({ align = 'start', placement = 'bottom', className, children, onFocus, onBlur, ...props }: DropdownProps) {
  const anchorRef = useRef<HTMLDivElement>(null);
  // Mirrors `focus-within` for the positioning; the CSS still decides the visibility.
  const [open, setOpen] = useState(false);
  return (
    <DropdownContext.Provider value={{ align, placement, anchorRef, open }}>
      <div
        ref={anchorRef}
        className={cn('group relative inline-block', className)}
        onFocus={(event) => {
          setOpen(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
          onBlur?.(event);
        }}
        {...props}
      >
        {children}
      </div>
    </DropdownContext.Provider>
  );
}

export type DropdownContentProps = React.HTMLAttributes<HTMLDivElement>;

export function DropdownContent({ className, children, tabIndex = 0, style, ...props }: DropdownContentProps) {
  const { align, placement, anchorRef, open } = useContext(DropdownContext);
  const menuRef = useRef<HTMLDivElement>(null);
  const floatingStyle = useFloatingMenu(anchorRef, menuRef, open, align, placement);
  return (
    <div
      ref={menuRef}
      tabIndex={tabIndex}
      className={cn(
        'invisible absolute z-50 min-w-[12rem] scale-95 rounded-lg border border-base-300 bg-base-100 p-1 opacity-0 shadow-lg transition-all duration-150 motion-reduce:transition-none',
        'group-focus-within:visible group-focus-within:scale-100 group-focus-within:opacity-100',
        align === 'end' ? 'right-0' : 'left-0',
        placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2',
        className,
      )}
      style={floatingStyle ? { ...style, ...floatingStyle } : style}
      {...props}
    >
      {children}
    </div>
  );
}

export type MenuSize = 'sm' | 'md';

export interface MenuProps extends React.HTMLAttributes<HTMLUListElement> {
  size?: MenuSize;
}

export function Menu({ size = 'md', className, children, ...props }: MenuProps) {
  return (
    <ul className={cn('flex flex-col', size === 'sm' ? 'text-sm' : 'text-base', className)} {...props}>
      {children}
    </ul>
  );
}

export type MenuItemProps = React.LiHTMLAttributes<HTMLLIElement>;

export function MenuItem({ className, children, ...props }: MenuItemProps) {
  return (
    <li className={cn(className)} {...props}>
      {children}
    </li>
  );
}
