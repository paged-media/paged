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

// THE swatch chooser (Direct Layout 19.10; the plan's §7 duplicates: the
// rail's fill and stroke picker and the Swatches panel's rows were two
// lists of the same swatches). One list of the document's swatches, in a
// grid or a list, with the swatch's identity beyond its colour (process
// and its space, spot, tint, gradient, registration), a search that keeps
// a group's members under the group's name, and None first where a
// destination can take it.
//
// What a press does is the caller's: `onPick` applies (the rail's popover,
// the Swatches browser's destination), `onSelect` picks rows for a group
// action (the browser's Move… and New group). A plain click selects the
// row and applies it; Cmd or Ctrl toggles it in the selection and Shift
// extends it, without applying anything. Enter applies the focused row,
// Space toggles it.
//
// A list of swatches and nothing else is a listbox. With controls in it (a
// row's details, a group's toggle and drawer) it is a grid: an option may
// hold no control, assistive technology would never reach it. The rows,
// their keys and the one tab stop are the same in both.
//
// A chip is the engine's colour of the swatch (`colorPreview`, through
// the document's colour management) or the gradient's ramp
// (`gradientDetail`). A row whose id names no document swatch (an edit
// context's palette entry, ADR 023) says it is unresolved, never a
// plausible grey.

import {
  useEffect,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { NoResults } from "@paged-media/panel-kit";
import { useStrings, type Strings } from "@paged-media/strings";
import type {
  ColorGroupSummary,
  ColorPreview,
  GradientSummary,
  SwatchSummary,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";

import { useCanvasClient } from "../state/canvas-client-context";
import { Icon } from "../icons";
import { normalizeSearch } from "../catalog/property-search";
import { rampCss } from "./GradientRamp";
import { COLOR } from "./messages";

/** The swatches no one may edit or delete (InDesign's reserved four). */
const RESERVED = new Set(["none", "paper", "black", "registration"]);

export function isReservedSwatch(kind: string): boolean {
  return RESERVED.has(kind);
}

/** What a swatch is beyond its colour, in words ("Process · CMYK",
 *  "Spot", "Registration · All plates"). */
export function swatchIdentity(
  strings: Strings,
  swatch: Pick<SwatchSummary, "kind" | "space">,
): string {
  const t = strings.t;
  switch (swatch.kind) {
    case "none":
      return t(COLOR.none);
    case "paper":
      return t(COLOR.paper);
    case "registration":
      return t(COLOR.registration);
    case "spot":
      return t(COLOR.spot);
    case "tint":
      return t(COLOR.tint);
    case "gradient":
      return t(COLOR.gradient);
    case "pattern":
      return t(COLOR.pattern);
    default: {
      const space = swatch.space?.toUpperCase();
      return space && space !== "UNKNOWN"
        ? t(COLOR.processIn, { space: space === "GRAY" ? "Gray" : space })
        : t(COLOR.process);
    }
  }
}

/** Whether `name` answers a search (case and accents aside; an empty
 *  search keeps every name). */
export function nameMatches(name: string, query: string): boolean {
  const q = normalizeSearch(query);
  return q === "" || normalizeSearch(name).includes(q);
}

/** The chips of the listed swatches and gradients, as the engine paints
 *  them. Read once per list, and again shortly after the document
 *  changes (a script, an undo or another panel recolours a swatch as
 *  surely as this one does), so a chip never keeps an old colour. */
export function useChipPaint(
  swatchIds: readonly string[],
  gradientIds: readonly string[] = [],
): {
  previews: ReadonlyMap<string, ColorPreview | null>;
  ramps: ReadonlyMap<string, string>;
} {
  const client = useCanvasClient();
  const swatchKey = swatchIds.join("\n");
  const gradientKey = gradientIds.join("\n");
  const [paint, setPaint] = useState<{
    previews: ReadonlyMap<string, ColorPreview | null>;
    ramps: ReadonlyMap<string, string>;
  }>(() => ({ previews: new Map(), ramps: new Map() }));
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ids = swatchKey === "" ? [] : swatchKey.split("\n");
    const grads = gradientKey === "" ? [] : gradientKey.split("\n");
    const read = () =>
      void Promise.all([
        Promise.all(
          ids.map((id) =>
            client.colorPreview(id).then(
              (p) => [id, p] as const,
              () => [id, null] as const,
            ),
          ),
        ),
        Promise.all(
          grads.map((id) =>
            client.gradientDetail(id).then(
              (d) =>
                [
                  id,
                  d
                    ? rampCss(
                        d.stops.map((s) => ({
                          stopColorRef: s.stopColorRef,
                          resolvedRgbHex: s.resolvedRgbHex,
                          locationPct: s.locationPct,
                          midpointPct: s.midpointPct ?? null,
                          opacityPct: s.opacityPct ?? null,
                        })),
                      )
                    : null,
                ] as const,
              () => [id, null] as const,
            ),
          ),
        ),
      ]).then(([p, g]) => {
        if (cancelled) return;
        const ramps = new Map<string, string>();
        for (const [id, css] of g) if (css) ramps.set(id, css);
        setPaint({ previews: new Map(p), ramps });
      });
    read();
    const off = onDocumentChange(client, () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(read, 120);
    });
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      off();
    };
  }, [client, swatchKey, gradientKey]);
  return paint;
}

