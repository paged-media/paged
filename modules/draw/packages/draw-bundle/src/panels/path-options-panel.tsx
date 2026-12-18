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

// The PATH OPTIONS panel — the dialog the menu's "…" promised.
//
// One section per operation that takes parameters: Offset path,
// Simplify, Outline stroke, Stroke dashes (the one section that edits a
// PROPERTY the selection already has, so its values follow the
// selection — `commands/path-options.ts` says why it lives here), the
// four Insert shapes, and Select same stroke weight (its tolerance — a
// selection verb, but "…" means a question whatever the verb, and this
// is where questions live). Each is a form
// over its command's real payload and an Apply button that runs the
// EXISTING command with what was typed (`commands/path-options.ts` owns
// the values, their defaults and where "last used" is kept; this file
// is the form).
//
// A panel, not a dialog, because the contract has no prompt and no
// dialog door — and that has a consequence a modal would not: the panel
// STAYS, so it is also where an operation is repeated with different
// numbers without going back to the menu.
//
// ONE SECTION IS OPEN AT A TIME. A "…" menu row opens ITS section (it
// says which through `BIND_PATH_OPTIONS_FOCUS`); the headers switch
// between them. A closed section keeps what was typed into it.
//
// FOUR TASKS (Direct Layout 24.09). The eleven operations are grouped by
// what they do to the artwork — Modify (offset, simplify, outline stroke,
// width profile), Create (arc, spiral, the two grids, flare), Select
// (same stroke weight) and Convert (rasterize) — and a tab row shows one
// group. The group follows the open section, so a menu row still opens
// its operation directly. Cancel puts the open section back to its last
// used values and takes its preview away; nothing was written, so it
// leaves no undo step. Rasterize says that it ends the paths'
// editability and can keep the original beside the image.
//
// WHAT SURVIVES WHAT. The typed values are a draft:
//   · a RELOAD (every selection and document change) never overwrites
//     it — `useFollowedDraft` loads the stored last-used values only
//     when the STORED record changes, not on every reload;
//   · an UNMOUNT (the dock tab hidden or closed) does not lose it
//     either: the draft, the open section and what was last followed
//     live in the factory's closure, which outlives the component.
// Only an Apply turns a draft into "last used".

import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import * as React from "react";

import { INSERT_SHAPE_LIMITS } from "../commands/insert-shapes";
import { FLARE_MAX_RAYS, FLARE_MAX_RINGS } from "@paged-media/vector-geometry";
import { supportsDuplicate } from "../commands/join-average";
import { MAX_STROKE_WEIGHT_TOLERANCE } from "../commands/select-same";
import { MAX_RASTERIZE_PPI, MIN_RASTERIZE_PPI } from "../commands/rasterize";
import {
  outlineParamsFrom,
  supportsPathOps,
  type OutlineStrokeParams,
} from "../commands/path-ops";
import {
  applyPathOptions,
  lastUsedPathOptions,
  pathOptionsFocusOf,
  BIND_PATH_OPTIONS_FOCUS,
  FROM_ELEMENT,
  OFFSET_JOIN_NOTE,
  PATH_OPTION_SECTIONS,
  PATH_OPTION_SECTION_TITLES,
  PATH_OPTIONS_PANEL_ID,
  SELECTION_SECTIONS,
  STROKE_CAPS,
  STROKE_JOINS,
  type PathOptionSection,
  type PathOptions,
} from "../commands/path-options";
import {
  clearSimplifyPreview,
  showSimplifyPreview,
  simplifyPreviewOf,
} from "../commands/simplify-preview";
import { useFollowedDraft, usePanelReload } from "./use-panel-reload";
import {
  Checkbox,
  FieldSelect,
  About,
  color,
  font,
  Refusal,
  Tab,
  TabList,
  useActionFeedback,
} from "@paged-media/panel-kit";
import { NumberRow, PanelIntro, tokenLabel } from "./panel-parts";
import { defineMessages, t, useStrings } from "@paged-media/strings";

