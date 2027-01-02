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

// The control bar of a workbook that is the document (sheet ADR 546): how the
// selected cells look, and sort and filter. What a cell holds is in the
// formula row over the worksheet, its sheet in the tabs under it, so neither
// is here. Every control shows the active cell's value, writes the selection
// as one step and hands the keys back to the cells.

import {
  AlignGlyph,
  BarJoined,
  BarToggle,
  ColorInput,
  FieldSelect,
  keepFieldKeys,
} from "@paged-media/panel-kit";
import type {
  ControlContribution,
  ControlGroupContribution,
  ControlProps,
} from "@paged-media/plugin-api";
import { onDidChangeOf, useLive } from "@paged-media/react-live";
import { t, useStrings } from "@paged-media/strings";
import { useEffect, useState, type CSSProperties } from "react";

import type { Refused } from "../application";
import { parseA1Range } from "../data-tools";
import type { CellStylePatch } from "../engine";
import type { BorderKind, SessionResult, WorkbookSession } from "../session";
import type { WorksheetUi } from "../surface/worksheet-ui";
import { BAR, FORMAT_BAR } from "./messages";
import {
  buildNumberFormat,
  choiceOf,
  CURRENCIES,
  FORMAT_KINDS,
  MAX_DECIMALS,
  type CurrencyCode,
  type FormatKind,
} from "./number-format";
import { SHEET_CONTEXT } from "./sheet-bar";

const NS = "media.paged.sheet.bar";

/** The families a workbook is most often set in; the two that open files
 *  name most have metric stand-ins. */
const FAMILIES = [
  "Arial",
  "Calibri",
  "Cambria",
  "Courier New",
  "Georgia",
  "Helvetica",
  "Times New Roman",
  "Verdana",
];

const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];

const EDGES: readonly BorderKind[] = [
  "none",
  "all",
  "outline",
  "top",
  "bottom",
  "left",
  "right",
];

const ALIGNMENTS = [
  ["left", "flex-start"],
  ["center", "center"],
  ["right", "flex-end"],
] as const;

const row: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 4,
  flexShrink: 0,
};

const numbers = (values: readonly number[], own: number | undefined) =>
  own === undefined || values.includes(own)
    ? values
    : [...values, own].sort((a, b) => a - b);

export interface FormatBarDeps {
  session: WorkbookSession;
  ui: WorksheetUi;
  refused: Refused;
}