/** How a press reaches the selection: alone, toggled, or a range. */
export type ChooserSelect = "only" | "toggle" | "range";

export interface SwatchChooserProps {
  swatches: readonly SwatchSummary[];
  gradients?: readonly GradientSummary[];
  /** Colour groups: each a collapsible section with its count; the
   *  swatches in none follow under "Document colors". */
  groups?: readonly ColorGroupSummary[];
  view: "grid" | "list";
  /** Narrows the list by name; a group's name keeps all its members. */
  query?: string;
  /** The ref the destination holds now (marked current). */
  current?: string | null;
  /** Offer None first. */
  none?: boolean;
  /** Apply a swatch, a gradient or None (`null`). */
  onPick?: (id: string | null) => void;
  /** Why a press cannot apply here (it then only selects). */
  pickBlocked?: string | null;
  /** The rows picked for a group action. */
  selected?: ReadonlySet<string>;
  onSelect?: (id: string, how: ChooserSelect) => void;
  /** A double press opens a swatch (its definition). */
  onOpen?: (id: string) => void;
  /** Controls at the end of a list row (the browser's details ↗). */
  rowEnd?: (id: string) => ReactNode;
  /** Controls at the end of a group's header (its drawer). */
  groupEnd?: (group: ColorGroupSummary) => ReactNode;
  /** The list's name for assistive technology. */
  label?: string;
  /** Clear the query (and any filter of the panel's): with it, a search
   *  that hides every swatch offers Clear filters (Direct Layout ch32, No
   *  results). */
  onClearQuery?: () => void;
  /** The search field Clear filters returns the focus to. */
  searchRef?: RefObject<HTMLInputElement | null>;
}

interface Row {
  id: string;
  name: string;
  identity: string;
  kind: string;
}