const M = defineMessages("draw.pathOptionsPanel", {
  summary:
    "Set the values for the path commands in the Draw menu, then apply them to the selected paths or insert a new shape.",
  note: "Apply runs the operation with these values and remembers them: the same command run from the menu or the command palette repeats the values last applied here, except Outline stroke, which then uses each path's own stroke. Offset, Simplify and Outline stroke are one undo step per selected path; each Insert is one undo step; Select same only changes the selection. Image Trace has no options here yet.",
  selectSameNote:
    "Matches every object whose stroke weight is within this many points of the first selected object's, the reference included; 0 is an exact match. Colors take no tolerance: an object's fill and stroke are read as swatch references, and this plugin cannot read a swatch's color values to compare them yet.",
  widthProfileNote:
    "Replaces each selected open path with its outline, its width running from the start through the middle to the end. The outline is a filled shape and cannot be edited as a stroke again; closed and compound paths are left as they are.",
  ownStroke: "{width} pt · {cap} cap · {join} join · miter limit {miterLimit}",
  fromPath: "From the path",
  offsetDelta: "Offset (pt, negative shrinks)",
  joins: "Joins",
  miterLimit: "Miter limit",
  tolerance: "Tolerance (pt)",
  cornerAngle: "Corner angle (°, 0 = none)",
  simplifyPreview: "Preview: {before} → {after} anchors",
  stillClosed: "The path remains closed.",
  nowOpen: "The path remains open.",
  previewResult: "Preview result",
  cancel: "Cancel",
  cancelHint:
    "Put these values back to the last ones applied and take the preview away; nothing is written",
  groups: "Path operations",
  groupModify: "Modify",
  groupCreate: "Create",
  groupSelect: "Select",
  groupConvert: "Convert",
  otherOperations:
    "{count, plural, one {# operation} other {# operations}} in {group}",
  keepOriginal: "Keep original",
  rasterizeLoss:
    "Rasterizing ends editing: the paths, text and effects become pixels. Keep original leaves the editable artwork under the image.",
  simplifyEngineNote:
    "The dashed outline previews the result, and Apply writes exactly what is previewed. With a corner angle, anchors at least that sharp stay corners.",
  overrideWidth: "Override the width",
  width: "Width (pt)",
  caps: "Caps",
  overrideMiterLimit: "Override the miter limit",
  centreX: "Centre X (pt)",
  centreY: "Centre Y (pt)",
  radiusX: "Radius X (pt)",
  radiusY: "Radius Y (pt)",
  startAngle: "Start angle (°)",
  sweep: "Sweep (°, negative reverses)",
  closeChord: "Close with the chord",
  startRadius: "Start radius (pt)",
  decay: "Radius per turn (×)",
  turns: "Turns",
  segmentsPerTurn: "Segments per turn",
  left: "Left (pt)",
  top: "Top (pt)",
  height: "Height (pt)",
  rows: "Rows",
  columns: "Columns",
  radius: "Radius (pt)",
  rings: "Rings",
  spokes: "Spokes",
  centreRadius: "Centre radius (pt)",
  haloScale: "Halo (× the centre)",
  rays: "Rays",
  rayLength: "Longest ray (pt)",
  ringRadius: "Largest ring (pt)",
  endX: "Rings end X (pt)",
  endY: "Rings end Y (pt)",
  ownStrokeIs: "The path's own stroke: {stroke}.",
  ownStrokeEach: "Each path is outlined at its own stroke unless overridden.",
  needReference: "Select the reference object first.",
  needSomething: "Select something first.",
  needPath: "Select a path first.",
  selectMatching: "Select matching",
  applyToN: "{count, plural, one {Apply to # path} other {Apply to # paths}}",
  insert: "Insert",
  profileStart: "Width at the start (pt)",
  profileMiddle: "Width in the middle (pt)",
  profileEnd: "Width at the end (pt)",
  ppi: "Resolution (ppi)",
  background: "Background",
  transparent: "Transparent",
  white: "White",
  rasterizeNote:
    "Replaces the selection with one image of it at this resolution, effects and text included, cropped to what it draws. The image goes to the front of its layer. One undo step.",
  rasterizeN:
    "{count, plural, one {Rasterize # object} other {Rasterize # objects}}",
  title: "Path options",
});

export { PATH_OPTIONS_PANEL_ID };

/** What the panel is for, in one sentence (shown at the top). */
export const PATH_OPTIONS_SUMMARY = M.summary;

/** The "About" text. Pinned by a test. */
export const PATH_OPTIONS_PANEL_NOTE = M.note;

