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

// The host's controls of the Direct Layout control bar (editor ADR 1254):
// today's bar (`cockpit/control-bar.tsx`, `cockpit/toolbars.tsx`) re-
// expressed as `ControlContribution`s and groups, scoped to the host's
// layout contexts. A field the two bars both show is the same component
// (X / Y / W / H, the page navigator, the style and font pickers, the
// Free Transform controls); a plain property field is the shell's bar
// field over the same door and draft as the inspector's.
//
//   paged.layout.empty      Start: New, Open, Open recent, Shortcuts (09.01)
//   paged.layout.opening    the load's stage and pages (09.02)
//   paged.layout.document   Pages: ‹ n / N ›, Go to, Page setup; View:
//                           Bleed, Preview (09.03)
//   paged.layout.object     Transform; Rotation and opacity; Stroke (its
//                           ↗ the Stroke panel: dash, gap colour,
//                           arrowheads); Align (two or more); Arrange
//   paged.layout.locked     Locked: Unlock all on spread (09.12)
//   paged.layout.text, .cell  Paragraph style (with the open "Edit
//                           style…" review's shared style preview, 09.20);
//                           Character style; Font; Size and leading;
//                           Tracking and kerning; Alignment; Text fill;
//                           OpenType (Ligatures; Fractions and Ordinals
//                           offered in More, search and Customize)
//   paged.layout.loaded     Placing: the hint and Cancel
//   paged.layout.tool:paged.tool.freeTransform   Free Transform
//
// The cockpit keeps today's one-row bar; Direct Layout mounts the shell's
// `ControlBar`, which draws these.

import {
  cancelPendingPlacement,
  loadingWords,
  useDocument,
  useEditorScope,
  useObjectProperty,
  useRegistries,
  useSelection,
  type ControlContribution,
  type ControlGroupContribution,
  type ControlGroupRegistry,
  type ControlRegistry,
} from "@paged-media/shell";
import {
  BAR_CONTEXT,
  SharedStylePreview,
  toolContext,
} from "@paged-media/shell/control-bar-ui";
import { FREE_TRANSFORM_TOOL_ID } from "@paged-media/tools";
import { defineMessages, t, useStrings } from "@paged-media/strings";
import { useState } from "react";

import {
  AlignButtons,
  BleedChip,
  CharacterStyleSelect,
  FontFamilySelect,
  FreeTransformControls,
  JustificationButtons,
  PageNavigator,
  PageSizeReadout,
  ParagraphStyleSelect,
  PreviewChip,
} from "../cockpit/control-bar";
import { PAGED_VIEW_GO_TO_PAGE } from "../commands/app/ids";
import { PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD } from "../commands/object/ids";
import {
  featureTags,
  OPENTYPE_FEATURES,
  withFeature,
} from "../panels/type/opentype-features";
import {
  GeometryField,
  LinkControl,
  OriginControl,
  RotationField,
} from "./geometry";

const M = defineMessages("app.hostControls", {
  start: "Start",
  newDocument: "New document",
  open: "Open",
  openRecent: "Open recent",
  help: "Shortcuts",
  opening: "Opening",
  openingStage: "{name} · {stage}",
  page: "Page",
  pages: "Pages",
  goTo: "Go to",
  goToTitle: "Go to page (a page name or number)",
  pageSetup: "Page setup",
  view: "View",
  bleed: "Bleed",
  preview: "Preview",
  transform: "Transform",
  origin: "Origin",
  link: "Link",
  rotationOpacity: "Rotation and opacity",
  rotation: "Rotation",
  stroke: "Stroke",
  opacity: "Opacity",
  align: "Align",
  needsTwo: "Select two or more objects",
  arrange: "Arrange",
  bringToFront: "Bring to front",
  sendToBack: "Send to back",
  group: "Group",
  ungroup: "Ungroup",
  locked: "Locked",
  unlock: "Unlock all on spread",
  paragraphStyle: "Paragraph style",
  characterStyle: "Character style",
  font: "Font family",
  sizeLeading: "Size and leading",
  fontSize: "Size",
  leading: "Leading",
  trackingKerning: "Tracking and kerning",
  tracking: "Tracking",
  kerning: "Kerning",
  alignment: "Alignment",
  textFill: "Text fill",
  openType: "OpenType",
  ligatures: "Ligatures",
  fractions: "Fractions",
  ordinals: "Ordinals",
  featureOn: "On",
  featureOff: "Off",
  featureMixed: "Mixed",
  placing: "Placing",
  placingHint: "Click or drag to place",
  cancel: "Cancel",
  freeTransform: "Free Transform",
  sharedStyle: "Shared style",
});