export function SwatchChooser(props: SwatchChooserProps) {
  const strings = useStrings();
  const {
    swatches,
    gradients = [],
    groups = [],
    view,
    query = "",
    current = null,
    none = false,
    onPick,
    pickBlocked = null,
    selected,
    onSelect,
    rowEnd,
    groupEnd,
  } = props;
  const { previews, ramps } = useChipPaint(
    swatches.map((s) => s.selfId),
    gradients.map((g) => g.selfId),
  );
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const toggleGroup = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const rowOf = (s: SwatchSummary): Row => ({
    id: s.selfId,
    name: s.name,
    identity: swatchIdentity(strings, s),
    kind: s.kind,
  });
  const searching = query.trim() !== "";
  // The listed swatches (None is the chooser's own row, not a swatch row).
  const listed = swatches.filter((s) => s.kind !== "none");
  const byId = new Map(listed.map((s) => [s.selfId, s]));
  const grouped = new Set(groups.flatMap((g) => g.members));
  const sections: Array<{
    group: ColorGroupSummary | null;
    key: string;
    title: string;
    rows: Row[];
  }> = [];
  for (const g of groups) {
    const members = g.members
      .map((m) => byId.get(m))
      .filter((s): s is SwatchSummary => s !== undefined);
    const rows = nameMatches(g.name, query)
      ? members
      : members.filter((s) => nameMatches(s.name, query));
    if (searching && rows.length === 0) continue;
    sections.push({
      group: g,
      key: g.selfId,
      title: g.name,
      rows: rows.map(rowOf),
    });
  }
  const rest = listed
    .filter((s) => !grouped.has(s.selfId))
    .filter((s) => nameMatches(s.name, query))
    .map(rowOf);
  if (
    rest.length > 0 ||
    (!searching && groups.length === 0 && listed.length > 0)
  ) {
    sections.push({
      group: null,
      key: "",
      title: strings.t(COLOR.documentColors),
      rows: rest,
    });
  }
  const gradientRows = gradients
    .filter((g) => nameMatches(g.name, query))
    .map((g) => ({
      id: g.selfId,
      name: g.name,
      identity: strings.t(COLOR.gradient),
      kind: "gradient",
    }));
  if (gradientRows.length > 0) {
    sections.push({
      group: null,
      key: "gradients",
      title: strings.t(COLOR.gradients),
      rows: gradientRows,
    });
  }
  const showNone = none && nameMatches(strings.t(COLOR.none), query);
  const total =
    sections.reduce((n, s) => n + s.rows.length, 0) + (showNone ? 1 : 0);
  // One tab stop: the current row, else the first.
  const order = [
    ...(showNone ? ["\u0000none"] : []),
    ...sections.flatMap((s) =>
      s.group && collapsed.has(s.key) && !searching
        ? []
        : s.rows.map((r) => r.id),
    ),
  ];
  const [focusId, setFocusId] = useState<string | null>(null);
  const stop =
    focusId !== null && order.includes(focusId)
      ? focusId
      : current !== null && order.includes(current)
        ? current
        : (order[0] ?? null);

  const press = (id: string | null, e: MouseEvent) => {
    const key = id ?? "\u0000none";
    setFocusId(key);
    if (id !== null && onSelect && (e.metaKey || e.ctrlKey)) {
      onSelect(id, "toggle");
      return;
    }
    if (id !== null && onSelect && e.shiftKey) {
      onSelect(id, "range");
      return;
    }
    if (id !== null) onSelect?.(id, "only");
    if (onPick && pickBlocked === null) onPick(id);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = e.target as HTMLElement;
    const target = from.closest<HTMLElement>("[data-chooser-option]");
    if (!target) return;
    // Enter and Space on a row's own control are that control's.
    if ((e.key === "Enter" || e.key === " ") && from.closest("button")) return;
    const key = target.getAttribute("data-chooser-option")!;
    const id = key === "\u0000none" ? null : key;
    const at = order.indexOf(key);
    let next: string | undefined;
    const back = e.key === "ArrowUp" || e.key === "ArrowLeft";
    if (view === "grid" && (e.key === "ArrowDown" || e.key === "ArrowUp"))
      next =
        chipAcross(e.currentTarget, target, back ? -1 : 1) ??
        order[at + (back ? -1 : 1)];
    else if (back || e.key === "ArrowDown" || e.key === "ArrowRight") {
      // Left is the next chip where the chips run from the right.
      const mirrored =
        view === "grid" && getComputedStyle(target).direction === "rtl";
      next = order[at + (back !== mirrored ? -1 : 1)];
    } else if (e.key === "Home") next = order[0];
    else if (e.key === "End") next = order[order.length - 1];
    else if (e.key === "Enter") {
      e.preventDefault();
      if (id !== null) onSelect?.(id, "only");
      if (onPick && pickBlocked === null) onPick(id);
      return;
    } else if (e.key === " " && id !== null && onSelect) {
      e.preventDefault();
      onSelect(id, "toggle");
      return;
    } else return;
    e.preventDefault();
    if (next === undefined) return;
    setFocusId(next);
    const root = e.currentTarget;
    root
      .querySelector<HTMLElement>(`[data-chooser-option="${CSS.escape(next)}"]`)
      ?.focus();
  };

  const controls = rowEnd !== undefined || groups.length > 0;
  // A grid's cell is the row's content (a list) or the chip (chips).
  const itemRole = !controls ? "option" : view === "list" ? "row" : "gridcell";
  const content = (cells: ReactNode) =>
    itemRole === "row" ? (
      <div role="gridcell" style={cellStyle}>
        {cells}
      </div>
    ) : (
      cells
    );
  const option = (row: Row) => {
    const preview = previews.get(row.id);
    const resolved = row.kind === "gradient" || preview !== null;
    const paint =
      row.kind === "gradient"
        ? (ramps.get(row.id) ?? "var(--pg-muted)")
        : row.kind === "pattern"
          ? "repeating-conic-gradient(#6b7280 0% 25%, #f3f4f6 0% 50%) 0 0 / 8px 8px"
          : (preview?.rgbHex ?? "var(--pg-muted)");
    const isCurrent = current === row.id;
    const isSelected = selected?.has(row.id) ?? false;
    const reserved = isReservedSwatch(row.kind);
    const words = `${row.name} · ${row.identity}`;
    const chip = (
      <span
        aria-hidden
        data-swatch-chip=""
        data-swatch-preview={
          row.kind === "pattern"
            ? "pattern"
            : preview === undefined || resolved
              ? undefined
              : "unresolved"
        }
        data-swatch-symbol={RESERVED_SYMBOL[row.kind] ? row.kind : undefined}
        title={resolved ? undefined : strings.t(COLOR.unresolved)}
        style={{
          ...(view === "grid" ? null : chipStyle),
          background: paint,
          borderStyle: resolved ? "solid" : "dashed",
        }}
      >
        <ReservedSymbol kind={row.kind} />
      </span>
    );
    return (
      <div
        key={row.id}
        role={itemRole}
        aria-selected={isSelected || (selected === undefined && isCurrent)}
        aria-label={words}
        aria-current={isCurrent ? "true" : undefined}
        tabIndex={stop === row.id ? 0 : -1}
        data-chooser-option={row.id}
        data-swatch-id={row.id}
        data-swatch-kind={row.kind}
        data-swatch-reserved={reserved || undefined}
        data-swatch-current={isCurrent || undefined}
        data-reveal-row={view === "list" && rowEnd ? "" : undefined}
        title={view === "grid" ? row.name : undefined}
        className={view === "grid" ? "pg-swatch-cell" : undefined}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          press(row.id, e);
        }}
        onDoubleClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          if ((e.target as HTMLElement).closest("button")) return;
          props.onOpen?.(row.id);
        }}
        style={
          view === "grid"
            ? undefined
            : {
                ...listRow,
                background: isSelected ? "var(--pg-selected-ref)" : undefined,
                color: isSelected ? "var(--pg-selected-ref-fg)" : undefined,
              }
        }
      >
        {content(
          <>
            {chip}
            {view === "list" && (
              <>
                <CurrentCheck on={isCurrent} />
                <span data-swatch-name="" title={row.name} style={nameStyle}>
                  {row.name}
                </span>
                {preview?.outOfGamut && (
                  <span
                    data-swatch-gamut="out"
                    title={strings.t(COLOR.outOfGamut)}
                    style={{ color: "var(--status-review)" }}
                  >
                    <Icon name="ui-warn" size={12} />
                  </span>
                )}
                {reserved && (
                  <span title={strings.t(COLOR.reserved)} style={mutedStyle}>
                    <Icon name="ui-lock" size={11} />
                  </span>
                )}
                <span data-swatch-identity="" style={identityStyle}>
                  {row.identity}
                </span>
              </>
            )}
          </>,
        )}
        {view === "list" && rowEnd && (
          // Secondary: shown on hover and keyboard focus, laid out
          // always, so the row never shifts (globals.css).
          <span role="gridcell" data-row-secondary="" style={secondaryStyle}>
            {rowEnd(row.id)}
          </span>
        )}
      </div>
    );
  };

  // With nothing listed what it holds is a note, no list.
  const role = total === 0 ? "group" : controls ? "grid" : "listbox";
  const line = controls && view === "grid" ? "row" : undefined;
  return (
    <div
      role={role}
      aria-label={props.label ?? strings.t(COLOR.swatches)}
      aria-multiselectable={onSelect && total > 0 ? true : undefined}
      data-swatch-chooser={view}
      onKeyDown={onKeyDown}
      className={view === "grid" ? "pg-swatch-grid" : undefined}
      style={
        view === "grid"
          ? undefined
          : { display: "flex", flexDirection: "column", gap: 2 }
      }
    >
      {showNone && (
        <div role={line} style={{ display: "contents" }}>
          <div
            role={itemRole}
            aria-selected={current === null && selected === undefined}
            aria-label={`${strings.t(COLOR.none)} · ${strings.t(COLOR.noFill)}`}
            aria-current={current === null ? "true" : undefined}
            tabIndex={stop === "\u0000none" ? 0 : -1}
            data-chooser-option={"\u0000none"}
            data-swatch-none=""
            title={strings.t(COLOR.none)}
            onClick={(e) => press(null, e)}
            className={view === "grid" ? "pg-swatch-cell" : undefined}
            style={view === "grid" ? undefined : listRow}
          >
            {content(
              <>
                <span
                  aria-hidden
                  data-swatch-chip=""
                  data-swatch-symbol="none"
                  style={{
                    ...(view === "grid" ? null : chipStyle),
                    background: "var(--pg-panel)",
                  }}
                >
                  <NoneMark />
                </span>
                {view === "list" && (
                  <>
                    <CurrentCheck
                      on={current === null && selected === undefined}
                    />
                    <span style={nameStyle}>{strings.t(COLOR.none)}</span>
                    <span data-swatch-identity="" style={identityStyle}>
                      {strings.t(COLOR.noFill)}
                    </span>
                  </>
                )}
              </>,
            )}
          </div>
        </div>
      )}
      {sections.map((s) => {
        const open = !s.group || searching || !collapsed.has(s.key);
        const count = s.group
          ? s.group.members.filter((m) => byId.has(m)).length
          : s.rows.length;
        return (
          <div
            key={s.key || "\u0000rest"}
            role={role === "grid" ? "rowgroup" : "group"}
            aria-label={strings.t(COLOR.group, { name: s.title, count })}
            data-swatch-section={
              s.group ? "group" : s.key === "" ? "document" : s.key
            }
            data-swatch-group={s.group ? s.key : undefined}
            data-swatch-group-count={s.group ? count : undefined}
            className={view === "grid" ? "pg-swatch-part" : undefined}
          >
            {(groups.length > 0 ||
              (s.key === "gradients" && view === "list")) && (
              <div
                role={controls ? "row" : undefined}
                data-swatch-group-header=""
                className={view === "grid" ? "pg-swatch-title" : undefined}
                style={headerStyle}
              >
                <span
                  role={controls ? "gridcell" : undefined}
                  style={headerCellStyle}
                >
                  {s.group ? (
                    <button
                      type="button"
                      data-group-toggle=""
                      aria-expanded={open}
                      aria-label={strings.t(
                        open ? COLOR.collapse : COLOR.expand,
                        { name: s.title },
                      )}
                      onClick={() => toggleGroup(s.key)}
                      style={toggleStyle}
                    >
                      <Icon
                        name={open ? "ui-chevron-down" : "ui-chevron-right"}
                        size={12}
                      />
                      <span data-swatch-group-name="" style={nameStyle}>
                        {s.title}
                      </span>
                      <span className="pg-value" data-swatch-group-size="">
                        {count}
                      </span>
                    </button>
                  ) : (
                    <span style={{ ...toggleStyle, cursor: "default" }}>
                      <span style={nameStyle}>{s.title}</span>
                    </span>
                  )}
                </span>
                {s.group && groupEnd && (
                  <span role="gridcell" style={secondaryStyle}>
                    {groupEnd(s.group)}
                  </span>
                )}
              </div>
            )}
            {open && (
              <div
                role={s.rows.length > 0 ? line : undefined}
                className={view === "grid" ? "pg-swatch-part" : undefined}
                style={
                  view === "grid"
                    ? undefined
                    : { display: "flex", flexDirection: "column" }
                }
              >
                {s.rows.map(option)}
              </div>
            )}
          </div>
        );
      })}
      {total === 0 && searching && props.onClearQuery ? (
        <NoResults
          attr="data-swatch-chooser-empty"
          message={strings.t(COLOR.noResults, { query: query.trim() })}
          search={props.searchRef}
          onClear={props.onClearQuery}
        />
      ) : total === 0 ? (
        <div
          data-swatch-chooser-empty=""
          style={{ ...mutedStyle, padding: "6px 2px" }}
        >
          {searching
            ? strings.t(COLOR.noResults, { query: query.trim() })
            : strings.t(COLOR.empty)}
        </div>
      ) : null}
    </div>
  );
}

