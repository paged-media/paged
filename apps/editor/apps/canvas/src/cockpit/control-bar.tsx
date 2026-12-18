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

// The Design mode's control bar — the second row, about the SELECTION
// (InDesign's Control panel idiom), on one line:
//
//   nothing selected  page ‹ n / N › · page size · Bleed · Preview
//   page items        kind · X Y W H · rotation · stroke · opacity ·
//                     align (2+) · arrange · group / ungroup · Preview
//   text caret/range  paragraph style · character style · font · size ·
//                     leading · alignment · Preview
//
// (A plugin's edit context replaces the bar with its own segment —
// ContextToolbar's job, unchanged.) A document a bundle holds the DOCUMENT
// CONTEXT for (a Word document opened as the whole document, extensions
// ADR 348) shows that bundle's control-bar groups in place of the text and
// document controls (editor ADR 298): the Word user's Home group, on every
// page and with the caret anywhere.
//
// The bar is an ACCELERATOR, not a second inspector (the UX strategy's
// §5.6; editor ADR 1217): the common fields per selection type, and
// "More…", which opens Properties at the matching field.
//
// The row used to repeat five of the rail's tools, the one place above
// the canvas where the selection's numbers belong. Every field reads and
// writes through the same doors the panels use — `host.objects`
// (`useObjectProperty`: one batch = one undo step, refusals reported)
// and the page-footprint hook behind the Object panel's Bounds row — so
// the bar and the panels cannot disagree.

import { type ElementId, type FontSummary } from "@paged-media/client";
import {
  ContributedControlBarGroups,
  currentPageIndex,
  useActiveScopeContext,
  useHasControlBarGroups,
  usePageNavigation,
  useCamera,
  useCanvasClient,
  useCollection,
  ALIGN_SCOPE,
  alignScopeArgs,
  previewAlignReference,
  useScoped,
  editorRootOf,
  queryEditor,
  useEditorScope,
  useCharacterStyleProperty,
  useContentSelection,
  useDocument,
  useObjectModel,
  useObjectProperty,
  useRegistries,
  useReferencePoint,
  useScreenMode,
  useSelection,
  useSelectionObjectType,
  useTool,
  useToolSettings,
} from "@paged-media/shell";
import {
  BOX_MODES,
  FREE_TRANSFORM_TOOL_ID,
  REFERENCE_KEYS,
  freeTransformBoxOf,
  originOfReferenceKey,
  originPointOf,
  shearSelectionBy,
  type ReferenceKey,
} from "@paged-media/tools";
import { formatLengthPair, useDocumentUnit } from "@paged-media/ui";
import { useSyncExternalStore } from "react";

import { ALIGN_COMMAND, type AlignKind } from "../commands/align-plan";
import { focusInspectorField, INSPECTOR_TARGET } from "./inspector-focus";
import {
  Label,
  NumField,
  PropertyNum,
  PropertySelect,
  cleanStyleName,
  useStyleRows,
  valueText,
} from "../control-bar/fields";
import {
  GeometryField,
  LinkControl,
  OriginControl,
} from "../control-bar/geometry";
import { layoutPages } from "../ui/layout";
import { Chip, Sep, ToolPill } from "./toolbars";
import { defineMessages, useStrings, type Strings } from "@paged-media/strings";