const TEXT_CONTEXTS = [BAR_CONTEXT.text, BAR_CONTEXT.cell] as const;
const OBJECT = [BAR_CONTEXT.object] as const;

// ── custom renders ────────────────────────────────────────────────────

function AxisX() {
  return <GeometryField axis="x" bareLabel />;
}
function AxisY() {
  return <GeometryField axis="y" bareLabel />;
}
function AxisW() {
  return <GeometryField axis="w" bareLabel />;
}
function AxisH() {
  return <GeometryField axis="h" bareLabel />;
}

function Origin() {
  return <OriginControl />;
}

/** The rotation turns one object about the reference point (18.16). */
function Rotation() {
  return <RotationField bareLabel testId="paged.layout.rotation" />;
}

function GoToPage() {
  const strings = useStrings();
  const registries = useRegistries();
  const [text, setText] = useState("");
  return (
    <input
      type="text"
      data-control-field="go-to-page"
      aria-label={strings.t(M.goToTitle)}
      title={strings.t(M.goToTitle)}
      value={text}
      size={4}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key !== "Enter" || text.trim() === "") return;
        void registries.commands
          .invoke(PAGED_VIEW_GO_TO_PAGE, { page: text.trim() })
          .catch(() => {});
        setText("");
      }}
      style={inputStyle}
    />
  );
}

/** The page size opens page setup (09.03). */
function PageSetup() {
  const registries = useRegistries();
  return (
    <PageSizeReadout
      onOpen={() =>
        void registries.commands
          .invoke("paged.panel.show.paged.document-setup")
          .catch(() => {})
      }
    />
  );
}

/** The file and the stage the load has really reached; a page count only
 *  once it is known (09.02). */
function OpeningStage() {
  const strings = useStrings();
  const { loading } = useDocument();
  if (!loading) return null;
  return (
    <span data-control-field="opening" style={readout}>
      {strings.t(M.openingStage, {
        name: loading.name,
        stage: loadingWords(strings, loading, "short"),
      })}
    </span>
  );
}

function PlacingHint() {
  const strings = useStrings();
  return (
    <span data-control-field="placing" style={readout}>
      {strings.t(M.placingHint)}
    </span>
  );
}

function CancelPlacing() {
  const strings = useStrings();
  const scope = useEditorScope();
  return (
    <button
      type="button"
      data-control-field="cancel-placing"
      onClick={() => cancelPendingPlacement(scope)}
      style={buttonStyle}
    >
      {strings.t(M.cancel)}
    </button>
  );
}

/** One OpenType feature of the selected text, on or off (07.05, 07.06):
 *  its tag in the runs' `characterOtfFeatures`, the other tags kept, as
 *  the Character panel's chips write it. One commit, one undo step. */
function OpenTypeFeature({ tag }: { tag: "frac" | "ordn" }) {
  const strings = useStrings();
  const field = useObjectProperty({
    path: "characterOtfFeatures",
    scope: "content",
  });
  const feature = OPENTYPE_FEATURES.find((f) => f.tag === tag)!;
  const s = field.state;
  const mixed = s.state === "mixed";
  const tags = featureTags(s.state === "value" ? s.value : null);
  const on = !mixed && tags.has(tag);
  const commit = field.commit;
  return (
    <button
      type="button"
      data-control-field={`otf-${tag}`}
      aria-pressed={mixed ? "mixed" : on}
      title={feature.example}
      disabled={!commit}
      onClick={() => void commit?.(withFeature(tags, tag, !on))}
      style={{
        ...buttonStyle,
        background: on ? "var(--pg-selected-ref)" : "transparent",
        color: on ? "var(--pg-link)" : "var(--pg-fg)",
      }}
    >
      <span aria-hidden="true" style={{ fontFamily: "var(--font-mono)" }}>
        {tag === "frac" ? "½" : "1ˢᵗ"}
      </span>{" "}
      {strings.t(mixed ? M.featureMixed : on ? M.featureOn : M.featureOff)}
    </button>
  );
}
function Fractions() {
  return <OpenTypeFeature tag="frac" />;
}
function Ordinals() {
  return <OpenTypeFeature tag="ordn" />;
}

function Align() {
  const { elementSelection } = useSelection();
  return <AlignButtons ids={elementSelection} />;
}