/** The chip above (-1) or below (1) one, the nearest across; none past the
 *  first and the last line, where the keys go to the chip beside it. */
function chipAcross(
  root: HTMLElement,
  from: HTMLElement,
  dir: 1 | -1,
): string | undefined {
  const at = from.getBoundingClientRect();
  const half = at.height / 2;
  let best: { key: string; line: number; off: number } | undefined;
  for (const cell of root.querySelectorAll("[data-chooser-option]")) {
    const r = cell.getBoundingClientRect();
    const line = (r.top - at.top) * dir;
    if (line <= half) continue;
    const off = Math.abs(r.left - at.left);
    if (
      !best ||
      line < best.line - half ||
      (line < best.line + half && off < best.off)
    )
      best = { key: cell.getAttribute("data-chooser-option")!, line, off };
  }
  return best?.key;
}

/** The mark of the swatch the destination holds (Direct Layout 11.26): a
 *  check in a slot every row keeps, so marking a row moves no name. It is
 *  not the focus ring, which the keyboard's focus draws round a row. */
function CurrentCheck({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      data-swatch-current-check={on ? "" : undefined}
      style={{
        display: "inline-flex",
        flexShrink: 0,
        width: 12,
        visibility: on ? "visible" : "hidden",
        color: "var(--pg-text-primary)",
      }}
    >
      <Icon name="ui-check" size={12} />
    </span>
  );
}