const M = defineMessages("app.cockpitControlBar", {
  noDocument: "No document — File ▸ New document… or drop an IDML file here",
  page: "Page",
  previousPage: "Previous page",
  nextPage: "Next page",
  pageSize: "Page size",
  normalView: "Back to normal view",
  showBleed: "Show the bleed area",
  bleed: "Bleed",
  normalViewW: "Back to normal view (W)",
  previewW: "Proof view (W)",
  preview: "Proof",
  rectangle: "Rectangle",
  oval: "Ellipse",
  polygon: "Polygon",
  graphicLine: "Line",
  textFrame: "Text frame",
  group: "Group",
  image: "Image",
  object: "Object",
  // The name of what the bar edits, read first (the brief's "Target").
  target: "Target",
  objects: "{count, plural, one {# object} other {# objects}}",
  rotation: "Rotation (degrees)",
  strokeLabel: "Stroke",
  strokeWeight: "Stroke weight (pt)",
  opacityLabel: "Opacity",
  opacity: "Opacity (%)",
  alignLeft: "Align left",
  centerHorizontally: "Center horizontally",
  alignRight: "Align right",
  alignTop: "Align top",
  centerVertically: "Center vertically",
  alignBottom: "Align bottom",
  bringToFront: "Bring to front",
  sendToBack: "Send to back",
  groupAction: "Group",
  groupTitle: "Group (⌘G)",
  ungroupTitle: "Ungroup (⇧⌘G)",
  ungroup: "Ungroup",
  alignCenter: "Align center",
  justify: "Justify",
  paragraphStyle: "Paragraph style",
  characterStyle: "Character style",
  fontFamily: "Font family",
  sizeLabel: "Size",
  fontSize: "Font size (pt)",
  leadLabel: "Lead",
  leading: "Leading (pt)",
  auto: "Auto",
  mixed: "— mixed —",
  referencePoint: "Reference point",
  referenceAt: "Reference point: {point}",
  refNw: "top left",
  refN: "top centre",
  refNe: "top right",
  refW: "centre left",
  refC: "centre",
  refE: "centre right",
  refSw: "bottom left",
  refS: "bottom centre",
  refSe: "bottom right",
  modeFreeTransform: "Free Transform",
  modeConstrain: "Constrain",
  modeFreeDistort: "Free Distort",
  modePerspective: "Perspective",
  shearLabel: "Shear",
  shear: "Shear angle (degrees), about the reference point",
  more: "More…",
  moreObject: "Every property of the selection, in Properties",
  moreText: "Every type setting, in Properties",
});

const REF_LABEL: Record<ReferenceKey, string> = {
  nw: M.refNw,
  n: M.refN,
  ne: M.refNe,
  w: M.refW,
  c: M.refC,
  e: M.refE,
  sw: M.refSw,
  s: M.refS,
  se: M.refSe,
};

const MODE_LABEL: Record<(typeof BOX_MODES)[number], string> = {
  freeTransform: M.modeFreeTransform,
  constrain: M.modeConstrain,
  freeDistort: M.modeFreeDistort,
  perspective: M.modePerspective,
};

export function DesignControlBar() {
  const { elementSelection } = useSelection();
  const { contentSelection } = useContentSelection();
  const scoped = useActiveScopeContext();
  const contributed = useHasControlBarGroups(scoped);
  // Selected page items keep their own controls; text and the document
  // level belong to the contributed groups when the document has some.
  const kind = contributed
    ? elementSelection.length > 0 && !contentSelection
      ? "object"
      : "contributed"
    : contentSelection
      ? "text"
      : elementSelection.length > 0
        ? "object"
        : "document";
  const body =
    kind === "contributed" ? (
      <ContributedControlBarGroups editContext={scoped} />
    ) : kind === "text" ? (
      <TextControls />
    ) : kind === "object" ? (
      <ObjectControls ids={elementSelection} />
    ) : (
      <DocumentControls />
    );
  return (
    <div
      data-control-bar={kind}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        minWidth: 0,
        overflowX: "auto",
        scrollbarWidth: "none",
      }}
    >
      {body}
      <Sep />
      <PreviewChip />
    </div>
  );
}

// ── nothing selected ───────────────────────────────────────────────

/** The pages: ‹ n / N ›, the current page from the camera (the shell's
 *  `currentPageIndex`, UXI-CAM-015). Shared with the Direct Layout bar. */
export function usePageReadout() {
  const navigateToPages = usePageNavigation();
  const { handle } = useDocument();
  const { camera, viewportSize } = useCamera();
  const sizes = handle?.pageSizesPt ?? [];
  if (!handle || sizes.length === 0) return null;
  // The page at the viewport's centre, else the nearest, rotation
  // included — the page Fit page fits and an insert lands on.
  const rects = layoutPages(sizes, handle.pageOriginsPt);
  const at = currentPageIndex(rects, camera, viewportSize);
  const current = at < 0 ? 0 : at;
  const go = (i: number) =>
    navigateToPages([Math.max(0, Math.min(sizes.length - 1, i))]);
  return { current, count: sizes.length, size: sizes[current]!, go };
}