function FreeTransform() {
  const { elementSelection } = useSelection();
  return <FreeTransformControls ids={elementSelection} />;
}

// ── the registration ─────────────────────────────────────────────────

function groups(): ControlGroupContribution[] {
  const g = (
    id: string,
    label: string,
    contexts: readonly string[],
    order: number,
    rest: Partial<ControlGroupContribution> = {},
  ): ControlGroupContribution => ({
    id: `paged.layout.${id}`,
    label,
    contexts,
    order,
    ...rest,
  });
  return [
    g("start", t(M.start), [BAR_CONTEXT.empty], 10, { collapse: "never" }),
    g("opening", t(M.opening), [BAR_CONTEXT.opening], 10, {
      collapse: "never",
    }),
    g("pages", t(M.pages), [BAR_CONTEXT.document], 10, {
      priority: 90,
      collapse: "label",
      detail: { panel: "paged.document-setup" },
    }),
    g("view", t(M.view), [BAR_CONTEXT.document], 90, { priority: 40 }),
    g("transform", t(M.transform), OBJECT, 10, {
      priority: 90,
      collapse: "label",
      detail: { panel: "paged.object-transform" },
      compact: { hides: ["paged.layout.link"] },
    }),
    g("rotationOpacity", t(M.rotationOpacity), OBJECT, 20, {
      priority: 60,
      detail: { panel: "paged.object-transform" },
    }),
    // The weight on the bar; the rest of the stroke (type, dash, the gap's
    // colour, arrowheads) in the Stroke panel its ↗ opens.
    g("stroke", t(M.stroke), OBJECT, 25, {
      priority: 55,
      detail: { panel: "paged.stroke" },
    }),
    g("align", t(M.align), OBJECT, 30, { priority: 50 }),
    g("arrange", t(M.arrange), OBJECT, 40, { priority: 45 }),
    g("locked", t(M.locked), [BAR_CONTEXT.locked], 5, { collapse: "never" }),
    g("paragraphStyle", t(M.paragraphStyle), TEXT_CONTEXTS, 10, {
      priority: 90,
      collapse: "never",
    }),
    g("font", t(M.font), TEXT_CONTEXTS, 20, { priority: 80 }),
    g("sizeLeading", t(M.sizeLeading), TEXT_CONTEXTS, 30, {
      priority: 85,
      collapse: "label",
      detail: { panel: "paged.character" },
    }),
    g("trackingKerning", t(M.trackingKerning), TEXT_CONTEXTS, 40, {
      priority: 60,
      compact: { hides: ["paged.layout.kerning"] },
      detail: { panel: "paged.character" },
    }),
    g("alignment", t(M.alignment), TEXT_CONTEXTS, 50, {
      priority: 70,
      collapse: "label",
    }),
    g("characterStyle", t(M.characterStyle), TEXT_CONTEXTS, 60, {
      priority: 45,
    }),
    g("textFill", t(M.textFill), TEXT_CONTEXTS, 70, { priority: 40 }),
    g("openType", t(M.openType), TEXT_CONTEXTS, 80, {
      priority: 30,
      detail: { panel: "paged.character", section: "OpenType" },
    }),
    g("placing", t(M.placing), [BAR_CONTEXT.loaded], 5, { collapse: "never" }),
    g(
      "freeTransform",
      t(M.freeTransform),
      [toolContext(FREE_TRANSFORM_TOOL_ID)],
      50,
      { priority: 55 },
    ),
  ];
}

