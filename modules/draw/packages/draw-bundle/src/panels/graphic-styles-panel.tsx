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

// The GRAPHIC STYLES panel — the view over the document-resident style
// library that `commands/graphic-styles.ts` models, and over the LINK
// the selected object carries into it.
//
// An expert-leaf REACT panel for the Layers/Appearance reason (B-01): a
// LIST of named records with per-row actions is above the v1 schema
// panel's scalar binding ceiling. It reloads on BOTH
// `selection.onDidChange` and `document.onDidChange` (so undo/redo, a
// foreign appearance edit and a redefine all move the override badge
// with no polling) and writes through the EXACT appliers the commands
// use — no second write path to drift from.
//
// WHAT THE ROWS SAY, and why each word is load-bearing:
//   · "linked" — this object's envelope carries a reference to the row's
//     style. The link is what makes this a style rather than a paste.
//   · "overridden" — the object is still linked, but its live appearance
//     no longer digests to what the style gave it (someone edited it
//     directly). Detected, not stored: nothing is written when an
//     override happens, so every editing surface produces a truthful
//     badge without knowing this panel exists.
//   · the linked COUNT per row — how many objects a Redefine will move.
//     Redefine overwrites overrides, so the number is the blast radius
//     and the panel shows it before the click, not after.
//
// DIRECT LAYOUT 24.02. The selection's appearance is shown as a
// miniature (the engine draws it) with its fill and stroke. Redefine…
// asks first and names how many linked objects change, and how many of
// them carry local changes. Review overrides takes the user to each
// linked object with local changes and back to where they were. Save as
// new… saves the selection's look under a new name WITHOUT relinking it:
// the object keeps its local changes and its original link. The override
// count is a property read per linked object, so it is read when Review
// or Redefine asks, never in the reload.

import type {
  BundleHost,
  ElementId,
  PanelProps,
} from "@paged-media/plugin-api";
import * as React from "react";

import {
  applyBreakGraphicStyleLink,
  applyDeleteGraphicStyle,
  applyGraphicStyleToSelection,
  applyRedefineGraphicStyle,
  applySaveGraphicStyle,
  graphicAppearanceOf,
  graphicStyleLinkCounts,
  graphicStyleOverridden,
  graphicStyleRefOf,
  graphicStyleRefusalOf,
  readGraphicStyleLibrary,
  type GraphicStyle,
  type GraphicStyleBase,
  type GraphicStyleRef,
} from "../commands/graphic-styles";
import {
  exportGraphicStyles,
  importGraphicStyles,
  mergeGraphicStylesIn,
} from "../commands/graphic-styles-native";
import { resolveAppearanceCarrier } from "../commands/appearance-legacy";
import {
  graphicStyleOverrides,
  revealElement,
  returnTo,
  type ReviewOrigin,
} from "../commands/graphic-style-overrides";
import { usePanelReload } from "./use-panel-reload";
import {
  About,
  Checkbox,
  color,
  ConfirmButton,
  FieldInput,
  font,
  Refusal,
  useActionFeedback,
  useConfirm,
} from "@paged-media/panel-kit";
import { ElementThumb } from "./element-thumb";
import { PanelIntro, tokenLabel } from "./panel-parts";
import { hostHere } from "../open-document";
import { defineMessages, t, useStrings } from "@paged-media/strings";

