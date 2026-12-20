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

// The PATTERN OPTIONS panel — pattern editing mode. A field's copies are
// the live preview of the tile (pattern ARTWORK), every knob here is a
// real `PatternParams` field the recipe persists, and the panel's Bake /
// Re-plan buttons drive the SAME appliers the commands do — no second
// write path to drift from. Since WP6.9 a field also SAVES as a pattern
// swatch (the engine's pattern paint, engine ADR 1041): Save swatch
// writes it, Done writes it and removes the copies; the Swatches panel
// then applies it as a fill or a stroke.
//
// An expert-leaf REACT panel for the Layers / Appearance / Graphic
// Styles / Symbols / Live Paint reason (B-01): a list of records with
// per-row actions, plus an enum + numeric form, is above the v1 schema
// panel's scalar binding ceiling.
//
// The panel also says what is artwork and what is a swatch:
// `PATTERN_PANEL_NOTE` and `PATTERN_SWATCH_NOTE` are pinned by tests.
//
// ONE SAVE (Direct Layout 24.05). Save swatch, Done, Release and Delete
// copies made four combinations of swatch, artwork and editability. Now
// the field has one Save swatch with a visible choice of what happens to
// the copies after saving (remove them, or keep them), and the choice's
// result is said in words while it is pointed at. "Dim preview only"
// keeps the dimming a preview: the swatch and the field are saved at full
// opacity, and kept copies are rebuilt at full opacity (a second undo
// step). Release still keeps the editable artwork without a swatch. The
// tile bounds can be shown on the page, and the IDML fallback is said
// beside the Save.

import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import * as React from "react";

import {
  applyDeletePatternTiles,
  applyEditPattern,
  applyMakePattern,
  applyReleasePattern,
  applySavePatternSwatch,
  applySelectPatternTiles,
  patternLinks,
  readPatternLibrary,
  resolvePatternField,
  PATTERN_DEFAULTS,
  PATTERN_LEGACY_FIELD,
  type PatternField,
  type PatternLayout,
  type PatternParams,
} from "../commands/pattern";
import { patternTileBounds } from "../commands/pattern-tile-preview";
import { useFollowedDraft, usePanelReload } from "./use-panel-reload";
import {
  About,
  Checkbox,
  ChoiceGroup,
  ChoiceRow,
  color,
  FieldSelect,
  font,
  Refusal,
  useActionFeedback,
} from "@paged-media/panel-kit";
import { RecipeAutoUpdateToggle } from "./recipe-auto-update-toggle";
import { NumberRow, PanelIntro, tokenLabel } from "./panel-parts";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import { hostHere } from "../open-document";

