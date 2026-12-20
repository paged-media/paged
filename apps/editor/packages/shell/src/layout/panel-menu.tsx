/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// What a panel puts in its group's "⋯" (editor ADR 1251, amendment of
// 2026-12-19): the commands and options a panel keeps out of its first view.
// A Direct Layout dock shows them at the head of the group's one menu, above
// Move, Collapse and Close; anywhere else (the cockpit's docks, a drawer, a
// panel mounted alone) the panel draws its own "⋯" where it put
// `<PanelMenu>`. The entries are read when the menu opens, so a panel may
// hand a new list every render.
//
// `PanelMenuButton` is the same list behind any trigger: a footer's "+" with
// its options, "All layers ▾".

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useFocusReturn } from "../focus/focus-return";
import { Icon } from "../icons";

export interface PanelMenuItem {
  /** Unique in the menu. */
  readonly id: string;
  readonly label: string;
  readonly onSelect: () => void;
  /** An option that is on or off, or one of several (`radio`). */
  readonly checked?: boolean;
  readonly radio?: boolean;
  /** Why it cannot act now, in words: shown, said, and not choosable. */
  readonly unavailable?: string | null;
  /** A line over it: it begins another kind of entry. */
  readonly separator?: boolean;
  /** Words over it that name the entries that follow. */
  readonly heading?: string;
  /** `data-*` hooks of the entry. */
  readonly data?: Readonly<Record<`data-${string}`, string>>;
}

type Host = (read: () => readonly PanelMenuItem[]) => () => void;

const PanelMenuContext = createContext<Host | null>(null);

/** Where the panels inside offer their entries (null: nowhere). */
export function PanelMenuHost({
  value,
  children,
}: {
  value: Host | null;
  children: ReactNode;
}) {
  return <PanelMenuContext value={value}>{children}</PanelMenuContext>;
}

/** Whether a group's "⋯" takes this panel's entries (else the panel draws
 *  its own, and shows where it sits). */
export function usePanelMenuHosted(): boolean {
  return useContext(PanelMenuContext) !== null;
}

/** The panel's own menu: in its group's "⋯", or a "⋯" of its own here. */
export function PanelMenu({
  label,
  items,
}: {
  /** The name of the button it draws itself ("Options for Pages"). */
  label: string;
  items: readonly PanelMenuItem[];
}) {
  const host = useContext(PanelMenuContext);
  const latest = useRef(items);
  useLayoutEffect(() => {
    latest.current = items;
  });
  useEffect(() => host?.(() => latest.current), [host]);
  if (host || items.length === 0) return null;
  return (
    <PanelMenuButton
      label={label}
      items={items}
      data={{ "data-panel-menu": "" }}
    >
      <Icon name="ui-dots" size={18} />
    </PanelMenuButton>
  );
}

/** A button that opens `items`. */
export function PanelMenuButton({
  label,
  items,
  children,
  className = "pg-icon-button",
  align = "end",
  side,
  data,
}: {
  /** The button's accessible name; the tooltip too. */
  label: string;
  items: readonly PanelMenuItem[];
  children: ReactNode;
  className?: string;
  align?: "start" | "end";
  side?: "top" | "bottom";
  data?: Readonly<Record<`data-${string}`, string>>;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={label}
        title={label}
        className={className}
        {...data}
      >
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} side={side}>
        <PanelMenuEntries items={items} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The entries of a panel's menu, inside an open DropdownMenu. */
export function PanelMenuEntries({
  items,
}: {
  items: readonly PanelMenuItem[];
}) {
  return (
    <>
      {items.map((item) => (
        <PanelMenuEntry key={item.id} item={item} />
      ))}
    </>
  );
}

function PanelMenuEntry({ item }: { item: PanelMenuItem }) {
  const focusReturn = useFocusReturn();
  // A dialog the entry opens gives the focus back to the menu's button.
  const choose = (event: Event) => {
    if (event.target instanceof Element) focusReturn.chosen(event.target);
    item.onSelect();
  };
  const off = item.unavailable != null && item.unavailable !== "";
  const body = (
    <span style={bodyStyle}>
      <span>{item.label}</span>
      {off && <span className="pg-panel-note">{item.unavailable}</span>}
    </span>
  );
  return (
    <>
      {item.separator && <DropdownMenuSeparator />}
      {item.heading && (
        <DropdownMenuLabel className="pg-panel-note font-normal">
          {item.heading}
        </DropdownMenuLabel>
      )}
      {item.checked === undefined ? (
        <DropdownMenuItem disabled={off} onSelect={choose} {...item.data}>
          {body}
        </DropdownMenuItem>
      ) : (
        <DropdownMenuCheckboxItem
          role={item.radio ? "menuitemradio" : "menuitemcheckbox"}
          checked={item.checked}
          disabled={off}
          onSelect={choose}
          {...item.data}
        >
          {body}
        </DropdownMenuCheckboxItem>
      )}
    </>
  );
}

const bodyStyle = {
  display: "inline-flex",
  flexDirection: "column",
} as const;
