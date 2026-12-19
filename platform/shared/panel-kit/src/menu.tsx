/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// A button that opens a menu of actions (Direct Layout C3, the brief's
// "row menus"; WAI-ARIA menu button). One implementation for every panel
// row's "⋯": the trigger says it has a menu and whether it is open; the
// menu is `role="menu"` with `role="menuitem"` entries; opening focuses
// the first entry that can be chosen; ArrowDown and ArrowUp move between
// the entries that can be chosen (wrapping), Home and End go to the ends;
// Enter or a click chooses one; Escape closes and puts focus back on the
// trigger (and goes no further, so it does not also leave an edit
// context); Tab and a press outside close it. Choosing closes the menu
// and returns focus to the trigger before the action runs, so an action
// that moves focus (a rename field) keeps it.

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { space } from "./tokens";

/** Attributes a caller tags the trigger, the menu or an item with. */
export type DataAttributes = Readonly<Record<`data-${string}`, string>>;

/** One entry of a menu. */
export interface MenuItem {
  /** Unique within the menu. */
  readonly id: string;
  readonly label: ReactNode;
  /** Shown, not choosable, skipped by the arrow keys. */
  readonly disabled?: boolean;
  /** Runs after the menu closed and focus went back to the trigger. */
  readonly onSelect: () => void;
  readonly data?: DataAttributes;
}

export interface MenuButtonProps {
  /** The trigger's accessible name, and the menu's. */
  readonly label: string;
  /** What the trigger shows (an icon, "⋯"). */
  readonly children: ReactNode;
  readonly items: readonly MenuItem[];
  /** Which edge of the trigger the menu lines up with. Default "end". */
  readonly align?: "start" | "end";
  readonly triggerData?: DataAttributes;
  readonly menuData?: DataAttributes;
  readonly triggerStyle?: CSSProperties;
  /** Called when the menu opens or closes. */
  readonly onOpenChange?: (open: boolean) => void;
}

/** The next choosable index from `from` by `step` (wrapping); -1 when
 *  none can be chosen. Pure. */
export function nextMenuIndex(
  disabled: readonly boolean[],
  from: number,
  step: 1 | -1,
): number {
  const n = disabled.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + step * k) % n) + n) % n;
    if (!disabled[i]) return i;
  }
  return -1;
}

export function MenuButton(props: MenuButtonProps) {
  const [open, setOpenState] = useState(false);
  const menuId = useId();
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const disabled = props.items.map((item) => item.disabled === true);
  const onOpenChange = useRef(props.onOpenChange);
  useLayoutEffect(() => {
    onOpenChange.current = props.onOpenChange;
  });

  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange.current?.(next);
  };
  const focusItem = (i: number) => {
    if (i >= 0) itemRefs.current[i]?.focus();
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const disabledRef = useRef(disabled);
  useLayoutEffect(() => {
    disabledRef.current = disabled;
  });
  // Opening focuses the first entry that can be chosen.
  useEffect(() => {
    if (!open) return;
    const first = disabledRef.current.findIndex((d) => !d);
    if (first >= 0) itemRefs.current[first]?.focus();
  }, [open]);

  // A press outside closes it (focus stays where the press put it).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent | MouseEvent) => {
      const wrap = wrapRef.current;
      if (wrap && e.target instanceof Node && wrap.contains(e.target)) return;
      setOpenState(false);
      onOpenChange.current?.(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("mousedown", onDown, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("mousedown", onDown, true);
    };
  }, [open]);

  const current = () =>
    itemRefs.current.findIndex(
      (el) => el !== null && el === document.activeElement,
    );

  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case "ArrowDown":
        focusItem(nextMenuIndex(disabled, current(), 1));
        break;
      case "ArrowUp":
        focusItem(
          nextMenuIndex(
            disabled,
            current() < 0 ? disabled.length : current(),
            -1,
          ),
        );
        break;
      case "Home":
        focusItem(nextMenuIndex(disabled, -1, 1));
        break;
      case "End":
        focusItem(nextMenuIndex(disabled, disabled.length, -1));
        break;
      case "Escape":
        close(true);
        break;
      case "Tab":
        close(false);
        return;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const onTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(true);
  };

  const choose = (item: MenuItem) => {
    if (item.disabled) return;
    close(true);
    item.onSelect();
  };

  return (
    <span ref={wrapRef} style={wrapStyle}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={props.label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        style={props.triggerStyle}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(!open);
        }}
        onKeyDown={onTriggerKey}
        {...props.triggerData}
      >
        {props.children}
      </button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          aria-label={props.label}
          aria-orientation="vertical"
          style={{
            ...menuStyle,
            ...(props.align === "start" ? { left: 0 } : { right: 0 }),
          }}
          onKeyDown={onMenuKey}
          onClick={(e) => e.stopPropagation()}
          {...props.menuData}
        >
          {props.items.map((item, i) => (
            <button
              key={item.id}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled}
              aria-disabled={item.disabled || undefined}
              style={itemStyle}
              onClick={() => choose(item)}
              {...item.data}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

const wrapStyle: CSSProperties = {
  position: "relative",
  display: "inline-flex",
};

const menuStyle: CSSProperties = {
  position: "absolute",
  top: "100%",
  zIndex: 1,
  display: "flex",
  flexDirection: "column",
  gap: 2,
  minWidth: 120,
  padding: space[1],
  background: "var(--pg-panel, #fff)",
  border: "1px solid var(--pg-border, #e3e3e3)",
};

const itemStyle: CSSProperties = {
  textAlign: "start",
  whiteSpace: "nowrap",
};
