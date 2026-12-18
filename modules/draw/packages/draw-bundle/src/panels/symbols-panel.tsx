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

// The SYMBOLS panel — the view over the document's symbols (the engine's
// `symbols` collection, engine ADR 1039) and over the INSTANCES the
// selection holds.
//
// An expert-leaf REACT panel for the Layers / Appearance / Graphic Styles
// reason (B-01): a LIST of named records with per-row actions is above
// the v1 schema panel's scalar binding ceiling. It reloads on BOTH
// `selection.onDidChange` and `document.onDidChange` (so undo/redo, a
// place and a redefine all move the instance counts with no polling) and
// writes through the EXACT appliers the commands use — no second write
// path to drift from.
//
// TWO VIEWS (Direct Layout 24.03). SELECTED INSTANCES is about the
// instances the selection holds: which symbol they draw, "Replace with"
// another (found by name, each with its artwork and how many instances it
// has), whether they keep their own transforms, and how many instances of
// the same symbol keep their link. DEFINITION is about the symbols: each
// row an artwork thumbnail, its name and use; the row chooses the symbol
// (the Symbol Sprayer's, and the one the options edit), and Place,
// Redefine… and Delete act on it. Redefine asks first and names the
// instances it rebuilds. The 9-slice insets sit beside a diagram of them.
//
// Reset transform and Break link are enabled only when the SELECTION
// holds an instance, because they operate on the selection, not on the
// row.

import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import * as React from "react";

import {
  applyBreakSymbolLink,
  applyDefineSymbol,
  applyDeleteSymbol,
  applyPlaceSymbolInstance,
  applyRedefineSymbol,
  applyResetSymbolTransform,
  type SymbolDefinition,
} from "../commands/symbols";
import {
  applyReplaceSymbol,
  applySymbolOptions,
  BIND_SYMBOL_OPTIONS_FOCUS,
} from "../commands/symbols";
import {
  chooseSymbol,
  currentSymbol,
  instancesIn,
  readEngineSymbols,
  type EngineSymbol,
} from "../commands/symbols-engine";
import { defaultNineSlice } from "@paged-media/vector-geometry";
import { usePanelReload } from "./use-panel-reload";
import {
  About,
  Checkbox,
  ChoiceGroup,
  ChoiceRow,
  color,
  ConfirmButton,
  FieldInput,
  font,
  Refusal,
  Tab,
  TabList,
  TabPanel,
  useActionFeedback,
} from "@paged-media/panel-kit";
import { ElementThumb } from "./element-thumb";
import { NumberRow, PanelIntro, tokenLabel } from "./panel-parts";
import { defineMessages, t, useStrings } from "@paged-media/strings";