/** ‹ n / N ›. */
export function PageNavigator() {
  const strings = useStrings();
  const pages = usePageReadout();
  if (!pages) return null;
  const { current, count, go } = pages;
  return (
    <>
      <ToolPill
        icon="ui-chevron-left"
        title={strings.t(M.previousPage)}
        disabled={current === 0}
        onClick={() => go(current - 1)}
        testId="page-prev"
      />
      <span
        className="pg-value"
        data-control-page
        style={{ ...valueText, minWidth: 54, textAlign: "center" }}
      >
        {current + 1} / {count}
      </span>
      <ToolPill
        icon="ui-chevron-right"
        title={strings.t(M.nextPage)}
        disabled={current >= count - 1}
        onClick={() => go(current + 1)}
        testId="page-next"
      />
    </>
  );
}

/** The current page's size, in the document unit; with `onOpen`, a
 *  button that opens page setup. */
export function PageSizeReadout({ onOpen }: { onOpen?: () => void } = {}) {
  const strings = useStrings();
  const unit = useDocumentUnit();
  const pages = usePageReadout();
  if (!pages) return null;
  const [w, h] = pages.size;
  const text = formatLengthPair(w, h, unit);
  if (onOpen)
    return (
      <button
        type="button"
        className="pg-value"
        data-control-field="page-size"
        title={strings.t(M.pageSize)}
        onClick={onOpen}
        style={{
          ...valueText,
          border: 0,
          background: "transparent",
          cursor: "pointer",
          padding: "0 4px",
        }}
      >
        {text}
      </button>
    );
  return (
    <span
      className="pg-value"
      title={strings.t(M.pageSize)}
      style={{ ...valueText, color: "var(--pg-muted-fg)" }}
    >
      {text}
    </span>
  );
}

/** Bleed shown or not (the screen mode). */
export function BleedChip() {
  const strings = useStrings();
  const screenMode = useScreenMode();
  const bleedOn = screenMode.screenMode === "bleed";
  return (
    <Chip
      icon="ui-page"
      on={bleedOn}
      testId="design-bleed"
      title={bleedOn ? strings.t(M.normalView) : strings.t(M.showBleed)}
      onClick={() => screenMode.setScreenMode(bleedOn ? "normal" : "bleed")}
    >
      {strings.t(M.bleed)}
    </Chip>
  );
}

function DocumentControls() {
  const strings = useStrings();
  const { handle } = useDocument();
  if (!handle || (handle.pageSizesPt ?? []).length === 0) {
    return (
      <span
        className="pg-ui-xs"
        style={{ paddingLeft: 4, color: "var(--pg-muted-fg)" }}
      >
        {strings.t(M.noDocument)}
      </span>
    );
  }
  return (
    <>
      <Label>{strings.t(M.page)}</Label>
      <PageNavigator />
      <Sep />
      <PageSizeReadout />
      <Sep />
      <BleedChip />
    </>
  );
}

export function PreviewChip() {
  const strings = useStrings();
  const screenMode = useScreenMode();
  const previewOn = screenMode.screenMode === "preview";
  return (
    <Chip
      icon={previewOn ? "ui-eye-off" : "ui-eye"}
      on={previewOn}
      testId="preview-toggle"
      title={previewOn ? strings.t(M.normalViewW) : strings.t(M.previewW)}
      onClick={() => screenMode.togglePreview()}
    >
      {strings.t(M.preview)}
    </Chip>
  );
}

// ── page items ─────────────────────────────────────────────────────

const KIND_LABEL: Record<string, string> = {
  rectangle: M.rectangle,
  oval: M.oval,
  polygon: M.polygon,
  graphicLine: M.graphicLine,
  textFrame: M.textFrame,
  group: M.group,
  image: M.image,
};

function kindLabel(strings: Strings, ids: readonly ElementId[]): string {
  if (ids.length > 1) return strings.t(M.objects, { count: ids.length });
  const kind = (ids[0] as unknown as { kind?: string }).kind ?? "";
  const key = Object.hasOwn(KIND_LABEL, kind) ? KIND_LABEL[kind] : undefined;
  if (key) return strings.t(key);
  return kind
    ? kind.charAt(0).toUpperCase() + kind.slice(1)
    : strings.t(M.object);
}