/** What the Simplify section says about its preview, verbatim (pinned by
 *  a test). */
export const SIMPLIFY_PREVIEW_ENGINE_NOTE = M.simplifyEngineNote;

/** What the Select same stroke weight section says, verbatim (pinned by
 *  a test) — the colour half of the request, and why it is not here. */
export const SELECT_SAME_TOLERANCE_NOTE = M.selectSameNote;

/** What the Width profile section says, verbatim (pinned by a test). */
export const WIDTH_PROFILE_SECTION_NOTE = M.widthProfileNote;

/** What the Rasterize section says, verbatim (pinned by a test). */
export const RASTERIZE_SECTION_NOTE = M.rasterizeNote;

/** The four tasks the operations are grouped by (Direct Layout 24.09). */
export type PathOptionGroup = "modify" | "create" | "select" | "convert";

/** Each group's operations, in the order they are listed. */
export const PATH_OPTION_GROUPS: Record<
  PathOptionGroup,
  readonly PathOptionSection[]
> = {
  modify: ["offset", "simplify", "outlineStroke", "widthProfile"],
  create: ["arc", "spiral", "rectGrid", "polarGrid", "flare"],
  select: ["selectSameWeight"],
  convert: ["rasterize"],
};

const GROUP_ORDER: readonly PathOptionGroup[] = [
  "modify",
  "create",
  "select",
  "convert",
];

const GROUP_TITLES: Record<PathOptionGroup, string> = {
  modify: M.groupModify,
  create: M.groupCreate,
  select: M.groupSelect,
  convert: M.groupConvert,
};

/** The group a section belongs to. */
export function pathOptionGroupOf(section: PathOptionSection): PathOptionGroup {
  return (
    GROUP_ORDER.find((g) => PATH_OPTION_GROUPS[g].includes(section)) ?? "modify"
  );
}

const rowStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "3px 0",
  font: `12px ${font.sans}`,
};
const headerStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  width: "100%",
  gap: 6,
  border: "none",
  borderTop: `1px solid ${color.border}`,
  background: "none",
  cursor: "pointer",
  padding: "6px 0",
  textAlign: "left",
  font: `11px ${font.sans}`,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: color.fg,
};
const applyStyle: React.CSSProperties = {
  marginTop: 4,
  cursor: "pointer",
  font: `12px ${font.sans}`,
};
const mutedStyle: React.CSSProperties = {
  opacity: 0.6,
  font: `12px ${font.sans}`,
};
const selectStyle: React.CSSProperties = {
  font: `12px ${font.sans}`,
};

/** "2 pt · butt · miter · limit 4" — what the selected element's own
 *  stroke says, i.e. what an untouched Outline stroke section applies.
 *  Pure; exported so the spec pins the wording without a DOM. */
export function ownStrokeLabel(own: OutlineStrokeParams): string {
  return t(M.ownStroke, {
    width: own.width,
    cap: own.cap,
    join: own.join,
    miterLimit: own.miterLimit,
  });
}