const M = defineMessages("draw.symbolsPanel", {
  summary:
    "Save artwork as a named symbol and place linked copies of it; Redefine updates every copy.",
  rowLabel:
    "{pieces, plural, one {# piece} other {# pieces}} · {registration} registration · {instances, plural, one {# instance} other {# instances}}",
  heading: "Symbols",
  defineHint:
    "Save the selection as a new symbol (the selection itself is not changed)",
  selectArtwork: "Select artwork first",
  fromSelection: "+ From selection",
  resetHint:
    "Rebuild the selected instance where it is, undoing any scaling or edits",
  selectInstance: "Select a symbol instance first",
  resetTransform: "Reset transform",
  breakHint: "Keep the selected instance's artwork and drop its link",
  breakLink: "Break link",
  selectHint:
    "Select artwork to capture it as a symbol, or select an instance to reset or unlink it.",
  empty: "No symbols yet — select artwork and capture its definition.",
  placeHint: "Place an instance at the definition's capture point",
  place: "Place",
  redefine: "Redefine…",
  redefineHint:
    "Redefine from the selection: {count, plural, one {# instance is rebuilt and loses its own edits} other {# instances are rebuilt and lose their own edits}}",
  redefineQuestion: "Redefine {name} from the selection?",
  redefineDetails:
    "{count, plural, =0 {No instance of {name} is placed yet.} one {# instance of {name} will be rebuilt from the selection and lose its own edits.} other {# instances of {name} will be rebuilt from the selection and lose their own edits.}}",
  redefineAction: "Redefine",
  delete: "Delete",
  deleteHint:
    "Delete the symbol and unlink its instances (the placed artwork stays). Cannot be undone.",
  title: "Symbols",
  views: "Symbol views",
  viewInstances: "Selected instances",
  viewDefinition: "Definition",
  definitions: "Symbols in this document",
  usage:
    "{instances, plural, one {# instance} other {# instances}} · {pieces, plural, one {# piece} other {# pieces}}",
  noInstanceYet: "None placed",
  thumbOf: "Artwork of {name}",
  selectedOf: "{name} · {count} of {total} selected",
  selectedMixed:
    "{count, plural, one {# instance} other {# instances}} of {symbols, plural, one {# symbol} other {# symbols}} selected",
  noneSelected: "Select symbol instances on the page to replace them.",
  replaceWith: "Replace with",
  find: "Find a symbol",
  noMatch: "No symbol is named like “{query}”.",
  existing:
    "{count, plural, one {# existing instance} other {# existing instances}}",
  keepTransforms: "Keep instance transforms",
  keepTransformsOff:
    "Off: each replaced instance returns to the symbol's own size and angle where it stands.",
  chooseTarget: "Choose the symbol the selected instances should draw.",
  willChange:
    "{count, plural, one {Only the selected instance will change.} other {Only the # selected instances will change.}}",
  keepLink:
    "{count, plural, =0 {No other instance is placed.} one {# other instance keeps its link.} other {# other instances keep their link.}}",
  cancel: "Cancel",
  replaceN: "Replace {count}",
  options: "Symbol options",
  name: "Name",
  guides: "Enable guides for 9-slice scaling",
  guidesDiagram: "9-slice guides · {count} insets",
  guideLeft: "Left",
  guideTop: "Top",
  guideRight: "Right",
  guideBottom: "Bottom",
  apply: "Apply",
  optionsHint:
    "Guides are insets from the symbol's edges: scaling an instance keeps the corners at their size and stretches the edges and the centre. Drag them on the canvas with the 9-Slice Guides tool.",
  noteEngine:
    "Symbols are kept by the document: an instance draws its symbol, text, gradients and placed images included, and Redefine updates every instance at once. Reset transform returns the selected instance to the symbol's own size and angle where it is. Break link turns an instance back into ordinary artwork. Every action can be undone. IDML has no symbols: an exported file carries the artwork, and reopening it in paged brings the instances back.",
});

export { SYMBOLS_PANEL_ID } from "../commands/symbols";

/** What the panel is for, in one sentence (shown at the top). */
export const SYMBOLS_SUMMARY = M.summary;

/** The "About" text. Exported so the conformance spec pins the wording. */
export const SYMBOLS_NOTE = M.noteEngine;

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "3px 0",
  font: `12px ${font.sans}`,
};
const iconBtn: React.CSSProperties = {
  border: "none",
  background: "none",
  cursor: "pointer",
  padding: "0 3px",
  font: `12px ${font.sans}`,
  color: color.fg,
};
const sectionStyle: React.CSSProperties = {
  font: `11px ${font.sans}`,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  opacity: 0.65,
  paddingTop: 8,
};
const mutedStyle: React.CSSProperties = {
  opacity: 0.6,
  font: `12px ${font.sans}`,
};
const nameStyle: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};
const tabStyle = (on: boolean): React.CSSProperties => ({
  border: "none",
  background: "none",
  cursor: "pointer",
  padding: "0 4px",
  font: `12px ${font.sans}`,
  fontWeight: on ? 600 : 400,
  color: color.fg,
});

/** The one-line summary a symbol row shows: how much artwork the
 *  definition carries, where its registration point sits, and how many
 *  instances follow it. Pure — exported so the conformance spec pins the
 *  wording without a DOM. */
export function symbolRowLabel(
  symbol: SymbolDefinition,
  instances: number,
  pieceCount?: number,
): string {
  const pieces = pieceCount ?? symbol.pieces.length;
  return t(M.rowLabel, {
    pieces,
    registration: tokenLabel(symbol.registration).toLowerCase(),
    instances,
  });
}

/** What a Replace does to the selection, in words: how many selected
 *  instances change, and how many other instances of the symbols they
 *  draw keep their link. Pure — exported so a spec pins it. */