function controls(): ControlContribution[] {
  const c = (
    id: string,
    group: string,
    label: string,
    contexts: readonly string[],
    rest: Omit<Partial<ControlContribution>, "id" | "group" | "label">,
  ): ControlContribution => ({
    id: `paged.layout.${id}`,
    group: `paged.layout.${group}`,
    label,
    contexts,
    type: "custom",
    ...rest,
  });
  const multi = (n: number) => (s: { selectionCount: number }) =>
    s.selectionCount >= n
      ? { available: true as const }
      : { available: false as const, reason: t(M.needsTwo) };
  return [
    // 09.01 — no document.
    c("new", "start", t(M.newDocument), [BAR_CONTEXT.empty], {
      type: "action",
      command: "paged.file.newDialog",
    }),
    c("open", "start", t(M.open), [BAR_CONTEXT.empty], {
      type: "action",
      command: "paged.file.openIdml",
    }),
    c("openRecent", "start", t(M.openRecent), [BAR_CONTEXT.empty], {
      type: "action",
      command: "paged.file.openRecent",
    }),
    c("help", "start", t(M.help), [BAR_CONTEXT.empty], {
      type: "action",
      command: "paged.help.topic.shortcuts",
    }),
    // 09.02 — loading.
    c("openingStage", "opening", t(M.opening), [BAR_CONTEXT.opening], {
      type: "readout",
      minWidth: 220,
      render: OpeningStage,
    }),
    // 09.03 — the document.
    c("pageNavigator", "pages", t(M.page), [BAR_CONTEXT.document], {
      minWidth: 120,
      render: PageNavigator,
    }),
    c("goToPage", "pages", t(M.goTo), [BAR_CONTEXT.document], {
      command: PAGED_VIEW_GO_TO_PAGE,
      minWidth: 56,
      aliases: ["page", "jump"],
      render: GoToPage,
    }),
    c("pageSize", "pages", t(M.pageSetup), [BAR_CONTEXT.document], {
      type: "action",
      command: "paged.panel.show.paged.document-setup",
      minWidth: 110,
      render: PageSetup,
    }),
    c("bleed", "view", t(M.bleed), [BAR_CONTEXT.document], {
      type: "toggle",
      minWidth: 72,
      render: BleedChip,
    }),
    c("preview", "view", t(M.preview), [BAR_CONTEXT.document], {
      type: "toggle",
      minWidth: 84,
      render: PreviewChip,
    }),
    // Page items.
    c("origin", "transform", t(M.origin), OBJECT, {
      minWidth: 36,
      render: Origin,
    }),
    c("x", "transform", "X", OBJECT, {
      type: "length",
      minWidth: 72,
      render: AxisX,
    }),
    c("y", "transform", "Y", OBJECT, {
      type: "length",
      minWidth: 72,
      render: AxisY,
    }),
    c("w", "transform", "W", OBJECT, {
      type: "length",
      minWidth: 72,
      render: AxisW,
    }),
    c("h", "transform", "H", OBJECT, {
      type: "length",
      minWidth: 72,
      render: AxisH,
    }),
    c("link", "transform", t(M.link), OBJECT, {
      type: "toggle",
      minWidth: 28,
      render: LinkControl,
    }),
    c("rotation", "rotationOpacity", t(M.rotation), OBJECT, {
      type: "angle",
      property: "frameRotationAngle",
      minWidth: 72,
      render: Rotation,
    }),
    c("stroke", "stroke", t(M.stroke), OBJECT, {
      type: "number",
      unitPolicy: "points",
      property: "frameStrokeWeight",
    }),
    c("opacity", "rotationOpacity", t(M.opacity), OBJECT, {
      type: "percent",
      property: "frameOpacity",
    }),
    c("alignObjects", "align", t(M.align), OBJECT, {
      command: "paged.align.objects",
      minWidth: 168,
      availability: multi(2),
      render: Align,
    }),
    c("bringToFront", "arrange", t(M.bringToFront), OBJECT, {
      type: "action",
      command: "paged.object.bringToFront",
    }),
    c("sendToBack", "arrange", t(M.sendToBack), OBJECT, {
      type: "action",
      command: "paged.object.sendToBack",
    }),
    c("group", "arrange", t(M.group), OBJECT, {
      type: "action",
      command: "paged.object.group",
      availability: multi(2),
    }),
    c("ungroup", "arrange", t(M.ungroup), OBJECT, {
      type: "action",
      command: "paged.object.ungroup",
    }),
    // 09.12 — locked.
    c("unlock", "locked", t(M.unlock), [BAR_CONTEXT.locked], {
      type: "action",
      command: PAGED_OBJECT_UNLOCK_ALL_ON_SPREAD,
    }),
    // Text.
    c("paragraphStyle", "paragraphStyle", t(M.paragraphStyle), TEXT_CONTEXTS, {
      type: "select",
      property: "appliedParagraphStyle",
      minWidth: 150,
      render: ParagraphStyleSelect,
    }),
    c("characterStyle", "characterStyle", t(M.characterStyle), TEXT_CONTEXTS, {
      type: "select",
      property: "appliedCharacterStyle",
      minWidth: 130,
      render: CharacterStyleSelect,
    }),
    c("fontFamily", "font", t(M.font), TEXT_CONTEXTS, {
      type: "select",
      property: "characterFontFamily",
      minWidth: 150,
      render: FontFamilySelect,
    }),
    c("fontSize", "sizeLeading", t(M.fontSize), TEXT_CONTEXTS, {
      type: "number",
      unitPolicy: "points",
      property: "characterFontSize",
    }),
    c("leading", "sizeLeading", t(M.leading), TEXT_CONTEXTS, {
      type: "number",
      unitPolicy: "points",
      property: "characterLeading",
    }),
    c("tracking", "trackingKerning", t(M.tracking), TEXT_CONTEXTS, {
      type: "number",
      property: "characterTracking",
    }),
    c("kerning", "trackingKerning", t(M.kerning), TEXT_CONTEXTS, {
      type: "select",
      property: "characterKerningMethod",
      minWidth: 96,
    }),
    c("justification", "alignment", t(M.alignment), TEXT_CONTEXTS, {
      type: "select",
      property: "paragraphJustification",
      minWidth: 116,
      render: JustificationButtons,
    }),
    c("textFill", "textFill", t(M.textFill), TEXT_CONTEXTS, {
      type: "swatch",
      property: "characterFillColor",
      minWidth: 80,
    }),
    c("ligatures", "openType", t(M.ligatures), TEXT_CONTEXTS, {
      type: "toggle",
      property: "characterLigatures",
      aliases: ["fi", "fl", "OpenType"],
    }),
    // Offered in More, search and Customize, placed once pinned (07.06).
    c("fractions", "openType", t(M.fractions), TEXT_CONTEXTS, {
      type: "custom",
      property: "characterOtfFeatures",
      priority: 0,
      minWidth: 72,
      aliases: ["½", "1/2", "frac", "OpenType"],
      render: Fractions,
    }),
    c("ordinals", "openType", t(M.ordinals), TEXT_CONTEXTS, {
      type: "custom",
      property: "characterOtfFeatures",
      priority: 0,
      minWidth: 72,
      aliases: ["1st", "ordn", "OpenType"],
      render: Ordinals,
    }),
    // 09.15 — something held for placing.
    c("placingHint", "placing", t(M.placing), [BAR_CONTEXT.loaded], {
      type: "readout",
      minWidth: 160,
      render: PlacingHint,
    }),
    c("cancelPlacing", "placing", t(M.cancel), [BAR_CONTEXT.loaded], {
      type: "action",
      minWidth: 64,
      render: CancelPlacing,
    }),
    // A tool in hand.
    c(
      "freeTransform",
      "freeTransform",
      t(M.freeTransform),
      [toolContext(FREE_TRANSFORM_TOOL_ID)],
      { minWidth: 360, render: FreeTransform },
    ),
  ];
}