/** The swatches that are not an ink of their own carry a symbol on their
 *  chip, so None, Paper and Registration are told apart by more than a
 *  white or black square (the brief's 11.26): Paper the page, Registration
 *  the target every plate prints. */
const RESERVED_SYMBOL: Record<string, "ui-page" | "ui-target"> = {
  paper: "ui-page",
  registration: "ui-target",
};

function ReservedSymbol({ kind }: { kind: string }) {
  const glyph = RESERVED_SYMBOL[kind];
  if (!glyph) return null;
  return (
    <span
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: "100%",
        height: "100%",
        color: kind === "registration" ? "#ffffff" : "#18191e",
      }}
    >
      <Icon name={glyph} size={12} />
    </span>
  );
}

function NoneMark() {
  return (
    <svg viewBox="0 0 16 16" width="100%" height="100%" aria-hidden>
      <line
        x1={2}
        y1={14}
        x2={14}
        y2={2}
        stroke="var(--pg-destructive)"
        strokeWidth={1.4}
      />
    </svg>
  );
}

/** A list row's chip; the grid's is its cell's (`.pg-swatch-cell`). */
const chipStyle: CSSProperties = {
  display: "inline-block",
  flexShrink: 0,
  width: 16,
  height: 16,
  borderRadius: 3,
  border: "1px solid var(--pg-field-outline)",
};