/** Align the selected objects (two or more): left, centre, right, top,
 *  middle, bottom. D-07 — against what the Align panel names (the key
 *  object, the page, …), as every align route does; hovering a button
 *  shows that reference on the canvas (UXI-SEL-018). Shared with the
 *  Direct Layout bar. */
export function AlignButtons({ ids }: { ids: readonly ElementId[] }) {
  const strings = useStrings();
  const { commands } = useRegistries();
  const model = useObjectModel();
  const alignStore = useScoped(ALIGN_SCOPE);
  const align = (kind: AlignKind) => {
    if (!model) return;
    void commands
      .invoke(ALIGN_COMMAND, {
        kind,
        targets: ids.map((id) => model.addressOf(id)),
        ...alignScopeArgs(alignStore.get(), ids, (id) => model.addressOf(id)),
      })
      .catch(() => {});
  };
  const preview = (on: boolean) => previewAlignReference(alignStore, on);
  return (
    <>
      {(
        [
          ["left", "ui-obj-align-left", M.alignLeft],
          ["centerH", "ui-obj-align-center-h", M.centerHorizontally],
          ["right", "ui-obj-align-right", M.alignRight],
          ["top", "ui-obj-align-top", M.alignTop],
          ["centerV", "ui-obj-align-center-v", M.centerVertically],
          ["bottom", "ui-obj-align-bottom", M.alignBottom],
        ] as const
      ).map(([kind, icon, title]) => (
        <span
          key={kind}
          className="contents"
          onPointerEnter={() => preview(true)}
          onPointerLeave={() => preview(false)}
          onFocus={() => preview(true)}
          onBlur={() => preview(false)}
        >
          <ToolPill
            icon={icon}
            title={strings.t(title)}
            onClick={() => align(kind)}
            testId={`align-${kind}`}
          />
        </span>
      ))}
    </>
  );
}

function ObjectControls({ ids }: { ids: readonly ElementId[] }) {
  const strings = useStrings();

  const rotation = useObjectProperty({ path: "frameRotationAngle" });
  const stroke = useObjectProperty({ path: "frameStrokeWeight" });
  const opacity = useObjectProperty({ path: "frameOpacity" });
  const { commands } = useRegistries();
  // F-45 — content a module owns is named as the module names it ("Web
  // frame", "Spreadsheet"), not by the host kind it is drawn with.
  const owned = useSelectionObjectType()?.editContext?.label ?? null;
  const multi = ids.length >= 2;
  const isGroup =
    ids.length === 1 &&
    (ids[0] as unknown as { kind?: string }).kind === "group";
  const run = (id: string, args?: unknown) =>
    void commands.invoke(id, args).catch(() => {});
  return (
    <>
      <span
        className="pg-ui-xs"
        // What the controls after it edit; announced as it changes.
        role="status"
        aria-label={strings.t(M.target)}
        data-control-kind
        style={{
          fontWeight: 600,
          color: "var(--pg-fg)",
          padding: "0 4px",
          whiteSpace: "nowrap",
        }}
      >
        {(!multi && owned) || kindLabel(strings, ids)}
      </span>
      <Sep />
      {/* Editor ADR 1254 — X / Y / W / H about the editor's one
          reference point, the fields the Direct Layout bar draws too. */}
      <OriginControl />
      <GeometryField axis="x" />
      <GeometryField axis="y" />
      <GeometryField axis="w" />
      <GeometryField axis="h" />
      <LinkControl />
      <Sep />
      <PropertyNum
        label="∠"
        title={strings.t(M.rotation)}
        field={rotation}
        unit="°"
        testId="rotation"
      />
      <PropertyNum
        label={strings.t(M.strokeLabel)}
        title={strings.t(M.strokeWeight)}
        field={stroke}
        unit="pt"
        min={0}
        step={0.25}
        digits={2}
        testId="stroke"
      />
      <PropertyNum
        label={strings.t(M.opacityLabel)}
        title={strings.t(M.opacity)}
        field={opacity}
        unit="%"
        min={0}
        max={100}
        digits={0}
        testId="opacity"
      />
      <FreeTransformControls ids={ids} />
      <Sep />
      {multi && (
        <>
          <AlignButtons ids={ids} />
          <Sep />
        </>
      )}
      <ToolPill
        icon="ui-arrange-front"
        title={strings.t(M.bringToFront)}
        onClick={() => run("paged.object.bringToFront")}
        testId="bring-front"
      />
      <ToolPill
        icon="ui-arrange-back"
        title={strings.t(M.sendToBack)}
        onClick={() => run("paged.object.sendToBack")}
        testId="send-back"
      />
      {multi && (
        <Chip
          testId="group"
          title={strings.t(M.groupTitle)}
          onClick={() => run("paged.object.group")}
        >
          {strings.t(M.groupAction)}
        </Chip>
      )}
      {isGroup && (
        <Chip
          testId="ungroup"
          title={strings.t(M.ungroupTitle)}
          onClick={() => run("paged.object.ungroup")}
        >
          {strings.t(M.ungroup)}
        </Chip>
      )}
      <Sep />
      <MoreChip target="object" />
    </>
  );
}