/** The open "Edit style…" review's compact face (09.20): in the text
 *  context's paragraph style group, registered only while a review is
 *  open, so the bar allocates it only then. */
/** Offer the shared style preview in the text bar while a review is
 *  open (09.20); returns the undo. */
export function registerSharedStylePreview(
  controls: ControlRegistry,
): () => void {
  const reg = controls.register({
    id: "paged.layout.sharedStylePreview",
    group: "paged.layout.paragraphStyle",
    label: t(M.sharedStyle),
    contexts: TEXT_CONTEXTS,
    type: "custom",
    minWidth: 360,
    aliases: ["style", "review"],
    render: SharedStylePreview,
  });
  return () => reg.dispose();
}

/** Register the host's controls; returns the undo. */
export function registerHostControls(registries: {
  controls: ControlRegistry;
  controlGroups: ControlGroupRegistry;
}): () => void {
  const disposables = [
    ...groups().map((g) => registries.controlGroups.register(g)),
    ...controls().map((c) => registries.controls.register(c)),
  ];
  return () => {
    for (const d of disposables) d.dispose();
  };
}

const readout: React.CSSProperties = {
  fontSize: 12,
  color: "var(--pg-fg)",
  whiteSpace: "nowrap",
  fontVariantNumeric: "tabular-nums",
};

const inputStyle: React.CSSProperties = {
  height: 26,
  width: 56,
  padding: "0 6px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "var(--pg-muted)",
  color: "var(--pg-fg)",
  fontSize: 12,
};

const buttonStyle: React.CSSProperties = {
  height: 26,
  padding: "0 8px",
  border: "1px solid var(--chrome-divider)",
  borderRadius: "var(--radius-sm)",
  background: "transparent",
  color: "var(--pg-fg)",
  fontSize: 12,
  cursor: "pointer",
};