const listRow: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  minHeight: "max(var(--density-row-h, 28px), var(--target, 28px))",
  padding: "0 6px",
  borderRadius: "var(--density-field-radius, 4px)",
  cursor: "pointer",
};

/** The content of a row that is a grid's: the row's own layout. */
const cellStyle: CSSProperties = {
  display: "flex",
  flex: 1,
  minWidth: 0,
  alignItems: "center",
  gap: 8,
};

const secondaryStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
};

const nameStyle: CSSProperties = {
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  textAlign: "left",
};

const identityStyle: CSSProperties = {
  flexShrink: 0,
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
};

const mutedStyle: CSSProperties = {
  fontSize: "var(--dock-text-2)",
  color: "var(--pg-text-secondary)",
};

const headerStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 4,
  marginTop: 4,
};

const headerCellStyle: CSSProperties = {
  display: "flex",
  flex: 1,
  minWidth: 0,
};

const toggleStyle: CSSProperties = {
  display: "flex",
  flex: 1,
  minWidth: 0,
  alignItems: "center",
  gap: 6,
  height: 24,
  padding: "0 2px",
  border: "none",
  background: "transparent",
  color: "var(--pg-text-secondary)",
  fontSize: "var(--dock-text-2)",
  fontWeight: 600,
  cursor: "pointer",
};