/** "More…": the bar is an accelerator (the UX strategy's §5.6); the rest
 *  is in Properties, opened at the matching field (ADR 1217). */
function MoreChip({ target }: { target: keyof typeof INSPECTOR_TARGET }) {
  const strings = useStrings();
  const scope = useEditorScope();
  const testId = `more-${target}`;
  return (
    <Chip
      testId={testId}
      title={strings.t(target === "text" ? M.moreText : M.moreObject)}
      onClick={() => {
        const opener = queryEditor(
          editorRootOf(scope),
          `[data-cockpit-action="${testId}"]`,
        );
        void focusInspectorField(scope, INSPECTOR_TARGET[target], opener);
      }}
    >
      {strings.t(M.more)}
    </Chip>
  );
}

// ── Free Transform (editor ADR 295) ────────────────────────────────

/** A tool setting of the Free Transform tool, read through the store's
 *  subscription (the store's context value never changes identity). */
function useFreeTransformSetting(key: string, fallback: string): string {
  const settings = useToolSettings();
  const value = useSyncExternalStore(
    (onChange) => settings.subscribe(FREE_TRANSFORM_TOOL_ID, onChange),
    () => settings.getValue(FREE_TRANSFORM_TOOL_ID, key),
  );
  return typeof value === "string" ? value : fallback;
}

/** While the Free Transform tool is in hand: the reference-point grid,
 *  the four modes and a numeric shear about the reference point. X, Y,
 *  W, H and the angle are the bar's own fields beside it. */
export function FreeTransformControls({ ids }: { ids: readonly ElementId[] }) {
  const strings = useStrings();
  const { effectiveTool } = useTool();
  const settings = useToolSettings();
  const client = useCanvasClient();
  const { placedGeometry } = useSelection();
  // Editor ADR 1254 — the grid is the editor's one reference point.
  const shared = useReferencePoint();
  const reference: ReferenceKey = REFERENCE_KEYS[shared.origin] ?? "nw";
  const mode = useFreeTransformSetting("mode", "freeTransform");
  if (effectiveTool !== FREE_TRANSFORM_TOOL_ID || ids.length === 0) return null;
  const box = freeTransformBoxOf(placedGeometry);
  const set = (key: string, value: string) =>
    settings.set(FREE_TRANSFORM_TOOL_ID, key, value);
  return (
    <>
      <Sep />
      <span
        data-free-transform-controls
        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
      >
        <span
          role="group"
          aria-label={strings.t(M.referencePoint)}
          style={{
            display: "inline-grid",
            gridTemplateColumns: "repeat(3, 8px)",
            gap: 2,
            padding: 2,
          }}
        >
          {REFERENCE_KEYS.map((k) => (
            <button
              key={k}
              type="button"
              data-reference={k}
              aria-pressed={k === reference}
              title={strings.t(M.referenceAt, {
                point: strings.t(REF_LABEL[k]),
              })}
              onClick={() => shared.setOrigin(originOfReferenceKey(k))}
              style={{
                width: 8,
                height: 8,
                padding: 0,
                border: "1px solid var(--pg-fg)",
                borderRadius: 1,
                background: k === reference ? "var(--pg-fg)" : "transparent",
                cursor: "pointer",
              }}
            />
          ))}
        </span>
        {BOX_MODES.map((m) => (
          <span key={m} data-box-mode={m} aria-pressed={m === mode}>
            <Chip
              on={m === mode}
              title={strings.t(MODE_LABEL[m])}
              onClick={() => set("mode", m)}
              testId={`ft-mode-${m}`}
            >
              {strings.t(MODE_LABEL[m])}
            </Chip>
          </span>
        ))}
        <NumField
          label={strings.t(M.shearLabel)}
          title={strings.t(M.shear)}
          value={0}
          unit="°"
          min={-85}
          max={85}
          onCommit={
            box
              ? (deg) =>
                  void shearSelectionBy(
                    client,
                    box,
                    originPointOf(box, shared.origin),
                    deg,
                  ).catch(() => {})
              : null
          }
          testId="ft-shear"
        />
      </span>
    </>
  );
}

