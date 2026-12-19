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

// Panel-gallery pass — the `ListPanel` archetype (gallery-kit.jsx):
// the uniform row list every collection panel composes (Links,
// Fonts, Conditions, Articles, Bookmarks, Spreads, …). Rows carry
// the kit's full vocabulary: status dot, glyph, primary/secondary
// text, bordered badge, trailing action, chevron, tree indent.
//
// Selected (Direct Layout ch32): a list whose rows can be picked is a
// listbox with ONE tab stop (the picked row, else the first); the arrows,
// Home and End move the focus between rows, Enter or Space picks. A picked
// row is tinted and carries a bar on its leading edge, so it reads without
// colour; a row whose object is selected in another view (the canvas) is
// outlined and named so (`linked`), apart from the picked one.

import { useState, type KeyboardEvent, type ReactNode } from "react";

import { useStrings } from "@paged-media/strings";

import { Icon } from "../../icons";
import { LIST_ROWS as M } from "../messages";
import { statusColor, type StatusTone } from "./kit";

export interface ListRowBadge {
  label: string;
  tone: StatusTone;
}

export interface ListRowSpec {
  /** React key + the row's `data-list-row` hook. */
  key: string;
  /** Leading 7px status dot. */
  dot?: StatusTone;
  /** Leading glyph (after the dot, if both). */
  icon?: string;
  /** Override the glyph colour (defaults to muted). */
  iconColor?: string;
  primary: ReactNode;
  /** Mono secondary line — `embedded · CMYK`, `3 styles · 12 refs`. */
  secondary?: ReactNode;
  /** Bordered status badge — `missing`, `lo-res`. */
  badge?: ListRowBadge;
  /** Trailing custom node (an action button, a toggle, a count). */
  trail?: ReactNode;
  /** Trailing muted chevron (the row drills somewhere). */
  chevron?: boolean;
  /** Tree depth (16px per level). */
  indent?: number;
  selected?: boolean;
  /** The row's object is selected in another view (the canvas): a linked
   *  highlight, apart from the row picked here. */
  linked?: boolean;
  onClick?: () => void;
  /** Filter target when `search` is on; defaults to string
   *  `primary` content. */
  searchText?: string;
}

export function ListRows({
  rows,
  search = false,
  searchPlaceholder,
  emptyText,
  testId,
  label,
}: {
  rows: ListRowSpec[];
  search?: boolean;
  searchPlaceholder?: string;
  /** Shown when there are no rows (post-filter). */
  emptyText?: string;
  testId?: string;
  /** The list's name: a list whose rows can be picked is a listbox, and a
   *  listbox without a name is one a screen reader cannot tell apart. */
  label: string;
}) {
  const strings = useStrings();
  const [query, setQuery] = useState("");
  // The row the focus last stood on: the list's one tab stop.
  const [focused, setFocused] = useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const visible =
    search && q !== ""
      ? rows.filter((r) =>
          (r.searchText ?? (typeof r.primary === "string" ? r.primary : ""))
            .toLowerCase()
            .includes(q),
        )
      : rows;
  const pickable = visible.filter((r) => r.onClick != null);
  const stop =
    pickable.find((r) => r.key === focused)?.key ??
    pickable.find((r) => r.selected)?.key ??
    pickable[0]?.key ??
    null;
  return (
    <div style={{ padding: "8px 8px 10px" }} data-list-rows={testId}>
      {search && (
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            height: 30,
            margin: "4px 6px 8px",
            padding: "0 10px",
            borderRadius: 7,
            background: "var(--pg-muted)",
            color: "var(--pg-muted-fg)",
          }}
        >
          <Icon name="ui-search" size={14} />
          <input
            placeholder={searchPlaceholder ?? strings.t(M.filter)}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-list-search
            style={{
              flex: 1,
              border: "none",
              background: "transparent",
              outline: "none",
              fontSize: 12,
              fontFamily: "var(--font-sans)",
              color: "var(--pg-fg)",
            }}
          />
        </label>
      )}
      {visible.length === 0 && emptyText ? (
        <div
          className="pg-ui-xs"
          style={{ padding: "10px 9px", fontStyle: "italic" }}
        >
          {emptyText}
        </div>
      ) : null}
      <div
        role={pickable.length > 0 ? "listbox" : undefined}
        aria-label={pickable.length > 0 ? label : undefined}
        onKeyDown={pickable.length > 0 ? moveFocus : undefined}
      >
        {visible.map((r) => {
          const interactive = r.onClick != null;
          const Tag = interactive ? "button" : "div";
          return (
            <Tag
              key={r.key}
              type={interactive ? "button" : undefined}
              role={interactive ? "option" : undefined}
              aria-selected={interactive ? r.selected === true : undefined}
              tabIndex={interactive ? (r.key === stop ? 0 : -1) : undefined}
              data-list-row={r.key}
              data-selected={r.selected ? "true" : undefined}
              data-linked={r.linked ? "true" : undefined}
              onFocus={interactive ? () => setFocused(r.key) : undefined}
              onClick={r.onClick}
              onMouseEnter={(e: React.MouseEvent<HTMLElement>) => {
                if (!r.selected)
                  e.currentTarget.style.background = "var(--hover)";
              }}
              onMouseLeave={(e: React.MouseEvent<HTMLElement>) => {
                if (!r.selected)
                  e.currentTarget.style.background = "transparent";
              }}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 9,
                width: "100%",
                textAlign: "left",
                padding: "7px 9px",
                paddingLeft: 9 + (r.indent ?? 0) * 16,
                border: "none",
                borderRadius: 7,
                marginBottom: 1,
                cursor: interactive ? "pointer" : "default",
                background: r.selected ? "var(--selected-bg)" : "transparent",
                color: r.selected ? "var(--pg-primary)" : "var(--pg-fg)",
                // The picked row's bar and the linked row's outline: shapes,
                // not only a colour.
                boxShadow: rowShadow(r),
              }}
            >
              {r.dot && (
                <span
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: "50%",
                    background: statusColor(r.dot),
                    flexShrink: 0,
                  }}
                />
              )}
              {r.icon && (
                <Icon
                  name={r.icon}
                  size={15}
                  style={{
                    color:
                      r.iconColor ??
                      (r.selected ? "var(--pg-primary)" : "var(--pg-muted-fg)"),
                    flexShrink: 0,
                  }}
                />
              )}
              <span style={{ flex: 1, minWidth: 0 }}>
                <span
                  title={typeof r.primary === "string" ? r.primary : undefined}
                  style={{
                    display: "block",
                    fontSize: 12.5,
                    fontFamily: "var(--font-sans)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {r.primary}
                </span>
                {r.secondary != null && (
                  <span
                    title={
                      typeof r.secondary === "string" ? r.secondary : undefined
                    }
                    style={{
                      display: "block",
                      fontFamily: "var(--font-value)",
                      fontVariantNumeric: "tabular-nums",
                      fontSize: 10.5,
                      color: "var(--pg-muted-fg)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {r.secondary}
                  </span>
                )}
              </span>
              {r.badge && (
                <span
                  data-row-badge={r.badge.label}
                  style={{
                    fontSize: 9.5,
                    fontWeight: 600,
                    fontFamily: "var(--font-sans)",
                    color: statusColor(r.badge.tone),
                    border: "1px solid currentColor",
                    borderRadius: 4,
                    padding: "1px 5px",
                    flexShrink: 0,
                    whiteSpace: "nowrap",
                  }}
                >
                  {r.badge.label}
                </span>
              )}
              {r.trail}
              {r.linked && (
                <span
                  data-row-linked=""
                  className="pg-ui-xs"
                  style={{ color: "var(--pg-primary)", flexShrink: 0 }}
                >
                  {strings.t(M.onCanvas)}
                </span>
              )}
              {r.chevron && (
                <Icon
                  name="ui-chevron-right"
                  size={13}
                  style={{ color: "var(--pg-muted-fg)", flexShrink: 0 }}
                />
              )}
            </Tag>
          );
        })}
      </div>
    </div>
  );
}