const M = defineMessages("draw.patternPanel", {
  summary:
    "Pattern editing mode: tile the selected artwork into copies that preview the pattern, then save it as a pattern swatch any object can take as a fill or stroke.",
  note: "A pattern starts as pattern artwork: real copies of the artwork, which you can re-plan, select, delete or release. Save swatch turns the tile, the tile type, spacing and overlap into a pattern swatch in the document; the Swatches panel applies it as a fill (Alt: a stroke) to any object. After saving says whether the copies are then removed or kept as editable artwork. InDesign has no pattern swatch: an IDML export shows a stand-in color and keeps the pattern for paged to reopen. The copies always sit above the original; the overlap setting decides how the copies cover each other, and the vertical choice wins. Dimming sets the copies' opacity; with Dim preview only it is a preview, and the swatch and kept copies are saved at full opacity. While Update automatically is on, editing the original re-plans the copies in the same undo step; with it off, they change only when you choose Re-plan. Making, re-planning, releasing and deleting the copies and saving the swatch are one undo step each; the saved settings are kept outside undo.",
  rowLabel:
    "{layout} · {columns} × {rows} ({requested, plural, one {# copy} other {# copies}} requested, {placed} placed)",
  heading: "Patterns",
  makeHint: "Tile the selection with the settings below",
  selectArtwork: "Select artwork first",
  fromSelection: "+ From selection",
  tile: "Tile",
  layout: "Layout",
  layoutGrid: "Grid",
  layoutBrick: "Brick by row",
  layoutHex: "Hex",
  hSpacing: "Horizontal gap (negative overlaps)",
  vSpacing: "Vertical gap (negative overlaps)",
  rowShift: "Row shift (brick and hex)",
  copies: "Copies",
  columns: "Columns",
  rows: "Rows",
  dim: "Copy opacity",
  dimPreviewOnly: "Dim preview only",
  dimPreviewOnlyHint:
    "The copies are dimmed while you edit; the swatch and kept copies are saved at full opacity",
  showTile: "Show tile bounds",
  overlap: "Overlap (which copy is in front)",
  rightInFront: "Right in front",
  leftInFront: "Left in front",
  bottomInFront: "Bottom in front",
  topInFront: "Top in front",
  keepOnPage: "Keep tiles on the page",
  empty: "No patterns yet. Select artwork and choose + From selection.",
  replanHint:
    "Rebuild the copies with the settings above and the artwork's current shape",
  replan: "Re-plan",
  selectHint: "Select this pattern's copies",
  select: "Select",
  deleteHint: "Remove every copy and keep the original artwork",
  deleteCopies: "Delete copies",
  releaseHint:
    "Stop tracking this pattern without saving a swatch; all the artwork stays, editable",
  release: "Release",
  legacy:
    "{count} copies come from an older version that saved no settings. They can be released or deleted, but not re-planned.",
  title: "Pattern options",
  tileWidth: "Tile width (pt, 0 = artwork)",
  tileHeight: "Tile height (pt, 0 = artwork)",
  saveSwatchHint:
    "Save this pattern as a pattern swatch with the settings above (an earlier save is updated)",
  saveRemove: "Save swatch and remove copies",
  saveKeep: "Save swatch and keep copies",
  afterSaving: "After saving",
  removeCopies: "Remove copies",
  keepCopies: "Keep copies",
  removeResult:
    "Saving removes {count, plural, one {# copy} other {# copies}}; the original stays.",
  keepResult:
    "Saving keeps {count, plural, one {# copy} other {# copies}} as editable artwork.",
  keepResultFull:
    "Saving keeps {count, plural, one {# copy} other {# copies}} as editable artwork at full opacity.",
  idmlNote:
    "The original stays. IDML displays a fallback color for this pattern.",
  cancel: "Cancel",
  cancelHint: "Put the settings back to the saved ones",
  swatchOf: "Swatch: {swatch}",
});

export const PATTERN_PANEL_ID = "media.paged.draw.panel.pattern";

/** What the panel is for, in one sentence (shown at the top). */
export const PATTERN_SUMMARY = M.summary;

/** The "About" text. Exported so the conformance spec pins the wording. */
export const PATTERN_PANEL_NOTE = M.note;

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

/** The one-line summary a field row shows: its layout, its requested
 *  copy count and how many tiles are actually on the page. Pure —
 *  exported so the conformance spec pins the wording without a DOM. */
export function patternRowLabel(field: PatternField, placed: number): string {
  const requested = field.params.columns * field.params.rows - 1;
  return t(M.rowLabel, {
    layout: tokenLabel(field.params.layout),
    columns: field.params.columns,
    rows: field.params.rows,
    requested,
    placed,
  });
}

const LAYOUTS: readonly PatternLayout[] = ["grid", "brick", "hex"];
const LAYOUT_LABELS: Record<PatternLayout, string> = {
  grid: M.layoutGrid,
  brick: M.layoutBrick,
  hex: M.layoutHex,
};

type AfterSaving = "remove" | "keep";

/** The one Save (Direct Layout 24.05): the swatch, then what happens to
 *  the copies. With `dimPreviewOnly` the dimming is a preview: the swatch
 *  and the field are saved at full opacity, and kept copies are rebuilt
 *  at it. */
async function savePattern(
  host: BundleHost,
  field: string,
  draft: PatternParams,
  after: AfterSaving,
  dimPreviewOnly: boolean,
): Promise<string | null> {
  host = hostHere(host);
  const params = {
    patternId: field,
    ...draft,
    dim: dimPreviewOnly ? 100 : draft.dim,
  };
  if (after === "remove")
    return applySavePatternSwatch(host, { ...params, exit: true });
  const swatch = await applySavePatternSwatch(host, params);
  if (swatch && dimPreviewOnly && draft.dim !== 100)
    await applyEditPattern(host, params);
  return swatch;
}