export function symbolReplaceConsequence(
  rows: readonly Pick<EngineSymbol, "id" | "instances">[],
  selected: ReadonlySet<string>,
): { changing: number; keeping: number } {
  let changing = 0;
  let keeping = 0;
  for (const row of rows) {
    const mine = row.instances.filter((i) => selected.has(i)).length;
    if (mine === 0) continue;
    changing += mine;
    keeping += row.instances.length - mine;
  }
  return { changing, keeping };
}

type SymbolView = "instances" | "definition";

/** The `{ kind, id }` an `instance:<id>` address names. */
function instanceParts(address: string | undefined): [string, string] | null {
  if (!address) return null;
  const at = address.indexOf(":");
  return at > 0 ? [address.slice(0, at), address.slice(at + 1)] : null;
}

/** A 9-slice diagram: the symbol's box with its four insets drawn as
 *  guides, to scale. */
function NineSliceDiagram(props: {
  bounds: [number, number, number, number];
  insets: [number, number, number, number];
}): React.ReactElement {
  const [top, left, bottom, right] = props.bounds;
  const w = Math.max(1, right - left);
  const h = Math.max(1, bottom - top);
  const scale = 64 / Math.max(w, h);
  const W = w * scale;
  const H = h * scale;
  const [l, t, r, b] = props.insets.map((v) => Math.max(0, v) * scale);
  return (
    <svg
      width={W + 2}
      height={H + 2}
      viewBox={`-1 -1 ${W + 2} ${H + 2}`}
      aria-hidden="true"
      data-draw-symbol-nine-slice-diagram=""
      style={{ flex: "none" }}
    >
      <rect
        x={0}
        y={0}
        width={W}
        height={H}
        fill="none"
        stroke={color.border}
      />
      {[
        [l, 0, l, H],
        [W - r, 0, W - r, H],
        [0, t, W, t],
        [0, H - b, W, H - b],
      ].map(([x1, y1, x2, y2], i) => (
        <line
          key={i}
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={color.primary}
          strokeDasharray="3 2"
        />
      ))}
    </svg>
  );
}