/** A picked row's bar on its leading edge and a linked row's outline. */
function rowShadow(r: ListRowSpec): string | undefined {
  const marks: string[] = [];
  if (r.selected) marks.push("inset 3px 0 0 var(--pg-primary)");
  if (r.linked) marks.push("inset 0 0 0 1px var(--pg-primary)");
  return marks.length > 0 ? marks.join(", ") : undefined;
}

/** The arrows, Home and End move the focus between a listbox's rows. */
function moveFocus(e: KeyboardEvent<HTMLElement>): void {
  const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
  if (!keys.includes(e.key)) return;
  const rows = [
    ...e.currentTarget.querySelectorAll<HTMLElement>(
      ':scope > [role="option"]',
    ),
  ];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  const next =
    e.key === "Home"
      ? 0
      : e.key === "End"
        ? rows.length - 1
        : Math.max(
            0,
            Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)),
          );
  rows[next]?.focus();
  rows[next]?.scrollIntoView?.({ block: "nearest" });
}

/** Compact icon-button strip pinned above a list (New / Delete /
 *  Duplicate…). `trail` renders right-aligned (a context label). */
export function PanelToolbar({
  children,
  trail,
}: {
  children: ReactNode;
  trail?: ReactNode;
}) {
  return (
    <div
      data-panel-toolbar
      style={{
        display: "flex",
        alignItems: "center",
        gap: 5,
        padding: "10px 14px 2px",
      }}
    >
      {children}
      {trail != null && (
        <span
          className="pg-ui-xs"
          style={{ marginLeft: "auto", whiteSpace: "nowrap" }}
        >
          {trail}
        </span>
      )}
    </div>
  );
}

/** One toolbar icon button. Missing `onClick` renders it disabled —
 *  the honest-seam rule for unbacked actions. */
export function ToolbarBtn({
  icon,
  label,
  onClick,
  disabled,
  testId,
}: {
  icon: string;
  /** Tooltip / aria-label. */
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  testId?: string;
}) {
  const inert = disabled || onClick == null;
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={inert}
      data-toolbar-btn={testId ?? icon}
      onClick={onClick}
      onMouseEnter={(e) => {
        if (!inert) e.currentTarget.style.background = "var(--hover)";
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = "var(--pg-bg)";
      }}
      style={{
        width: 34,
        height: 30,
        borderRadius: 6,
        border: "1px solid var(--pg-border)",
        background: "var(--pg-bg)",
        color: "var(--chrome-icon)",
        cursor: inert ? "default" : "pointer",
        opacity: inert ? 0.45 : 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Icon name={icon} size={16} />
    </button>
  );
}