const M = defineMessages("draw.graphicStylesPanel", {
  summary:
    "Save the selected object's complete look as a named style and apply it to other objects, which stay linked to it.",
  note: "A graphic style holds the stacked fills and strokes plus the object's own fill, tint, stroke, weight, opacity and blend mode, and on this editor the object's effects too. Redefine updates every linked object. Editing a linked object directly keeps the link and marks the object overridden; the next Redefine replaces that change, so break the link first to keep it. Break link keeps the look and drops the link. The library is saved in the document. Saving, renaming and deleting a style cannot be undone. Lines have no fill, tint, opacity or blend mode, so those parts of a style are skipped on lines, and a baked appearance has to be released before a style can be saved from it or applied to it.",
  baseOnly: "base paint only",
  paints:
    "{fills, plural, one {# fill} other {# fills}} · {strokes, plural, one {# stroke} other {# strokes}}",
  rowLinked: "{paints} · {count} linked",
  deletedStyle: "a deleted style",
  heading: "Graphic styles",
  selectFirst: "Select an object first",
  releaseFirst: "Release the baked appearance first",
  saveHint:
    "Save the selection's look as a new style and link the selection to it",
  fromSelection: "+ From selection",
  breakHint: "Keep the selection's look and drop its link to the style",
  notLinked: "The selection is not linked to a style",
  breakLink: "Break link",
  bakedNote:
    "The selection's appearance is baked. Release it in the Appearance panel before saving or applying a graphic style.",
  selectToLink:
    "Select an object to link it to a style, or to save its appearance as a new one.",
  follows: "Selection follows",
  overriddenHint:
    "Still linked, but this object's appearance was edited directly — a Redefine will overwrite the change",
  overridden: "overridden",
  library: "Library",
  empty: "No graphic styles yet — select an object and save its appearance.",
  linked: "linked",
  applyHint: "Apply this style to the selection and link it",
  apply: "Apply",
  redefineHint:
    "Redefine from the selection: {count, plural, one {# linked object} other {# linked objects}} will change, overrides included",
  redefine: "Redefine…",
  redefineQuestion: "Redefine {name} from the selection?",
  redefineDetails:
    "Redefining {name} will update {count, plural, one {# linked object} other {# linked objects}}, including {overrides, plural, =0 {none with local changes} one {# with local changes} other {# with local changes}}.",
  redefineAction: "Redefine",
  find: "Find a graphic style",
  noMatch: "No graphic style is named like “{query}”.",
  links: "{count, plural, one {# link} other {# links}}",
  localOverrides:
    "{count, plural, =0 {no local overrides} one {# local override} other {# local overrides}}",
  selectedAppearance: "Selected appearance",
  appearanceOf: "Appearance of the selection",
  noMiniature: "No preview",
  fillLine: "Fill · {paint}",
  strokeLine: "Stroke · {weight} pt · {paint}",
  strokeNone: "Stroke · None",
  none: "None",
  review: "Review overrides",
  reviewHint:
    "Go to each object linked to this style that has local changes, then back",
  reviewing: "{name} · override {at} of {count}",
  noOverrides: "No object linked to {name} has local changes.",
  previous: "Previous",
  next: "Next",
  back: "Back",
  backHint: "Back to the page and selection you started from",
  saveNew: "Save as new…",
  saveNewHint:
    "Save the selection's look as a new style; the selection keeps its own link and changes",
  newName: "Name of the new style",
  save: "Save",
  cancel: "Cancel",
  delete: "Delete",
  deleteHint:
    "Delete the style and unlink the objects that used it (their look stays). Cannot be undone.",
  title: "Graphic styles",
  importLibrary: "Import…",
  importHint: "Add the styles of a graphic style library file to this document",
  exportLibrary: "Export…",
  exportHint: "Save this document's graphic styles as a library file",
  merge: "Merge",
  mergeHint: "Make a new style from the checked styles, in their order",
  mergePick: "Check two styles or more to merge them",
  pick: "Check to merge",
});

export const GRAPHIC_STYLES_PANEL_ID = "media.paged.draw.panel.graphicStyles";

/** What the panel is for, in one sentence (shown at the top). */
export const GRAPHIC_STYLES_SUMMARY = M.summary;