export function makePatternPanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    const [fields, setFields] = React.useState<PatternField[]>([]);
    const [active, setActive] = React.useState<string | null>(null);
    const [placed, setPlaced] = React.useState<Record<string, number>>({});
    const [hasSelection, setHasSelection] = React.useState(false);
    const [draft, setDraft, followDraft] =
      useFollowedDraft<PatternParams>(PATTERN_DEFAULTS);
    const [after, setAfter] = React.useState<AfterSaving>("remove");
    /** The choice pointed at (hover or focus): its result is said. */
    const [pointed, setPointed] = React.useState<AfterSaving | null>(null);
    const [dimPreviewOnly, setDimPreviewOnly] = React.useState(true);
    const [showTile, setShowTile] = React.useState(false);

    // WHAT A RELOAD COSTS (`test/panels/pattern-panel.dom.test.tsx`, and it
    // may only go down): the recipe part once, and the document's links
    // once per document REVISION, out of the walk every panel shares. It
    // used to walk the document twice per reload (the resolve, then the
    // tally) and read the recipe twice, on every event.
    const reload = usePanelReload(
      host,
      "pattern",
      async ({ live, selection }) => {
        const library = await readPatternLibrary(host);
        if (!live()) return;
        const field = await resolvePatternField(host, undefined, library);
        if (!live()) return;
        const links = await patternLinks(host);
        if (!live()) return;
        const tally: Record<string, number> = {};
        for (const tile of links.tiles) {
          tally[tile.ref.pattern] = (tally[tile.ref.pattern] ?? 0) + 1;
        }
        setFields(library.fields);
        setHasSelection(selection.length > 0);
        setActive(field);
        setPlaced(tally);
        const saved = library.fields.find((f) => f.id === field);
        if (saved) followDraft(saved.id, saved.params);
      },
    );

    const { refusal, run } = useActionFeedback(host, reload, "draw panel");

    const numberRow = (
      label: string,
      value: number,
      onChange: (n: number) => void,
      attr: string,
      opts: {
        step?: number;
        length?: boolean;
        suffix?: string;
        min?: number;
        max?: number;
      } = {},
    ) => (
      <NumberRow
        host={host}
        label={label}
        value={value}
        attr={["data-draw-pattern-field", attr]}
        step={opts.step ?? 1}
        length={opts.length}
        suffix={opts.suffix}
        min={opts.min}
        max={opts.max}
        onCommit={onChange}
      />
    );

    const activeField = fields.find((f) => f.id === active) ?? null;
    const copiesOfActive = active ? (placed[active] ?? 0) : 0;
    const resultOf = (choice: AfterSaving) =>
      choice === "remove"
        ? s.t(M.removeResult, { count: copiesOfActive })
        : s.t(dimPreviewOnly ? M.keepResultFull : M.keepResult, {
            count: copiesOfActive,
          });

    // The tile bounds, on request: the plan reads the sources, so it is
    // never part of a reload.
    React.useEffect(() => {
      if (!showTile || !active) return;
      const layer = host.overlay.layer();
      let live = true;
      void patternTileBounds(host, active, draft).then((tile) => {
        if (!live || !tile) return;
        layer.set([{ pageId: tile.pageId, rect: tile.rect }]);
      });
      return () => {
        live = false;
        layer.dispose();
      };
    }, [showTile, active, draft]);

    return (
      <div
        style={{ padding: 12 }}
        data-draw-pattern-panel={fields.length}
        data-draw-pattern-active={active ?? ""}
      >
        <PanelIntro
          summary={s.t(PATTERN_SUMMARY)}
          attr="data-draw-pattern-intro"
        />
        <RecipeAutoUpdateToggle host={host} panel="pattern" />
        <div style={{ ...rowStyle, justifyContent: "space-between" }}>
          <span style={{ ...sectionStyle, paddingTop: 0 }}>
            {s.t(M.heading)} ({fields.length})
          </span>
          <button
            type="button"
            style={iconBtn}
            title={hasSelection ? s.t(M.makeHint) : s.t(M.selectArtwork)}
            data-draw-pattern-make
            disabled={!hasSelection}
            onClick={() => void run(() => applyMakePattern(host, draft))}
          >
            {s.t(M.fromSelection)}
          </button>
        </div>

        <Refusal text={refusal} />

        <div style={sectionStyle}>{s.t(M.tile)}</div>
        <div style={rowStyle}>
          <span style={{ flex: 1 }}>{s.t(M.layout)}</span>
          <FieldSelect
            aria-label={s.t(M.layout)}
            style={{ font: `12px ${font.sans}` }}
            data-draw-pattern-layout
            value={draft.layout}
            onChange={(e) =>
              setDraft({ ...draft, layout: e.target.value as PatternLayout })
            }
          >
            {LAYOUTS.map((l) => (
              <option key={l} value={l}>
                {s.t(LAYOUT_LABELS[l])}
              </option>
            ))}
          </FieldSelect>
        </div>
        {numberRow(
          s.t(M.tileWidth),
          draft.tile?.[0] ?? 0,
          (n) =>
            setDraft({
              ...draft,
              tile: n > 0 ? [n, draft.tile?.[1] ?? n] : null,
            }),
          "tileWidth",
          { length: true, min: 0 },
        )}
        {numberRow(
          s.t(M.tileHeight),
          draft.tile?.[1] ?? 0,
          (n) =>
            setDraft({
              ...draft,
              tile: n > 0 ? [draft.tile?.[0] ?? n, n] : null,
            }),
          "tileHeight",
          { length: true, min: 0 },
        )}
        {numberRow(
          s.t(M.hSpacing),
          draft.spacing[0],
          (n) => setDraft({ ...draft, spacing: [n, draft.spacing[1]] }),
          "spacingX",
          { length: true },
        )}
        {numberRow(
          s.t(M.vSpacing),
          draft.spacing[1],
          (n) => setDraft({ ...draft, spacing: [draft.spacing[0], n] }),
          "spacingY",
          { length: true },
        )}
        {numberRow(
          s.t(M.rowShift),
          Math.round(draft.offset * 100),
          (n) => setDraft({ ...draft, offset: n / 100 }),
          "offset",
          { step: 5, suffix: "%", min: 0, max: 100 },
        )}

        <div style={sectionStyle}>{s.t(M.copies)}</div>
        {numberRow(
          s.t(M.columns),
          draft.columns,
          (n) => setDraft({ ...draft, columns: n }),
          "columns",
        )}
        {numberRow(
          s.t(M.rows),
          draft.rows,
          (n) => setDraft({ ...draft, rows: n }),
          "rows",
        )}
        {numberRow(
          s.t(M.dim),
          draft.dim,
          (n) => setDraft({ ...draft, dim: n }),
          "dim",
          { suffix: "%", min: 0, max: 100 },
        )}
        <Checkbox
          label={s.t(M.dimPreviewOnly)}
          description={s.t(M.dimPreviewOnlyHint)}
          checked={dimPreviewOnly}
          onChange={setDimPreviewOnly}
          inputProps={{ "data-draw-pattern-dim-preview-only": "" } as object}
        />
        <div style={rowStyle}>
          <span style={{ flex: 1 }}>{s.t(M.overlap)}</span>
          <FieldSelect
            aria-label={s.t(M.overlap)}
            style={{ font: `12px ${font.sans}` }}
            data-draw-pattern-overlap-h
            value={draft.overlap.horizontal}
            onChange={(e) =>
              setDraft({
                ...draft,
                overlap: {
                  ...draft.overlap,
                  horizontal: e.target
                    .value as PatternParams["overlap"]["horizontal"],
                },
              })
            }
          >
            <option value="rightInFront">{s.t(M.rightInFront)}</option>
            <option value="leftInFront">{s.t(M.leftInFront)}</option>
          </FieldSelect>
          <FieldSelect
            aria-label={s.t(M.overlap)}
            style={{ font: `12px ${font.sans}` }}
            data-draw-pattern-overlap-v
            value={draft.overlap.vertical}
            onChange={(e) =>
              setDraft({
                ...draft,
                overlap: {
                  ...draft.overlap,
                  vertical: e.target
                    .value as PatternParams["overlap"]["vertical"],
                },
              })
            }
          >
            <option value="bottomInFront">{s.t(M.bottomInFront)}</option>
            <option value="topInFront">{s.t(M.topInFront)}</option>
          </FieldSelect>
        </div>
        <Checkbox
          label={s.t(M.keepOnPage)}
          checked={draft.fitToArtboard}
          onChange={(fitToArtboard) => setDraft({ ...draft, fitToArtboard })}
          inputProps={{ "data-draw-pattern-fit": "" } as object}
        />
        <Checkbox
          label={s.t(M.showTile)}
          checked={showTile}
          onChange={setShowTile}
          inputProps={{ "data-draw-pattern-show-tile": "" } as object}
        />

        {fields.length === 0 ? (
          <div style={mutedStyle}>{s.t(M.empty)}</div>
        ) : (
          fields.map((field) => (
            <div key={field.id} data-draw-pattern-row={field.id}>
              <div style={{ ...rowStyle, paddingTop: 8 }}>
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={patternRowLabel(field, placed[field.id] ?? 0)}
                >
                  {field.name}
                </span>
                <button
                  type="button"
                  style={iconBtn}
                  title={s.t(M.replanHint)}
                  data-draw-pattern-replan
                  onClick={() =>
                    void run(() =>
                      applyEditPattern(host, { patternId: field.id, ...draft }),
                    )
                  }
                >
                  {s.t(M.replan)}
                </button>
                <button
                  type="button"
                  style={iconBtn}
                  title={s.t(M.selectHint)}
                  data-draw-pattern-select
                  onClick={() =>
                    void run(() =>
                      applySelectPatternTiles(host, { patternId: field.id }),
                    )
                  }
                >
                  {s.t(M.select)}
                </button>
                <button
                  type="button"
                  style={iconBtn}
                  title={s.t(M.deleteHint)}
                  data-draw-pattern-unbake
                  onClick={() =>
                    void run(() =>
                      applyDeletePatternTiles(host, { patternId: field.id }),
                    )
                  }
                >
                  {s.t(M.deleteCopies)}
                </button>
                <button
                  type="button"
                  style={iconBtn}
                  title={s.t(M.releaseHint)}
                  data-draw-pattern-release
                  onClick={() =>
                    void run(() =>
                      applyReleasePattern(host, { patternId: field.id }),
                    )
                  }
                >
                  {s.t(M.release)}
                </button>
              </div>
              <div style={mutedStyle}>
                {patternRowLabel(field, placed[field.id] ?? 0)}
              </div>
              {field.swatch && (
                <div style={mutedStyle} data-draw-pattern-swatch={field.swatch}>
                  {s.t(M.swatchOf, { swatch: field.swatch })}
                </div>
              )}
            </div>
          ))
        )}

        {activeField && (
          <div data-draw-pattern-save-area={activeField.id}>
            <div style={sectionStyle}>{s.t(M.afterSaving)}</div>
            <ChoiceGroup
              label={s.t(M.afterSaving)}
              style={{ display: "flex", gap: 12 }}
            >
              {(["remove", "keep"] as const).map((choice) => (
                <ChoiceRow
                  key={choice}
                  checked={after === choice}
                  onChoose={() => setAfter(choice)}
                  onMouseEnter={() => setPointed(choice)}
                  onMouseLeave={() => setPointed(null)}
                  onFocus={() => setPointed(choice)}
                  onBlur={() => setPointed(null)}
                  style={{
                    ...rowStyle,
                    cursor: "pointer",
                    fontWeight: after === choice ? 600 : 400,
                  }}
                  data-draw-pattern-after={choice}
                >
                  {after === choice ? "◉" : "○"}{" "}
                  {s.t(choice === "remove" ? M.removeCopies : M.keepCopies)}
                </ChoiceRow>
              ))}
            </ChoiceGroup>
            {/* Both results take the same cell, the other one hidden: the
                area keeps the taller one's height, so pointing at a choice
                never moves the choices (a scrolled panel would shift them
                under the pointer between press and release). */}
            <div style={{ ...mutedStyle, display: "grid" }}>
              {(["remove", "keep"] as const).map((choice) => {
                const shown = (pointed ?? after) === choice;
                return (
                  <span
                    key={choice}
                    style={{
                      gridArea: "1 / 1",
                      visibility: shown ? "visible" : "hidden",
                    }}
                    aria-hidden={!shown}
                    data-draw-pattern-after-result={shown ? "" : undefined}
                  >
                    {resultOf(choice)}
                  </span>
                );
              })}
            </div>
            <div style={mutedStyle} data-draw-pattern-idml-note>
              {s.t(M.idmlNote)}
            </div>
            <div style={{ ...rowStyle, justifyContent: "flex-end" }}>
              <button
                type="button"
                style={iconBtn}
                title={s.t(M.cancelHint)}
                data-draw-pattern-cancel
                onClick={() => setDraft(activeField.params)}
              >
                {s.t(M.cancel)}
              </button>
              <button
                type="button"
                style={{ ...iconBtn, fontWeight: 600 }}
                title={s.t(M.saveSwatchHint)}
                data-draw-pattern-save
                onClick={() =>
                  void run(() =>
                    savePattern(
                      host,
                      activeField.id,
                      draft,
                      after,
                      dimPreviewOnly,
                    ),
                  )
                }
              >
                {s.t(after === "remove" ? M.saveRemove : M.saveKeep)}
              </button>
            </div>
          </div>
        )}

        {(placed[PATTERN_LEGACY_FIELD] ?? 0) > 0 && (
          <div style={mutedStyle} data-draw-pattern-legacy>
            {s.t(M.legacy, { count: placed[PATTERN_LEGACY_FIELD] ?? 0 })}
          </div>
        )}

        <About attr="data-draw-pattern-note">{s.t(PATTERN_PANEL_NOTE)}</About>
      </div>
    );
  };
  return {
    title: t(M.title),
    component: Component,
    defaultDock: "right",
  };
}