// ── text ───────────────────────────────────────────────────────────

const JUSTIFY: ReadonlyArray<readonly [string, string, string]> = [
  ["LeftAlign", "ui-align-left", M.alignLeft],
  ["CenterAlign", "ui-align-center", M.alignCenter],
  ["RightAlign", "ui-align-right", M.alignRight],
  ["LeftJustified", "ui-align-justify", M.justify],
];

/** The paragraph style of the text selection, chosen from the document's
 *  styles. Shared with the Direct Layout bar. */
export function ParagraphStyleSelect() {
  const strings = useStrings();
  const field = useObjectProperty({
    path: "appliedParagraphStyle",
    scope: "content",
  });
  const rows = useStyleRows("paragraphStyles");
  return (
    <PropertySelect
      title={strings.t(M.paragraphStyle)}
      field={field}
      width={150}
      testId="paragraph-style"
      options={rows.map((r) => [r.selfId, cleanStyleName(r.name)])}
    />
  );
}

export function CharacterStyleSelect() {
  const strings = useStrings();
  // At a caret the style is held for the text typed there, the same
  // held style the Character styles panel shows (Direct Layout 16.02).
  const field = useCharacterStyleProperty();
  const rows = useStyleRows("characterStyles");
  return (
    <PropertySelect
      title={strings.t(M.characterStyle)}
      field={field}
      width={130}
      testId="character-style"
      options={rows.map((r) => [r.selfId, cleanStyleName(r.name)])}
    />
  );
}

export function FontFamilySelect() {
  const strings = useStrings();
  const field = useObjectProperty({
    path: "characterFontFamily",
    scope: "content",
  });
  const fonts = useCollection<FontSummary>("fonts") ?? [];
  return (
    <PropertySelect
      title={strings.t(M.fontFamily)}
      field={field}
      width={150}
      testId="font-family"
      options={fonts.map((f) => [f.family, f.family])}
    />
  );
}

/** Left, centre, right, justified. */
export function JustificationButtons() {
  const strings = useStrings();
  const justify = useObjectProperty({
    path: "paragraphJustification",
    scope: "content",
  });
  const current =
    typeof justify.state === "object" && justify.state.state === "value"
      ? String(justify.state.value)
      : null;
  return (
    <>
      {JUSTIFY.map(([value, icon, title]) => (
        <ToolPill
          key={value}
          icon={icon}
          title={strings.t(title)}
          on={current === value}
          disabled={!justify.commit}
          onClick={() => void justify.commit?.(value)}
          testId={`justify-${value}`}
        />
      ))}
    </>
  );
}

function TextControls() {
  const strings = useStrings();
  const size = useObjectProperty({
    path: "characterFontSize",
    scope: "content",
  });
  const leading = useObjectProperty({
    path: "characterLeading",
    scope: "content",
  });
  return (
    <>
      <ParagraphStyleSelect />
      <CharacterStyleSelect />
      <Sep />
      <FontFamilySelect />
      <PropertyNum
        label={strings.t(M.sizeLabel)}
        title={strings.t(M.fontSize)}
        field={size}
        unit="pt"
        min={0.1}
        step={0.5}
        testId="font-size"
      />
      <PropertyNum
        label={strings.t(M.leadLabel)}
        title={strings.t(M.leading)}
        field={leading}
        unit="pt"
        min={0}
        step={0.5}
        testId="leading"
        placeholder={strings.t(M.auto)}
      />
      <Sep />
      <JustificationButtons />
      <Sep />
      <MoreChip target="text" />
    </>
  );
}