export function makeFormatBar({ session, ui, refused }: FormatBarDeps): {
  groups: ControlGroupContribution[];
  controls: ControlContribution[];
} {
  /** What the bar shows: the active cell's look. */
  function useLook() {
    const live = useLive(session, onDidChangeOf);
    const look = live.styleAtTarget();
    return { live, look, off: look === null };
  }

  /** What is being typed is kept first; a cell that refuses it keeps the
   *  person there. */
  const act = (run: () => SessionResult) => {
    if (session.isCellEditing() && !session.commitCellEdit()) return;
    const r = run();
    if (!r.ok) refused("formatCells", r.message);
    ui.focusCells();
  };
  const style = (patch: CellStylePatch) => act(() => session.setStyle(patch));

  function Font(_props: ControlProps) {
    const { t: tr } = useStrings();
    const { look, off } = useLook();
    const own = look?.fontName ?? "";
    const families =
      own === "" || FAMILIES.includes(own) ? FAMILIES : [own, ...FAMILIES];
    return (
      <FieldSelect
        data-format-bar="font"
        aria-label={tr(FORMAT_BAR.font)}
        title={tr(FORMAT_BAR.font)}
        disabled={off}
        value={own}
        onChange={(e) => style({ fontName: e.currentTarget.value })}
        onKeyDown={keepFieldKeys}
        className="pg-select"
        style={{ flexShrink: 0, width: 128 }}
      >
        {families.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
      </FieldSelect>
    );
  }

  function Size(_props: ControlProps) {
    const { t: tr } = useStrings();
    const { look, off } = useLook();
    const own = look?.fontSize;
    return (
      <FieldSelect
        data-format-bar="size"
        aria-label={tr(FORMAT_BAR.size)}
        title={tr(FORMAT_BAR.size)}
        disabled={off}
        value={own === undefined ? "" : String(own)}
        onChange={(e) => style({ fontSize: Number(e.currentTarget.value) })}
        onKeyDown={keepFieldKeys}
        className="pg-select"
        style={{ flexShrink: 0, width: 60 }}
      >
        {numbers(SIZES, own).map((n) => (
          <option key={n} value={String(n)}>
            {n}
          </option>
        ))}
      </FieldSelect>
    );
  }

  function Emphasis(_props: ControlProps) {
    const { t: tr } = useStrings();
    const { look, off } = useLook();
    const toggle = (key: "bold" | "italic" | "underline" | "strike") => ({
      "data-format-bar": key,
      label: tr(FORMAT_BAR[key]),
      on: look?.[key] === true,
      off,
      onClick: () => style({ [key]: look?.[key] !== true }),
    });
    return (
      <BarJoined label={tr(FORMAT_BAR.emphasis)}>
        <BarToggle {...toggle("bold")}>
          <b>B</b>
        </BarToggle>
        <BarToggle {...toggle("italic")}>
          <i style={{ fontFamily: "serif" }}>I</i>
        </BarToggle>
        <BarToggle {...toggle("underline")}>
          <u>U</u>
        </BarToggle>
        <BarToggle {...toggle("strike")}>
          <s>S</s>
        </BarToggle>
      </BarJoined>
    );
  }

  /** A colour of the cells: the chip opens the picker, the cross takes the
   *  cell's own away. */
  function Colour({
    of,
    fallback,
    label,
    clear,
  }: {
    of: "fontColor" | "fill";
    fallback: string;
    label: string;
    clear: string;
  }) {
    const { look, off } = useLook();
    const own = look?.[of] || null;
    // What the picker is being dragged over; the cells take the last one.
    const [draft, setDraft] = useState<string | null>(null);
    useEffect(() => setDraft(null), [own]);
    return (
      <span style={row} data-format-bar={of}>
        <ColorInput
          compact
          value={draft ?? own ?? fallback}
          ariaLabel={label}
          title={label}
          disabled={off}
          onChange={setDraft}
          onCommit={(hex) => {
            if (hex !== own) style({ [of]: hex });
          }}
        />
        <BarToggle
          alone
          label={clear}
          off={off || own === null}
          onClick={() => style({ [of]: "" })}
          data-format-bar-clear={of}
        >
          <span aria-hidden>∅</span>
        </BarToggle>
      </span>
    );
  }

  function TextColour(_props: ControlProps) {
    const { t: tr } = useStrings();
    return (
      <Colour
        of="fontColor"
        fallback="#000000"
        label={tr(FORMAT_BAR.textColour)}
        clear={tr(FORMAT_BAR.automaticColour)}
      />
    );
  }

  function Fill(_props: ControlProps) {
    const { t: tr } = useStrings();
    return (
      <Colour
        of="fill"
        fallback="#ffffff"
        label={tr(FORMAT_BAR.fill)}
        clear={tr(FORMAT_BAR.noFill)}
      />
    );
  }

  function Borders(_props: ControlProps) {
    const { t: tr } = useStrings();
    const { off } = useLook();
    return (
      <FieldSelect
        data-format-bar="borders"
        aria-label={tr(FORMAT_BAR.borders)}
        title={tr(FORMAT_BAR.borders)}
        disabled={off}
        // It acts; what each edge has is in Format cells.
        value=""
        onChange={(e) => {
          const kind = e.currentTarget.value as BorderKind;
          act(() =>
            session.setBorders(kind, { style: "thin", color: "#000000" }),
          );
        }}
        onKeyDown={keepFieldKeys}
        className="pg-select"
        style={{ flexShrink: 0, width: 108 }}
      >
        <option value="" disabled>
          {tr(FORMAT_BAR.borders)}
        </option>
        {EDGES.map((kind) => (
          <option key={kind} value={kind}>
            {tr(FORMAT_BAR[`edge_${kind}`])}
          </option>
        ))}
      </FieldSelect>
    );
  }

  function Alignment(_props: ControlProps) {
    const { t: tr } = useStrings();
    const { look, off } = useLook();
    return (
      <span style={row}>
        <BarJoined label={tr(FORMAT_BAR.alignment)}>
          {ALIGNMENTS.map(([to, justify]) => (
            <BarToggle
              key={to}
              data-format-bar={`align-${to}`}
              label={tr(FORMAT_BAR[to])}
              on={look?.hAlign === to}
              off={off}
              onClick={() =>
                style({ hAlign: look?.hAlign === to ? "general" : to })
              }
            >
              <AlignGlyph justify={justify} />
            </BarToggle>
          ))}
        </BarJoined>
        <BarToggle
          alone
          data-format-bar="wrap"
          label={tr(FORMAT_BAR.wrap)}
          on={look?.wrap === true}
          off={off}
          onClick={() => style({ wrap: look?.wrap !== true })}
        >
          <span aria-hidden>↩</span>
        </BarToggle>
      </span>
    );
  }

  function Merge(_props: ControlProps) {
    const { t: tr } = useStrings();
    const { live, off } = useLook();
    const at = live.formatTarget();
    const merged = (live.layout()?.merges ?? []).some((m) => {
      const r = parseA1Range(m);
      return (
        !!r &&
        !!at &&
        r.top <= at.bottom &&
        r.bottom >= at.top &&
        r.left <= at.right &&
        r.right >= at.left
      );
    });
    return (
      <BarToggle
        alone
        data-format-bar="merge"
        label={tr(FORMAT_BAR.merge)}
        on={merged}
        off={off}
        onClick={() =>
          act(() => (merged ? session.unmergeTarget() : session.mergeTarget()))
        }
      >
        <span aria-hidden>⇥⇤</span>
      </BarToggle>
    );
  }

  function NumberFormat(_props: ControlProps) {
    const { t: tr } = useStrings();
    const { look, off } = useLook();
    const choice = choiceOf(look?.numFmt);
    const write = (patch: Partial<typeof choice>) =>
      style({ numFmt: buildNumberFormat({ ...choice, ...patch }) });
    const decimals = (by: 1 | -1) => {
      // General shows what there is: its first step is a number's.
      const from = choice.kind === "general" ? 0 : choice.decimals;
      write({
        kind: choice.kind === "general" ? "number" : choice.kind,
        decimals: Math.min(MAX_DECIMALS, Math.max(0, from + by)),
      });
    };
    return (
      <span style={row}>
        <FieldSelect
          data-format-bar="number"
          aria-label={tr(FORMAT_BAR.numberFormat)}
          title={tr(FORMAT_BAR.numberFormat)}
          disabled={off}
          value={choice.kind}
          onChange={(e) => write({ kind: e.currentTarget.value as FormatKind })}
          onKeyDown={keepFieldKeys}
          className="pg-select"
          style={{ flexShrink: 0, width: 104 }}
        >
          {FORMAT_KINDS.map((k) => (
            <option key={k} value={k}>
              {tr(BAR[k])}
            </option>
          ))}
        </FieldSelect>
        {choice.kind === "currency" ? (
          <FieldSelect
            data-format-bar="currency"
            aria-label={tr(BAR.currency)}
            disabled={off}
            value={choice.currency}
            onChange={(e) =>
              write({ currency: e.currentTarget.value as CurrencyCode })
            }
            onKeyDown={keepFieldKeys}
            className="pg-select"
            style={{ flexShrink: 0, width: 72 }}
          >
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
          </FieldSelect>
        ) : null}
        <BarJoined label={tr(BAR.decimals)}>
          <BarToggle
            data-format-bar="fewer"
            label={tr(FORMAT_BAR.fewerDecimals)}
            off={off || choice.kind === "general" || choice.decimals === 0}
            onClick={() => decimals(-1)}
          >
            <span aria-hidden>.0</span>
          </BarToggle>
          <BarToggle
            data-format-bar="more"
            label={tr(FORMAT_BAR.moreDecimals)}
            off={off || choice.decimals === MAX_DECIMALS}
            onClick={() => decimals(1)}
          >
            <span aria-hidden>.00</span>
          </BarToggle>
        </BarJoined>
      </span>
    );
  }

  function SortFilter(_props: ControlProps) {
    const { t: tr } = useStrings();
    const { live, off } = useLook();
    return (
      <BarJoined label={tr(FORMAT_BAR.sortFilter)}>
        <BarToggle
          data-format-bar="sort"
          label={tr(FORMAT_BAR.sort)}
          off={off}
          onClick={() => void session.openDataCard({ kind: "sort" })}
        >
          <span aria-hidden>⇅</span>
        </BarToggle>
        <BarToggle
          data-format-bar="filter"
          label={tr(FORMAT_BAR.filter)}
          on={live.isFiltered()}
          off={off}
          onClick={() => act(() => session.toggleAutofilter())}
        >
          <span aria-hidden>▽</span>
        </BarToggle>
      </BarJoined>
    );
  }

  const contexts = [SHEET_CONTEXT];
  const groups: ControlGroupContribution[] = [];
  const controls: ControlContribution[] = [];
  const add = (
    id: string,
    label: string,
    priority: number,
    parts: readonly [
      id: string,
      label: string,
      render: ControlContribution["render"],
      minWidth: number,
    ][],
  ) => {
    const group = `${NS}.${id}`;
    groups.push({
      id: group,
      label,
      contexts,
      order: 10 * (groups.length + 1),
      priority,
    });
    for (const [part, name, render, minWidth] of parts)
      controls.push({
        id: `${group}.${part}`,
        label: name,
        contexts,
        group,
        type: "custom",
        render,
        minWidth,
      });
  };
  add("font", t(FORMAT_BAR.font), 90, [
    ["family", t(FORMAT_BAR.font), Font, 128],
    ["size", t(FORMAT_BAR.size), Size, 60],
  ]);
  add("emphasis", t(FORMAT_BAR.emphasis), 85, [
    ["emphasis", t(FORMAT_BAR.emphasis), Emphasis, 132],
  ]);
  add("colour", t(FORMAT_BAR.colour), 70, [
    ["text", t(FORMAT_BAR.textColour), TextColour, 62],
    ["fill", t(FORMAT_BAR.fill), Fill, 62],
  ]);
  add("number", t(FORMAT_BAR.numberFormat), 80, [
    ["format", t(FORMAT_BAR.numberFormat), NumberFormat, 176],
  ]);
  add("alignment", t(FORMAT_BAR.alignment), 75, [
    ["alignment", t(FORMAT_BAR.alignment), Alignment, 138],
    ["merge", t(FORMAT_BAR.merge), Merge, 34],
  ]);
  add("borders", t(FORMAT_BAR.borders), 60, [
    ["borders", t(FORMAT_BAR.borders), Borders, 108],
  ]);
  add("data", t(FORMAT_BAR.sortFilter), 50, [
    ["sortFilter", t(FORMAT_BAR.sortFilter), SortFilter, 68],
  ]);
  return { groups, controls };
}