export function makeSymbolsPanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    // Engine ADR 1039 — the engine keeps the symbols (`document.symbols@1`);
    // the rows come from its `symbols` collection.
    const [rows, setRows] = React.useState<EngineSymbol[]>([]);
    const [hasSelection, setHasSelection] = React.useState(false);
    /** The selection's instances, as `instance:<id>` addresses. */
    const [picked, setPicked] = React.useState<readonly string[]>([]);
    // WP6.8 — the chosen symbol (Sprayer, Symbol Options) and the options
    // form over it.
    const [chosen, setChosen] = React.useState<string | null>(null);
    const [form, setForm] = React.useState<{
      id: string;
      name: string;
      guides: boolean;
      insets: [number, number, number, number];
    } | null>(null);
    /** The view shown; the first reload picks it from the selection. */
    const [view, setView] = React.useState<SymbolView | null>(null);
    /** Replace with: the symbol the selected instances would draw. */
    const [target, setTarget] = React.useState<string | null>(null);
    const [query, setQuery] = React.useState("");
    const [keepTransforms, setKeepTransforms] = React.useState(true);

    // WHAT A RELOAD COSTS (`test/panels/symbols-panel.dom.test.tsx`, and it
    // may only go down): the engine's symbols and the current symbol, two
    // reads. Which instances the selection holds is a lookup in them.
    const reload = usePanelReload(
      host,
      "symbols",
      async ({ live, selection }) => {
        const next = await readEngineSymbols(host);
        const current = await currentSymbol(host);
        if (!live()) return;
        const instances = instancesIn(selection).map((e) => `instance:${e.id}`);
        setRows(next);
        setPicked(instances);
        setView(
          (v) => v ?? (instances.length > 0 ? "instances" : "definition"),
        );
        setChosen(current?.id ?? null);
        setForm((f) => {
          const keep = f && current && f.id === current.id;
          if (keep || !current) return keep ? f : null;
          const [top, left, bottom, right] = current.bounds;
          return {
            id: current.id,
            name: current.name,
            guides: current.nineSlice !== null,
            insets: current.nineSlice
              ? [...current.nineSlice]
              : defaultNineSlice([left, top, right, bottom]),
          };
        });
        setHasSelection(selection.length > 0);
      },
    );

    const { refusal, run } = useActionFeedback(host, reload, "draw panel");

    // Symbol Options… (the menu row) names its symbol through a binding:
    // the panel re-reads, and the options form follows the chosen symbol.
    React.useEffect(() => {
      const sub = host.bindings.onDidChange((name) => {
        if (name === BIND_SYMBOL_OPTIONS_FOCUS) {
          setView("definition");
          reload();
        }
      });
      return () => sub.dispose();
    }, [reload]);

    const choose = (id: string) => {
      chooseSymbol(host, id);
      setForm(null);
      reload();
    };
    const chosenRow = rows.find((r) => r.id === chosen) ?? null;
    const pickedSet = new Set(picked);
    const sources = rows.filter((r) =>
      r.instances.some((i) => pickedSet.has(i)),
    );
    const isInstance = picked.length > 0;
    const consequence = symbolReplaceConsequence(rows, pickedSet);
    const needle = query.trim().toLowerCase();
    const found = needle
      ? rows.filter((r) => r.name.toLowerCase().includes(needle))
      : rows;
    const targetRow = rows.find((r) => r.id === target) ?? null;
    const replaces =
      targetRow !== null &&
      isInstance &&
      !(sources.length === 1 && sources[0]!.id === targetRow.id);
    const shown: SymbolView = view ?? "definition";

    const thumb = (row: EngineSymbol, size?: number) => {
      const parts = instanceParts(row.instances[0]);
      return (
        <ElementThumb
          host={host}
          kind={parts?.[0] ?? null}
          id={parts?.[1] ?? null}
          stamp={row.revision}
          size={size}
          label={s.t(M.thumbOf, { name: row.name })}
          fallback={s.t(M.noInstanceYet)}
          attr={["data-draw-symbol-thumb", row.id]}
        />
      );
    };

    const selectionLine =
      sources.length === 1
        ? s.t(M.selectedOf, {
            name: sources[0]!.name,
            count: picked.length,
            total: sources[0]!.instances.length,
          })
        : s.t(M.selectedMixed, {
            count: picked.length,
            symbols: sources.length,
          });

    const instancesView = (
      <>
        {isInstance ? (
          <div style={rowStyle} data-draw-symbol-selection>
            {selectionLine}
          </div>
        ) : (
          <div style={mutedStyle}>{s.t(M.noneSelected)}</div>
        )}
        <div style={sectionStyle}>{s.t(M.replaceWith)}</div>
        <div style={rowStyle}>
          <FieldInput
            type="search"
            aria-label={s.t(M.find)}
            placeholder={s.t(M.find)}
            value={query}
            data-draw-symbol-find
            onChange={(e) => setQuery(e.target.value)}
            style={{ flex: 1, font: `12px ${font.sans}` }}
          />
        </div>
        {found.length === 0 && rows.length > 0 && (
          <div style={mutedStyle} data-draw-symbol-no-match>
            {s.t(M.noMatch, { query: query.trim() })}
          </div>
        )}
        <ChoiceGroup label={s.t(M.replaceWith)}>
          {found.map((row) => (
            <ChoiceRow
              key={row.id}
              checked={target === row.id}
              onChoose={() => setTarget(row.id)}
              style={{ ...rowStyle, cursor: "pointer" }}
              data-draw-symbol-target={row.id}
            >
              {thumb(row, 24)}
              <span style={nameStyle}>
                {row.name} · {s.t(M.existing, { count: row.instances.length })}
              </span>
            </ChoiceRow>
          ))}
        </ChoiceGroup>
        <Checkbox
          label={s.t(M.keepTransforms)}
          description={keepTransforms ? undefined : s.t(M.keepTransformsOff)}
          checked={keepTransforms}
          onChange={setKeepTransforms}
          inputProps={{ "data-draw-symbol-keep-transforms": "" } as object}
        />
        {isInstance && (
          <div style={mutedStyle} data-draw-symbol-consequence>
            {targetRow
              ? `${s.t(M.willChange, { count: consequence.changing })} ${s.t(
                  M.keepLink,
                  { count: consequence.keeping },
                )}`
              : s.t(M.chooseTarget)}
          </div>
        )}
        <div style={{ ...rowStyle, justifyContent: "flex-end" }}>
          <button
            type="button"
            style={iconBtn}
            data-draw-symbol-replace-cancel
            disabled={target === null}
            onClick={() => setTarget(null)}
          >
            {s.t(M.cancel)}
          </button>
          <button
            type="button"
            style={{ ...iconBtn, fontWeight: 600 }}
            title={isInstance ? undefined : s.t(M.selectInstance)}
            data-draw-symbol-replace
            disabled={!replaces}
            onClick={() => {
              if (!targetRow) return;
              void run(() =>
                applyReplaceSymbol(host, targetRow.id, { keepTransforms }),
              ).then(() => setTarget(null));
            }}
          >
            {s.t(M.replaceN, { count: picked.length })}
          </button>
        </div>
      </>
    );

    const definitionView = (
      <>
        {rows.length === 0 ? (
          <div style={mutedStyle}>{s.t(M.empty)}</div>
        ) : (
          <ChoiceGroup label={s.t(M.definitions)}>
            {rows.map((row) => {
              const instances = row.instances.length;
              return (
                <ChoiceRow
                  key={row.id}
                  checked={chosen === row.id}
                  onChoose={() => choose(row.id)}
                  style={{
                    ...rowStyle,
                    cursor: "pointer",
                    fontWeight: chosen === row.id ? 600 : 400,
                  }}
                  data-draw-symbol-row={row.id}
                  data-draw-symbol-choose={row.id}
                  data-draw-symbol-instance-count={instances}
                >
                  {thumb(row)}
                  <span
                    style={nameStyle}
                    title={symbolRowLabel(
                      {
                        id: row.id,
                        name: row.name,
                        registration: "center",
                        origin: [0, 0],
                        pieces: [],
                      },
                      instances,
                      row.itemCount,
                    )}
                  >
                    {row.name}
                    <span style={{ ...mutedStyle, display: "block" }}>
                      {s.t(M.usage, {
                        instances,
                        pieces: row.itemCount,
                      })}
                    </span>
                  </span>
                  <button
                    type="button"
                    style={iconBtn}
                    title={s.t(M.placeHint)}
                    data-draw-symbol-place
                    onClick={() =>
                      void run(() => applyPlaceSymbolInstance(host, row.id))
                    }
                  >
                    {s.t(M.place)}
                  </button>
                  <ConfirmButton
                    style={iconBtn}
                    label={s.t(M.redefine)}
                    title={
                      hasSelection
                        ? s.t(M.redefineHint, { count: instances })
                        : s.t(M.selectArtwork)
                    }
                    disabled={!hasSelection}
                    question={s.t(M.redefineQuestion, { name: row.name })}
                    details={s.t(M.redefineDetails, {
                      count: instances,
                      name: row.name,
                    })}
                    confirmLabel={s.t(M.redefineAction)}
                    target={`${row.id}:${instances}`}
                    data-draw-symbol-redefine
                    onConfirm={() =>
                      void run(() => applyRedefineSymbol(host, row.id))
                    }
                  />
                  <ConfirmButton
                    style={iconBtn}
                    label={s.t(M.delete)}
                    title={s.t(M.deleteHint)}
                    question={row.name}
                    details={s.t(M.deleteHint)}
                    confirmLabel={s.t(M.delete)}
                    target={row.id}
                    data-draw-symbol-delete
                    onConfirm={() =>
                      void run(() => applyDeleteSymbol(host, row.id))
                    }
                  />
                </ChoiceRow>
              );
            })}
          </ChoiceGroup>
        )}

        {chosenRow && form && (
          <div data-draw-symbol-options={chosenRow.id}>
            <div style={sectionStyle}>{s.t(M.options)}</div>
            <label style={rowStyle}>
              <span style={{ width: 56 }}>{s.t(M.name)}</span>
              <FieldInput
                type="text"
                value={form.name}
                data-draw-symbol-option-name
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
            <Checkbox
              label={s.t(M.guides)}
              checked={form.guides}
              onChange={(guides) => setForm({ ...form, guides })}
              inputProps={{ "data-draw-symbol-option-guides": "" } as object}
            />
            {form.guides && (
              <div style={{ ...rowStyle, alignItems: "flex-start" }}>
                <NineSliceDiagram
                  bounds={chosenRow.bounds}
                  insets={form.insets}
                />
                <div style={{ flex: 1 }}>
                  <div style={mutedStyle}>
                    {s.t(M.guidesDiagram, { count: 4 })}
                  </div>
                  {(
                    [
                      [0, M.guideLeft],
                      [1, M.guideTop],
                      [2, M.guideRight],
                      [3, M.guideBottom],
                    ] as const
                  ).map(([i, label]) => (
                    <NumberRow
                      key={i}
                      host={host}
                      label={s.t(label)}
                      value={Math.round(form.insets[i] * 100) / 100}
                      min={0}
                      step={1}
                      length
                      attr={["data-draw-symbol-option-inset", String(i)]}
                      onCommit={(v) => {
                        const insets = [...form.insets] as [
                          number,
                          number,
                          number,
                          number,
                        ];
                        insets[i] = v;
                        setForm({ ...form, insets });
                      }}
                    />
                  ))}
                </div>
              </div>
            )}
            <div style={mutedStyle}>{s.t(M.optionsHint)}</div>
            <button
              type="button"
              style={iconBtn}
              data-draw-symbol-option-apply
              onClick={() =>
                void run(() =>
                  applySymbolOptions(host, {
                    symbolId: form.id,
                    name: form.name,
                    nineSlice: form.guides ? form.insets : null,
                  }).then((ok) => {
                    setForm(null);
                    return ok;
                  }),
                )
              }
            >
              {s.t(M.apply)}
            </button>
          </div>
        )}
      </>
    );

    return (
      <div
        style={{ padding: 12 }}
        data-draw-symbols-panel={rows.length}
        data-draw-symbol-selected={sources[0]?.id ?? ""}
        data-draw-symbols-view={shown}
      >
        <PanelIntro
          summary={s.t(SYMBOLS_SUMMARY)}
          attr="data-draw-symbols-intro"
        />
        <div style={{ ...rowStyle, justifyContent: "space-between" }}>
          <span style={{ ...sectionStyle, paddingTop: 0 }}>
            {s.t(M.heading)} ({rows.length})
          </span>
          <span style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              style={iconBtn}
              title={hasSelection ? s.t(M.defineHint) : s.t(M.selectArtwork)}
              data-draw-symbol-define
              disabled={!hasSelection}
              onClick={() => void run(() => applyDefineSymbol(host))}
            >
              {s.t(M.fromSelection)}
            </button>
            <button
              type="button"
              style={iconBtn}
              title={isInstance ? s.t(M.resetHint) : s.t(M.selectInstance)}
              data-draw-symbol-reset
              disabled={!isInstance}
              onClick={() => void run(() => applyResetSymbolTransform(host))}
            >
              {s.t(M.resetTransform)}
            </button>
            <button
              type="button"
              style={iconBtn}
              title={isInstance ? s.t(M.breakHint) : s.t(M.selectInstance)}
              data-draw-symbol-break
              disabled={!isInstance}
              onClick={() => void run(() => applyBreakSymbolLink(host))}
            >
              {s.t(M.breakLink)}
            </button>
          </span>
        </div>

        <Refusal text={refusal} />

        {!hasSelection && <div style={mutedStyle}>{s.t(M.selectHint)}</div>}

        <TabList label={s.t(M.views)} style={{ ...rowStyle, paddingTop: 6 }}>
          {(["instances", "definition"] as const).map((v) => (
            <Tab
              key={v}
              selected={shown === v}
              style={tabStyle(shown === v)}
              data-draw-symbols-tab={v}
              onClick={() => setView(v)}
            >
              {s.t(v === "instances" ? M.viewInstances : M.viewDefinition)}
            </Tab>
          ))}
        </TabList>
        <TabPanel selected={shown === "instances"}>{instancesView}</TabPanel>
        <TabPanel selected={shown === "definition"}>{definitionView}</TabPanel>

        <About attr="data-draw-symbols-note">{s.t(SYMBOLS_NOTE)}</About>
      </div>
    );
  };
  return {
    title: t(M.title),
    component: Component,
    defaultDock: "right",
  };
}