export function makePathOptionsPanel(host: BundleHost): {
  title: string;
  component: React.ComponentType<PanelProps>;
  defaultDock: "right";
} {
  // What outlives the component (see "WHAT SURVIVES WHAT" above). Filled
  // on the first mount, not at activate: `host.storage` is read when the
  // panel is first shown, not when the bundle loads.
  const session: {
    draft: PathOptions | null;
    /** Per section: the stored values the draft last took, serialised. */
    followed: Partial<Record<PathOptionSection, string>>;
    open: PathOptionSection;
    /** The newest focus request already honoured. */
    focusSeq: number;
  } = {
    draft: null,
    followed: {},
    open: "offset",
    focusSeq: 0,
  };

  /** Take into the draft every section whose STORED values changed since
   *  the draft last took them; null when none did. Per SECTION, because
   *  applying one must not reset what is typed, unapplied, in another. */
  const followStored = (): PathOptions | null => {
    const stored = lastUsedPathOptions(host);
    let next: PathOptions | null = null;
    for (const section of PATH_OPTION_SECTIONS) {
      const key = JSON.stringify(stored[section]);
      if (session.followed[section] === key) continue;
      session.followed[section] = key;
      next = {
        ...(next ?? session.draft ?? stored),
        [section]: stored[section],
      };
    }
    if (next) session.draft = next;
    return next;
  };

  // The session's writes, outside the component: the component calls them
  // from its handlers and effects, never while it renders.
  const keepDraft = (next: PathOptions) => {
    session.draft = next;
  };
  const keepOpen = (section: PathOptionSection) => {
    session.open = section;
  };
  /** The section a newer focus request names, taken (null: none new). */
  const takeFocusRequest = (): PathOptionSection | null => {
    const focus = pathOptionsFocusOf(host);
    if (!focus || focus.seq <= session.focusSeq) return null;
    session.focusSeq = focus.seq;
    return focus.section;
  };

  const Component: React.FC<PanelProps> = () => {
    const s = useStrings();
    // The first mount starts from the stored values; a later one from
    // the draft the last one left.
    if (session.draft === null) followStored();
    const [draft, setDraftState, followDraft] = useFollowedDraft<PathOptions>(
      session.draft as PathOptions,
    );
    const [open, setOpenState] = React.useState<PathOptionSection>(
      session.open,
    );
    const [targets, setTargets] = React.useState(0);
    /** Everything selected, path or not — Select same's reference may be
     *  any kind that carries a stroke weight. */
    const [selected, setSelected] = React.useState(0);
    const [own, setOwn] = React.useState<OutlineStrokeParams | null>(null);
    /** Can this engine COPY (`duplicateElements`)? Probed when the
     *  Offset section is first opened — never on a reload — and cached
     *  per host by the probe itself. Null until known. */
    const [copyAvailable, setCopyAvailable] = React.useState<boolean | null>(
      null,
    );
    /** Simplify's preview counts, while its section is open. */
    const [simplifyCounts, setSimplifyCounts] = React.useState<{
      before: number;
      after: number;
    } | null>(null);
    /** Whether the Simplify preview is drawn and whether every previewed
     *  path stays closed. */
    const [previewOn, setPreviewOn] = React.useState(true);
    const [previewClosed, setPreviewClosed] = React.useState<boolean | null>(
      null,
    );
    /** Bumped by every reload, so the Simplify preview follows the
     *  selection and the document. */
    const [reloads, setReloads] = React.useState(0);

    const setOpen = (section: PathOptionSection) => {
      keepOpen(section);
      setOpenState(section);
    };

    /** Replace one section of the draft. */
    const edit = <S extends PathOptionSection>(
      section: S,
      patch: Partial<PathOptions[S]>,
    ) => {
      const next: PathOptions = {
        ...draft,
        [section]: { ...draft[section], ...patch },
      };
      keepDraft(next);
      setDraftState(next);
      if (section === "simplify") setPreviewOn(true);
    };

    /** Cancel: the open section back to its last used values, its preview
     *  taken away. Nothing was written, so there is nothing to undo. */
    const cancel = (section: PathOptionSection) => {
      const stored = lastUsedPathOptions(host);
      const next: PathOptions = { ...draft, [section]: stored[section] };
      keepDraft(next);
      setDraftState(next);
      if (section === "simplify") setPreviewOn(false);
    };

    // A "…" command names its section through a binding: honour the
    // request that is already there when the panel mounts (the command
    // raised a panel that was not open yet) and every later one.
    React.useEffect(() => {
      const honour = () => {
        const section = takeFocusRequest();
        if (section === null) return;
        keepOpen(section);
        setOpenState(section);
      };
      honour();
      const sub = host.bindings.onDidChange((name) => {
        if (name === BIND_PATH_OPTIONS_FOCUS) honour();
      });
      return () => sub.dispose();
    }, []);

    // The engine-0.65 probe — once, when Offset is first shown: that
    // release made the offset honour its join (OFFSET_JOIN_NOTE is only for
    // an older engine); `duplicateElements` arrived in it.
    React.useEffect(() => {
      if (open !== "offset" || copyAvailable !== null) return;
      let live = true;
      void supportsDuplicate(host).then((ok) => {
        if (live) setCopyAvailable(ok);
      });
      return () => {
        live = false;
      };
    }, [open, copyAvailable]);

    // SIMPLIFY'S LIVE PREVIEW (`commands/simplify-preview.ts`): while the
    // section is open, every edit of its values — and every reload — draws
    // the simplified selection over the canvas; closing the section or
    // the panel clears it.
    React.useEffect(() => {
      if (open !== "simplify" || !previewOn) {
        clearSimplifyPreview(host);
        setSimplifyCounts(null);
        return;
      }
      let live = true;
      void simplifyPreviewOf(host, host.selection.get(), {
        tolerance: draft.simplify.tolerance,
        cornerAngle: draft.simplify.cornerAngle,
      })
        .then((preview) => {
          if (!live) return;
          showSimplifyPreview(host, preview.shapes);
          setSimplifyCounts(
            preview.shapes.length > 0
              ? { before: preview.before, after: preview.after }
              : null,
          );
          setPreviewClosed(
            preview.shapes.length > 0
              ? preview.shapes.every(
                  (shape) => "close" in shape && shape.close === true,
                )
              : null,
          );
        })
        .catch((err) =>
          host.log.debug(`simplify preview failed: ${String(err)}`),
        );
      return () => {
        live = false;
      };
    }, [
      open,
      previewOn,
      draft.simplify.tolerance,
      draft.simplify.cornerAngle,
      reloads,
    ]);
    React.useEffect(() => () => clearSimplifyPreview(host), []);

    // WHAT A RELOAD COSTS (`test/panels/path-options-panel.dom.test.tsx`):
    // nothing with no path selected, and ONE property read — the first
    // selected path's own stroke, which is what the Outline stroke
    // section shows it will use AND what the Stroke dashes section
    // loads — otherwise. No document walk: this panel keeps no records.
    const reload = usePanelReload(
      host,
      "path-options",
      async ({ live, selection }) => {
        const paths = selection.filter(supportsPathOps);
        const first = paths[0];
        const props = first
          ? await host.document.elementProperties(first).catch(() => null)
          : null;
        if (!live()) return;
        const entries = props?.entries ?? [];
        setTargets(paths.length);
        setSelected(selection.length);
        setReloads((n) => n + 1);
        setOwn(first ? outlineParamsFrom(entries) : null);
        // Follow the STORED last-used values — only the sections that
        // changed since this panel last took them, so neither a reload
        // nor a remount throws away what was typed.
        const next = followStored();
        if (next) {
          followDraft(JSON.stringify(session.followed), next);
        }
      },
    );

    const { refusal, run } = useActionFeedback(host, reload, "draw panel");

    const numberRow = <S extends PathOptionSection>(
      section: S,
      key: keyof PathOptions[S] & string,
      label: string,
      opts: {
        step?: number;
        min?: number;
        max?: number;
        disabled?: boolean;
      } = {},
    ) => (
      <NumberRow
        host={host}
        label={label}
        value={draft[section][key] as unknown as number}
        attr={["data-draw-pathopts-field", `${section}.${key}`]}
        step={opts.step}
        min={opts.min}
        max={opts.max}
        disabled={opts.disabled}
        onCommit={(n) =>
          edit(section, {
            [key]: n,
          } as unknown as Partial<PathOptions[S]>)
        }
      />
    );

    const selectRow = <S extends PathOptionSection>(
      section: S,
      key: keyof PathOptions[S] & string,
      label: string,
      options: readonly { value: string; label: string }[],
    ) => (
      <div style={rowStyle}>
        <span style={{ flex: 1 }}>{label}</span>
        <FieldSelect
          aria-label={label}
          style={selectStyle}
          data-draw-pathopts-select={`${section}.${key}`}
          value={draft[section][key] as unknown as string}
          onChange={(e) =>
            edit(section, {
              [key]: e.target.value,
            } as unknown as Partial<PathOptions[S]>)
          }
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </FieldSelect>
      </div>
    );

    const checkRow = <S extends PathOptionSection>(
      section: S,
      key: keyof PathOptions[S] & string,
      label: string,
      opts: { disabled?: boolean } = {},
    ) => (
      <div style={{ padding: "2px 0" }}>
        <Checkbox
          label={label}
          disabled={opts.disabled}
          checked={draft[section][key] as unknown as boolean}
          onChange={(checked) =>
            edit(section, {
              [key]: checked,
            } as unknown as Partial<PathOptions[S]>)
          }
          inputProps={
            { "data-draw-pathopts-toggle": `${section}.${key}` } as object
          }
        />
      </div>
    );

    const tokens = (list: readonly string[]) =>
      list.map((value) => ({ value, label: tokenLabel(value) }));
    const withElement = (list: readonly string[]) => [
      { value: FROM_ELEMENT, label: s.t(M.fromPath) },
      ...tokens(list),
    ];

    const fields = (section: PathOptionSection): React.ReactNode => {
      switch (section) {
        case "offset":
          return (
            <>
              {numberRow("offset", "delta", s.t(M.offsetDelta), {
                step: 0.5,
              })}
              {selectRow("offset", "join", s.t(M.joins), tokens(STROKE_JOINS))}
              {numberRow("offset", "miterLimit", s.t(M.miterLimit), {
                step: 0.5,
                min: 1,
                disabled: draft.offset.join !== "miter",
              })}
              {copyAvailable === false && (
                <div style={mutedStyle} data-draw-pathopts-offset-join-note>
                  {s.t(OFFSET_JOIN_NOTE)}
                </div>
              )}
            </>
          );
        case "simplify":
          return (
            <>
              {numberRow("simplify", "tolerance", s.t(M.tolerance), {
                step: 0.25,
                min: 0,
              })}
              {numberRow("simplify", "cornerAngle", s.t(M.cornerAngle), {
                step: 5,
                min: 0,
                max: 180,
              })}
              <div style={{ padding: "2px 0" }}>
                <Checkbox
                  label={s.t(M.previewResult)}
                  checked={previewOn}
                  onChange={setPreviewOn}
                  inputProps={{ "data-draw-pathopts-preview-on": "" } as object}
                />
              </div>
              {open === "simplify" && simplifyCounts && (
                <div style={mutedStyle} data-draw-pathopts-simplify-preview>
                  {s.t(M.simplifyPreview, simplifyCounts)}
                  {previewClosed === null
                    ? ""
                    : ` ${s.t(previewClosed ? M.stillClosed : M.nowOpen)}`}
                </div>
              )}
              <div style={mutedStyle} data-draw-pathopts-simplify-note>
                {s.t(SIMPLIFY_PREVIEW_ENGINE_NOTE)}
              </div>
            </>
          );
        case "outlineStroke":
          return (
            <>
              <div style={mutedStyle} data-draw-pathopts-own>
                {own
                  ? s.t(M.ownStrokeIs, { stroke: ownStrokeLabel(own) })
                  : s.t(M.ownStrokeEach)}
              </div>
              {checkRow("outlineStroke", "overrideWidth", s.t(M.overrideWidth))}
              {numberRow("outlineStroke", "width", s.t(M.width), {
                step: 0.25,
                min: 0,
                disabled: !draft.outlineStroke.overrideWidth,
              })}
              {selectRow(
                "outlineStroke",
                "cap",
                s.t(M.caps),
                withElement(STROKE_CAPS),
              )}
              {selectRow(
                "outlineStroke",
                "join",
                s.t(M.joins),
                withElement(STROKE_JOINS),
              )}
              {checkRow(
                "outlineStroke",
                "overrideMiterLimit",
                s.t(M.overrideMiterLimit),
              )}
              {numberRow("outlineStroke", "miterLimit", s.t(M.miterLimit), {
                step: 0.5,
                min: 1,
                disabled: !draft.outlineStroke.overrideMiterLimit,
              })}
            </>
          );
        case "arc":
          return (
            <>
              {numberRow("arc", "cx", s.t(M.centreX))}
              {numberRow("arc", "cy", s.t(M.centreY))}
              {numberRow("arc", "rx", s.t(M.radiusX), { min: 0 })}
              {numberRow("arc", "ry", s.t(M.radiusY), { min: 0 })}
              {numberRow("arc", "startAngleDeg", s.t(M.startAngle))}
              {numberRow("arc", "sweepDeg", s.t(M.sweep), {
                min: -360,
                max: 360,
              })}
              {checkRow("arc", "closed", s.t(M.closeChord))}
            </>
          );
        case "spiral":
          return (
            <>
              {numberRow("spiral", "cx", s.t(M.centreX))}
              {numberRow("spiral", "cy", s.t(M.centreY))}
              {numberRow("spiral", "r0", s.t(M.startRadius), { min: 0 })}
              {numberRow("spiral", "decay", s.t(M.decay), {
                step: 0.05,
                min: 0,
              })}
              {numberRow("spiral", "turns", s.t(M.turns), {
                step: 0.25,
                min: 0,
                max: INSERT_SHAPE_LIMITS.maxTurns,
              })}
              {numberRow("spiral", "segmentsPerTurn", s.t(M.segmentsPerTurn), {
                min: 2,
                max: INSERT_SHAPE_LIMITS.maxSegmentsPerTurn,
              })}
            </>
          );
        case "rectGrid":
          return (
            <>
              {numberRow("rectGrid", "x", s.t(M.left))}
              {numberRow("rectGrid", "y", s.t(M.top))}
              {numberRow("rectGrid", "width", s.t(M.width), { min: 0 })}
              {numberRow("rectGrid", "height", s.t(M.height), { min: 0 })}
              {numberRow("rectGrid", "rows", s.t(M.rows), {
                min: 1,
                max: INSERT_SHAPE_LIMITS.maxCount,
              })}
              {numberRow("rectGrid", "cols", s.t(M.columns), {
                min: 1,
                max: INSERT_SHAPE_LIMITS.maxCount,
              })}
            </>
          );
        case "polarGrid":
          return (
            <>
              {numberRow("polarGrid", "cx", s.t(M.centreX))}
              {numberRow("polarGrid", "cy", s.t(M.centreY))}
              {numberRow("polarGrid", "r", s.t(M.radius), { min: 0 })}
              {numberRow("polarGrid", "rings", s.t(M.rings), {
                min: 0,
                max: INSERT_SHAPE_LIMITS.maxCount,
              })}
              {numberRow("polarGrid", "radials", s.t(M.spokes), {
                min: 0,
                max: INSERT_SHAPE_LIMITS.maxCount,
              })}
            </>
          );
        case "flare":
          return (
            <>
              {numberRow("flare", "cx", s.t(M.centreX))}
              {numberRow("flare", "cy", s.t(M.centreY))}
              {numberRow("flare", "centreRadius", s.t(M.centreRadius), {
                min: 0.5,
              })}
              {numberRow("flare", "haloScale", s.t(M.haloScale), {
                step: 0.25,
                min: 1,
              })}
              {numberRow("flare", "rays", s.t(M.rays), {
                min: 0,
                max: FLARE_MAX_RAYS,
              })}
              {numberRow("flare", "rayLength", s.t(M.rayLength), { min: 0 })}
              {numberRow("flare", "rings", s.t(M.rings), {
                min: 0,
                max: FLARE_MAX_RINGS,
              })}
              {numberRow("flare", "ringRadius", s.t(M.ringRadius), { min: 0 })}
              {numberRow("flare", "endX", s.t(M.endX))}
              {numberRow("flare", "endY", s.t(M.endY))}
            </>
          );
        case "selectSameWeight":
          return (
            <>
              {numberRow("selectSameWeight", "tolerance", s.t(M.tolerance), {
                step: 0.25,
                min: 0,
                max: MAX_STROKE_WEIGHT_TOLERANCE,
              })}
              <div style={mutedStyle} data-draw-pathopts-select-note>
                {s.t(SELECT_SAME_TOLERANCE_NOTE)}
              </div>
            </>
          );
        case "widthProfile":
          return (
            <>
              {numberRow("widthProfile", "start", s.t(M.profileStart), {
                step: 0.5,
                min: 0,
              })}
              {numberRow("widthProfile", "middle", s.t(M.profileMiddle), {
                step: 0.5,
                min: 0,
              })}
              {numberRow("widthProfile", "end", s.t(M.profileEnd), {
                step: 0.5,
                min: 0,
              })}
              <div style={mutedStyle} data-draw-pathopts-width-note>
                {s.t(WIDTH_PROFILE_SECTION_NOTE)}
              </div>
            </>
          );
        case "rasterize":
          return (
            <>
              {numberRow("rasterize", "ppi", s.t(M.ppi), {
                step: 1,
                min: MIN_RASTERIZE_PPI,
                max: MAX_RASTERIZE_PPI,
              })}
              {selectRow("rasterize", "background", s.t(M.background), [
                { value: "transparent", label: s.t(M.transparent) },
                { value: "paper", label: s.t(M.white) },
              ])}
              {checkRow("rasterize", "keepOriginal", s.t(M.keepOriginal))}
              <div
                style={{ ...mutedStyle, color: color.fg, opacity: 0.85 }}
                data-draw-pathopts-rasterize-loss
              >
                {s.t(M.rasterizeLoss)}
              </div>
              <div style={mutedStyle} data-draw-pathopts-rasterize-note>
                {s.t(RASTERIZE_SECTION_NOTE)}
              </div>
            </>
          );
      }
    };

    const group = pathOptionGroupOf(open);

    return (
      <div
        style={{ padding: 12 }}
        data-draw-pathopts-panel={open}
        data-draw-pathopts-targets={targets}
      >
        <PanelIntro
          summary={s.t(PATH_OPTIONS_SUMMARY)}
          attr="data-draw-pathopts-intro"
        />
        <Refusal text={refusal} />
        <TabList
          label={s.t(M.groups)}
          style={{ ...rowStyle, paddingBottom: 6 }}
          data-draw-pathopts-groups={group}
        >
          {GROUP_ORDER.map((g) => (
            <Tab
              key={g}
              selected={g === group}
              style={{
                border: "none",
                background: "none",
                cursor: "pointer",
                padding: "0 4px",
                font: `12px ${font.sans}`,
                fontWeight: g === group ? 600 : 400,
                color: color.fg,
              }}
              data-draw-pathopts-group={g}
              onClick={() => {
                if (g !== group) setOpen(PATH_OPTION_GROUPS[g][0]!);
              }}
            >
              {s.t(GROUP_TITLES[g])}
            </Tab>
          ))}
        </TabList>
        <div style={mutedStyle} data-draw-pathopts-group-count>
          {s.t(M.otherOperations, {
            count: PATH_OPTION_GROUPS[group].length,
            group: s.t(GROUP_TITLES[group]).toLowerCase(),
          })}
        </div>
        {PATH_OPTION_SECTIONS.map((section) => {
          const isOpen = section === open;
          const needsSelection = SELECTION_SECTIONS.has(section);
          const selects = section === "selectSameWeight";
          const rasterizes = section === "rasterize";
          // A path operation needs a PATH; Select same needs a reference;
          // Rasterize takes any object (groups included).
          const have = selects || rasterizes ? selected : targets;
          return (
            <div
              key={section}
              hidden={pathOptionGroupOf(section) !== group}
              data-draw-pathopts-section={section}
              data-draw-pathopts-open={isOpen ? "true" : "false"}
            >
              <button
                type="button"
                style={{ ...headerStyle, opacity: isOpen ? 1 : 0.65 }}
                aria-expanded={isOpen}
                data-draw-pathopts-header={section}
                onClick={() => setOpen(section)}
              >
                <span style={{ flex: 1 }}>
                  {s.t(PATH_OPTION_SECTION_TITLES[section])}
                </span>
                <span aria-hidden>{isOpen ? "–" : "+"}</span>
              </button>
              {isOpen && (
                <div style={{ paddingBottom: 8 }}>
                  {fields(section)}
                  {needsSelection && have === 0 && (
                    <div style={mutedStyle} data-draw-pathopts-needs-selection>
                      {selects
                        ? s.t(M.needReference)
                        : rasterizes
                          ? s.t(M.needSomething)
                          : s.t(M.needPath)}
                    </div>
                  )}
                  <button
                    type="button"
                    style={applyStyle}
                    data-draw-pathopts-apply={section}
                    disabled={needsSelection && have === 0}
                    onClick={() =>
                      void run(() =>
                        applyPathOptions(host, section, draft[section]),
                      )
                    }
                  >
                    {selects
                      ? s.t(M.selectMatching)
                      : rasterizes
                        ? s.t(M.rasterizeN, { count: selected })
                        : needsSelection
                          ? s.t(M.applyToN, { count: targets })
                          : s.t(M.insert)}
                  </button>{" "}
                  <button
                    type="button"
                    style={applyStyle}
                    title={s.t(M.cancelHint)}
                    data-draw-pathopts-cancel={section}
                    onClick={() => cancel(section)}
                  >
                    {s.t(M.cancel)}
                  </button>
                </div>
              )}
            </div>
          );
        })}

        <About attr="data-draw-pathopts-note">
          {s.t(PATH_OPTIONS_PANEL_NOTE)}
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