/** The "About" text. Exported so the conformance spec pins the wording. */
export const GRAPHIC_STYLES_NOTE = M.note;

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
const tagStyle: React.CSSProperties = {
  font: `10px ${font.sans}`,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  border: `1px solid ${color.border}`,
  borderRadius: 2,
  padding: "0 3px",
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

/** A paint's name as a row shows it: a swatch's name without its
 *  `Color/` prefix. */
function paintName(paint: string | null, none: string): string {
  if (!paint) return none;
  const at = paint.lastIndexOf("/");
  return tokenLabel(at >= 0 ? paint.slice(at + 1) : paint);
}

/** The one-line summary a style row shows: how many paints the style
 *  carries and how many objects follow it. Pure — exported so the
 *  conformance spec pins the wording without a DOM. */
export function graphicStyleRowLabel(
  style: GraphicStyle,
  linked: number,
): string {
  const fills = style.appearance.stack.fills.length;
  const strokes = style.appearance.stack.strokes.length;
  const paints =
    fills + strokes === 0 ? t(M.baseOnly) : t(M.paints, { fills, strokes });
  return t(M.rowLinked, { paints, count: linked });
}

/** What the panel knows about the current selection's link. */
interface SelectionLink {
  target: ElementId | null;
  ref: GraphicStyleRef | null;
  overridden: boolean;
  baked: boolean;
  /** The selection's base paint, for the Selected appearance lines. */
  base: GraphicStyleBase | null;
}

const NO_LINK: SelectionLink = {
  target: null,
  ref: null,
  overridden: false,
  baked: false,
  base: null,
};

/** The style link of the selected object. A baked stack can be selected as
 *  its group or as one of its derived layers — both resolve to the carrier
 *  that owns the appearance (and therefore the style link). Outside the
 *  panel: the React Compiler does not compile a conditional inside a `try`
 *  (editor ADR 229). */
async function selectionLinkOf(
  host: BundleHost,
  first: NonNullable<Parameters<typeof resolveAppearanceCarrier>[1]>,
): Promise<SelectionLink> {
  try {
    const target = await resolveAppearanceCarrier(host, first);
    const read = await graphicAppearanceOf(host, target);
    const ref = graphicStyleRefOf(read.envelope);
    return {
      target,
      ref,
      overridden: ref ? graphicStyleOverridden(ref, read.appearance) : false,
      baked: graphicStyleRefusalOf(read.envelope) === "baked",
      base: read.appearance.base,
    };
  } catch {
    return { ...NO_LINK, target: first };
  }
}
export function makeGraphicStylesPanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    const [styles, setStyles] = React.useState<GraphicStyle[]>([]);
    const [counts, setCounts] = React.useState<Record<string, number>>({});
    const [link, setLink] = React.useState<SelectionLink>(NO_LINK);
    // The rows checked for a merge (draw ADR 367), in the order checked.
    const [picked, setPicked] = React.useState<string[]>([]);
    const [query, setQuery] = React.useState("");
    /** Bumped by every reload: the miniature's stamp. */
    const [revision, setRevision] = React.useState(0);
    /** Local overrides per style, once a review or a Redefine read them. */
    const [overrides, setOverrides] = React.useState<Record<string, number>>(
      {},
    );
    /** An open review: the style, its overridden objects, where we are,
     *  and where it started. */
    const [review, setReview] = React.useState<{
      styleId: string;
      ids: ElementId[];
      at: number;
      origin: ReviewOrigin;
    } | null>(null);
    /** Save as new…: the name being typed, or null when closed. */
    const [newName, setNewName] = React.useState<string | null>(null);
    const confirm = useConfirm({ target: link.target?.id as string });

    // WHAT A RELOAD COSTS (`test/panels/graphic-styles-panel.dom.test.tsx`,
    // and it may only go down): the library part once, and — once per
    // document REVISION — the links (out of the walk every panel shares)
    // and ONE property read, of the selected element, for its
    // "overridden" line. It used to read every leaf's metadata AND
    // properties on every event, and the selected leaf three times.
    const reload = usePanelReload(
      host,
      "graphic-styles",
      async ({ live, selection }) => {
        const library = await readGraphicStyleLibrary(host);
        if (!live()) return;
        const tally = await graphicStyleLinkCounts(host);
        if (!live()) return;

        const first = selection[0] ?? null;
        let next: SelectionLink = NO_LINK;
        if (first) {
          next = await selectionLinkOf(host, first);
          if (!live()) return;
        }
        setStyles(library.styles);
        setCounts(tally);
        setLink(next);
        setRevision((r) => r + 1);
      },
    );

    const { refusal, run } = useActionFeedback(host, reload, "draw panel");

    const linkedName =
      link.ref === null
        ? null
        : (styles.find((s) => s.id === link.ref!.id)?.name ??
          s.t(M.deletedStyle));

    const needle = query.trim().toLowerCase();
    const shownStyles = needle
      ? styles.filter((st) => st.name.toLowerCase().includes(needle))
      : styles;

    /** Read a style's overrides (a property read per linked object). */
    const readOverrides = async (styleId: string) => {
      const found = await graphicStyleOverrides(host, styleId);
      setOverrides((o) => ({ ...o, [styleId]: found.overridden.length }));
      return found.overridden;
    };

    const startReview = async (styleId: string) => {
      const here = hostHere(host);
      const origin: ReviewOrigin = {
        page: host.viewport.activePage(),
        selection: host.selection.get(),
      };
      const ids = await readOverrides(styleId);
      setReview({ styleId, ids, at: 0, origin });
      if (ids.length > 0) await revealElement(here, ids[0]!);
    };
    const stepReview = async (by: number) => {
      if (!review || review.ids.length === 0) return;
      const at = (review.at + by + review.ids.length) % review.ids.length;
      setReview({ ...review, at });
      await revealElement(host, review.ids[at]!);
    };
    const endReview = async () => {
      if (!review) return;
      const origin = review.origin;
      setReview(null);
      await returnTo(host, origin);
    };

    const askRedefine = async (style: GraphicStyle, from: HTMLElement) => {
      const linked = counts[style.id] ?? 0;
      const changed = (await readOverrides(style.id)).length;
      confirm.confirm(
        `redefine:${style.id}`,
        () => void run(() => applyRedefineGraphicStyle(host, style.id)),
        {
          question: s.t(M.redefineQuestion, { name: style.name }),
          details: s.t(M.redefineDetails, {
            name: style.name,
            count: linked,
            overrides: changed,
          }),
          action: s.t(M.redefineAction),
        },
        from,
      );
    };

    const reviewName = review
      ? (styles.find((st) => st.id === review.styleId)?.name ?? "")
      : "";
    const base = link.base;

    return (
      <div
        style={{ padding: 12 }}
        data-draw-graphic-styles-panel={styles.length}
        data-draw-graphic-style-linked={link.ref?.id ?? ""}
        data-draw-graphic-style-overridden={link.overridden ? "true" : "false"}
      >
        <PanelIntro
          summary={s.t(GRAPHIC_STYLES_SUMMARY)}
          attr="data-draw-graphic-styles-intro"
        />
        <div style={{ ...rowStyle, justifyContent: "space-between" }}>
          <span style={{ ...sectionStyle, paddingTop: 0 }}>
            {s.t(M.heading)} ({styles.length})
          </span>
          <span style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              style={iconBtn}
              title={
                !link.target
                  ? s.t(M.selectFirst)
                  : link.baked
                    ? s.t(M.releaseFirst)
                    : s.t(M.saveHint)
              }
              data-draw-graphic-style-save
              disabled={!link.target || link.baked}
              onClick={() => void run(() => applySaveGraphicStyle(host))}
            >
              {s.t(M.fromSelection)}
            </button>
            <button
              type="button"
              style={iconBtn}
              title={link.ref ? s.t(M.breakHint) : s.t(M.notLinked)}
              data-draw-graphic-style-break
              disabled={!link.ref}
              onClick={() => void run(() => applyBreakGraphicStyleLink(host))}
            >
              {s.t(M.breakLink)}
            </button>
          </span>
        </div>
        <div style={{ ...rowStyle, gap: 4 }}>
          <button
            type="button"
            style={iconBtn}
            title={s.t(M.importHint)}
            data-draw-graphic-styles-import
            onClick={() => void run(() => importGraphicStyles(host))}
          >
            {s.t(M.importLibrary)}
          </button>
          <button
            type="button"
            style={iconBtn}
            title={s.t(M.exportHint)}
            data-draw-graphic-styles-export
            disabled={styles.length === 0}
            onClick={() => void run(() => exportGraphicStyles(host))}
          >
            {s.t(M.exportLibrary)}
          </button>
          <button
            type="button"
            style={iconBtn}
            title={picked.length >= 2 ? s.t(M.mergeHint) : s.t(M.mergePick)}
            data-draw-graphic-styles-merge={picked.length}
            disabled={picked.length < 2}
            onClick={() =>
              void run(async () => {
                await mergeGraphicStylesIn(host, picked);
                setPicked([]);
              })
            }
          >
            {s.t(M.merge)}
          </button>
        </div>

        <Refusal text={refusal} />

        {link.baked && <div style={mutedStyle}>{s.t(M.bakedNote)}</div>}

        {!link.target && <div style={mutedStyle}>{s.t(M.selectToLink)}</div>}

        {link.ref && (
          <div style={rowStyle} data-draw-graphic-style-selection>
            <span style={{ flex: 1, minWidth: 0 }}>
              {s.t(M.follows)} <strong>{linkedName}</strong>
            </span>
            {link.overridden && (
              <span style={tagStyle} title={s.t(M.overriddenHint)}>
                {s.t(M.overridden)}
              </span>
            )}
          </div>
        )}

        {link.target && (
          <div data-draw-graphic-style-appearance>
            <div style={sectionStyle}>{s.t(M.selectedAppearance)}</div>
            <div style={{ ...rowStyle, alignItems: "flex-start" }}>
              <ElementThumb
                host={host}
                kind={link.target.kind}
                id={link.target.id as string}
                stamp={revision}
                size={40}
                label={s.t(M.appearanceOf)}
                fallback={s.t(M.noMiniature)}
                attr={["data-draw-graphic-style-miniature", ""]}
              />
              <div style={{ flex: 1 }}>
                <div data-draw-graphic-style-fill>
                  {s.t(M.fillLine, {
                    paint: paintName(base?.fill ?? null, s.t(M.none)),
                  })}
                </div>
                <div data-draw-graphic-style-stroke>
                  {base?.stroke || base?.strokeWeight
                    ? s.t(M.strokeLine, {
                        weight: base.strokeWeight ?? 1,
                        paint: paintName(base.stroke, s.t(M.none)),
                      })
                    : s.t(M.strokeNone)}
                </div>
              </div>
            </div>
            {newName === null ? (
              <button
                type="button"
                style={iconBtn}
                title={link.baked ? s.t(M.releaseFirst) : s.t(M.saveNewHint)}
                disabled={link.baked}
                data-draw-graphic-style-save-new
                onClick={() =>
                  setNewName(
                    `${linkedName ?? s.t(M.heading)} ${styles.length + 1}`,
                  )
                }
              >
                {s.t(M.saveNew)}
              </button>
            ) : (
              <div style={rowStyle}>
                <FieldInput
                  type="text"
                  aria-label={s.t(M.newName)}
                  value={newName}
                  data-draw-graphic-style-new-name
                  onChange={(e) => setNewName(e.target.value)}
                  style={{ flex: 1, font: `12px ${font.sans}` }}
                />
                <button
                  type="button"
                  style={{ ...iconBtn, fontWeight: 600 }}
                  disabled={newName.trim().length === 0}
                  data-draw-graphic-style-save-new-confirm
                  onClick={() => {
                    const name = newName;
                    setNewName(null);
                    void run(() =>
                      applySaveGraphicStyle(host, { name, link: false }),
                    );
                  }}
                >
                  {s.t(M.save)}
                </button>
                <button
                  type="button"
                  style={iconBtn}
                  data-draw-graphic-style-save-new-cancel
                  onClick={() => setNewName(null)}
                >
                  {s.t(M.cancel)}
                </button>
              </div>
            )}
          </div>
        )}

        {review && (
          <div
            style={{ ...rowStyle, flexWrap: "wrap" }}
            data-draw-graphic-style-review-bar={review.styleId}
          >
            <span style={{ flex: 1 }} data-draw-graphic-style-review-status>
              {review.ids.length === 0
                ? s.t(M.noOverrides, { name: reviewName })
                : s.t(M.reviewing, {
                    name: reviewName,
                    at: review.at + 1,
                    count: review.ids.length,
                  })}
            </span>
            {review.ids.length > 1 && (
              <>
                <button
                  type="button"
                  style={iconBtn}
                  data-draw-graphic-style-review-previous
                  onClick={() => void stepReview(-1)}
                >
                  {s.t(M.previous)}
                </button>
                <button
                  type="button"
                  style={iconBtn}
                  data-draw-graphic-style-review-next
                  onClick={() => void stepReview(1)}
                >
                  {s.t(M.next)}
                </button>
              </>
            )}
            <button
              type="button"
              style={iconBtn}
              title={s.t(M.backHint)}
              data-draw-graphic-style-review-back
              onClick={() => void endReview()}
            >
              {s.t(M.back)}
            </button>
          </div>
        )}

        <div style={sectionStyle}>{s.t(M.library)}</div>
        <div style={rowStyle}>
          <FieldInput
            type="search"
            aria-label={s.t(M.find)}
            placeholder={s.t(M.find)}
            value={query}
            data-draw-graphic-style-find
            onChange={(e) => setQuery(e.target.value)}
            style={{ flex: 1, font: `12px ${font.sans}` }}
          />
        </div>
        {shownStyles.length === 0 && styles.length > 0 && (
          <div style={mutedStyle}>
            {s.t(M.noMatch, { query: query.trim() })}
          </div>
        )}
        {styles.length === 0 ? (
          <div style={mutedStyle}>{s.t(M.empty)}</div>
        ) : (
          shownStyles.map((style) => {
            const linked = counts[style.id] ?? 0;
            const isLinked = link.ref?.id === style.id;
            return (
              <div
                key={style.id}
                style={rowStyle}
                data-draw-graphic-style-row={style.id}
                data-draw-graphic-style-linked-count={linked}
              >
                <Checkbox
                  label={null}
                  checked={picked.includes(style.id)}
                  onChange={(on) =>
                    setPicked(
                      on
                        ? [...picked, style.id]
                        : picked.filter((x) => x !== style.id),
                    )
                  }
                  inputProps={{
                    title: s.t(M.pick),
                    "aria-label": s.t(M.pick),
                    "data-draw-graphic-style-pick": style.id,
                  }}
                />
                <span
                  style={nameStyle}
                  title={graphicStyleRowLabel(style, linked)}
                >
                  {style.name}
                  <span
                    style={{ ...mutedStyle, display: "block" }}
                    data-draw-graphic-style-usage={style.id}
                  >
                    {s.t(M.links, { count: linked })}
                    {overrides[style.id] !== undefined
                      ? ` · ${s.t(M.localOverrides, { count: overrides[style.id] })}`
                      : ""}
                  </span>
                </span>
                {isLinked && <span style={tagStyle}>{s.t(M.linked)}</span>}
                <button
                  type="button"
                  style={iconBtn}
                  title={
                    !link.target
                      ? s.t(M.selectFirst)
                      : link.baked
                        ? s.t(M.releaseFirst)
                        : s.t(M.applyHint)
                  }
                  data-draw-graphic-style-apply
                  disabled={!link.target || link.baked}
                  onClick={() =>
                    void run(() => applyGraphicStyleToSelection(host, style.id))
                  }
                >
                  {s.t(M.apply)}
                </button>
                {linked > 0 && (
                  <button
                    type="button"
                    style={iconBtn}
                    title={s.t(M.reviewHint)}
                    data-draw-graphic-style-review={style.id}
                    onClick={() => void startReview(style.id)}
                  >
                    {s.t(M.review)}
                  </button>
                )}
                <button
                  type="button"
                  style={iconBtn}
                  title={
                    !link.target
                      ? s.t(M.selectFirst)
                      : link.baked
                        ? s.t(M.releaseFirst)
                        : s.t(M.redefineHint, { count: linked })
                  }
                  data-draw-graphic-style-redefine
                  aria-expanded={confirm.armed === `redefine:${style.id}`}
                  disabled={!link.target || link.baked}
                  onClick={(e) => void askRedefine(style, e.currentTarget)}
                >
                  {s.t(M.redefine)}
                </button>
                {confirm.dialogFor(`redefine:${style.id}`)}
                <ConfirmButton
                  style={iconBtn}
                  label={s.t(M.delete)}
                  title={s.t(M.deleteHint)}
                  question={style.name}
                  details={s.t(M.deleteHint)}
                  confirmLabel={s.t(M.delete)}
                  target={style.id}
                  data-draw-graphic-style-delete
                  onConfirm={() =>
                    void run(() => applyDeleteGraphicStyle(host, style.id))
                  }
                />
              </div>
            );
          })
        )}

        <About attr="data-draw-graphic-styles-note">
          {s.t(GRAPHIC_STYLES_NOTE)}
        </About>
      </div>
    );
  };
  return {
    title: t(M.title),
    component: Component,
    defaultDock: "right",
  };
}
