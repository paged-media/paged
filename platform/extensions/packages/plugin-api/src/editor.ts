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

// The hand-written editor contract (M1.1(a), decision 2026-06-06).
//
// Until this pass, these types were re-exports from the private
// editor's @paged-media/shell — unpublishable. Now plugin-api OWNS
// them, and drift fails the editor's typecheck, not a third party's
// build.
//
// Two kinds of types live here, with different fidelity rules:
//  · CONTRIBUTION shapes (ToolContribution, PanelContribution, …)
//    have ONE definition, this one: the editor's shell registries use
//    them as is or extend them with editor-only optional fields
//    (editor ADR 226), and assert next to each extension that a
//    contract-authored contribution still registers unchanged. Nothing
//    flows back: an editor-only field joins this file only with API
//    review.
//  · HANDLE shapes (PagedEditor, PagedClient, registries) are
//    deliberately NARROW — the contract names only what the SDK and
//    real bundles use; the editor's richer reality stays assignable
//    TO the contract (extra members are invisible, not promised),
//    asserted in the editor's apps/canvas/src/plugin-api-compat.ts.
//    Widening a handle type here is an API addition and gets the
//    same review as any other surface change.

import type { DocumentKindRegistry } from "./host-files.js";
import type {
  ViewPdfOptions,
  ViewPdfWriter,
  ViewSurface,
  ViewSurfaceOptions,
} from "./view-surface.js";
import type { ComponentType } from "react";

import type {
  EditContextContribution,
  ObjectTypeContribution,
  SceneImage,
  SceneImageTile,
} from "./host.js";
import type { PictureInfo } from "./picture-formats.js";
import type {
  CollectionName,
  ContentSelection,
  DocumentMeta,
  ElementGeometryItem,
  ElementId,
  MainToWorkerKind,
  Mutation,
  PageId,
  PathAnchorsResult,
  ProviderTileWire,
  ResourceTilesNeededWire,
  SceneLayer,
  SelectionMode,
  WorkerToMain,
} from "./wire.js";

/** C-6 (I-06) — the editor-channel claim shape (the v44
 *  `claimImageResource` payload, named for the `PagedEditor.images`
 *  member). The SDK adapter derives it from
 *  `ImageResourceClaimOptions` + the bundle-supplied revision. */
export interface ImageResourceClaim {
  imageId: string;
  levels: number;
  tileSize: number;
  baseWidth: number;
  baseHeight: number;
  revision: number;
}

/** C-6 — the worker's tile-miss notification, as the editor channel
 *  surfaces it (the v44 `resourceTilesNeeded` payload). */
export type ResourceTilesNeeded = ResourceTilesNeededWire;

// ---------------------------------------------------------------- base

export interface Disposable {
  dispose(): void;
}

export type DockEdge = "left" | "right" | "top" | "bottom" | "center";

/** Enablement/visibility predicate. The string DSL form is inert
 *  until the host grows an evaluator; the function form receives the
 *  live editor handle. */
export type VisibilityPredicate = string | ((state: unknown) => boolean);

// -------------------------------------------------------------- cursors

export type CssCursorToken =
  | "default"
  | "crosshair"
  | "grab"
  | "grabbing"
  | "move"
  | "text"
  | "pointer"
  | "not-allowed"
  | "copy"
  | "cell"
  | "zoom-in"
  | "zoom-out"
  | "nwse-resize"
  | "nesw-resize"
  | "ew-resize"
  | "ns-resize";

export type CursorSpec =
  | { kind: "css"; token: CssCursorToken }
  | { kind: "svg"; src: string; hotspot: { x: number; y: number } };

// ------------------------------------------------------------- gestures

/** Why a handler is being deactivated: a real tool change ("switch")
 *  commits/cancels in-flight state; a spring-load push/pop
 *  ("suspend") must keep it. */
export type DeactivateReason = "switch" | "suspend";

/** Why a handler is being activated (extensions ADR 1117): the user took
 *  the tool in hand ("pick"), or had it in hand when another document came
 *  on screen ("document"). A handler that writes into the document when it
 *  is picked (a grid it needs) must not do so for a "document". */
export type ActivateReason = "pick" | "document";

/** A pointer event on the canvas overlay, already page-resolved and
 *  camera-inverted by the host — handlers never touch camera math.
 *  Coordinates are document points (pt). */
export interface CanvasPointerEvent {
  /** Page the pointer is over, or null on the pasteboard. */
  pageId: string | null;
  /** Page-local point in pt. null off-page. */
  pagePoint: [number, number] | null;
  /** Page-independent document point in pt. */
  docPoint: [number, number];
  modifiers: { shift: boolean; alt: boolean; cmd: boolean; ctrl: boolean };
  /** Largest pointer delta this gesture, CSS px — click-vs-drag. */
  maxDelta: number;
  /** Mouse button (0 = primary). */
  button: number;
  /** Underlying DOM target — handlers may read `data-*` hooks. */
  target: unknown;
  /**
   * Pointer-Events normalized pressure, 0..1 (B-08). Browser
   * semantics are preserved verbatim: a pen reports its physical
   * pressure; a mouse reports `0` with no button and `0.5` while a
   * button is held; touch reports `0`/`0.5` likewise. The host reads
   * `PointerEvent.pressure` straight through, so a stylus drives
   * variable-width strokes (§13.12, Tier B) once the renderer can
   * consume a pressure profile. Defaults to `0.5` on synthetic
   * events that omit it.
   */
  pressure: number;
  /** Pen tilt around the X axis, −90..90 deg (Pointer Events). `0`
   *  for mouse/touch and pens without tilt support. */
  tiltX: number;
  /** Pen tilt around the Y axis, −90..90 deg (Pointer Events). `0`
   *  for mouse/touch and pens without tilt support. */
  tiltY: number;
  /** Originating device class (Pointer Events `pointerType`). Lets a
   *  tool branch stylus-only behaviour. Defaults to `"mouse"`. */
  pointerType: "mouse" | "pen" | "touch";
  /**
   * Extensions ADR 339 — the handle this pointer is over, answered by the
   * HOST from the bundle's live handle sets (`host.overlay.handles`): the
   * set's id and the handle's id. Absent when the pointer is over none, on
   * a host without the door (`supports("overlay.handles@1")` false), and
   * on events of tools that are not the bundle's own. On a press it is the
   * handle pressed; on a move or release, the one under the pointer now.
   */
  hitHandle?: { set: string; id: string };
}

/** Ephemeral overlay primitive published during a gesture. Kept
 *  opaque so the contract is stable across host overlay growth. */
export type OverlayPrimitive = Record<string, unknown>;

export interface OverlayContext {
  setPreview(primitives: readonly OverlayPrimitive[]): void;
}

/** A modifier a gesture handler gives a meaning to, for the host's hint
 *  strip (extensions ADR 1109): the keys held together and what they do,
 *  in the user's language. `primary` is the platform's primary modifier —
 *  Cmd on macOS, Ctrl elsewhere — and `ctrl` the Control key itself. */
export interface ModifierHint {
  keys: ReadonlyArray<"shift" | "alt" | "primary" | "ctrl" | "space">;
  label: string;
}

/** The contract every tool's `gesture()` factory returns. Mutate only
 *  through `paged.client` / the document surface — never by reaching
 *  into model state. */
export interface GestureHandler {
  /** The tool is in hand. `reason` is absent on a host that holds one
   *  document, which activates for a pick alone. */
  onActivate(paged: PagedEditor, reason?: ActivateReason): void;
  onDeactivate(reason: DeactivateReason): void;
  onPointerDown(e: CanvasPointerEvent): void;
  onPointerMove(e: CanvasPointerEvent): void;
  onPointerUp(e: CanvasPointerEvent): void;
  onKey?(e: KeyboardEvent): void;
  cursorAt?(e: CanvasPointerEvent): CursorSpec | undefined;
  renderOverlay?(ctx: OverlayContext): void;
  /** What the modifiers do while this handler's tool is in hand: the
   *  host names them in its hint strip for the tool's first uses (and
   *  always, when the user asks), and lights the ones held (extensions
   *  ADR 1109). Static; absent, the host says nothing for the tool. */
  modifierHints?: readonly ModifierHint[];
  /**
   * Extensions ADR 348, amendment 2 (Direct Layout C1) — what to do NOW,
   * for the phase the gesture is in: the host's status area shows the
   * answer ("Click a frame or draw one · Esc to cancel" while a story is
   * loaded; "Drag to size · Shift keeps proportions" while dragging).
   * Asked again whenever the phase or the held modifiers change; keep it
   * cheap and free of side effects. Absent, or an empty answer: the host
   * shows `modifierHints` as before.
   */
  hints?(state: GestureHintState): readonly GestureHint[];
  /** Does the handler hold something no document has yet while no button is
   *  down (a path between two clicks)? Escape then reaches `onKey` as its
   *  cancel, and the person is asked before the window closes. Absent: never. */
  busy?(): boolean;
  /** Put what the handler holds into the document, as Enter would. The host
   *  calls it before the document is saved, closed or replaced. Rejects with
   *  the reason and goes on holding it when it cannot go in. What is too
   *  little to be an object (one point) may stay held. */
  finish?(): Promise<void>;
}

/** The phase of a gesture a {@link GestureHandler.hints} answer is for:
 *  the tool is in hand and nothing is pressed (`idle`), the pointer is
 *  over something the tool acts on (`hover`), pressed but not yet moved
 *  past the drag threshold (`pressed`), dragging (`dragging`), or the
 *  tool holds something to place (`loaded`: a story, a picture). */
export type GesturePhase = "idle" | "hover" | "pressed" | "dragging" | "loaded";

/** What a {@link GestureHandler.hints} call is told. */
export interface GestureHintState {
  phase: GesturePhase;
  /** The modifiers held now, in {@link ModifierHint}'s vocabulary. */
  modifiers: ReadonlyArray<ModifierHint["keys"][number]>;
}

/** One instruction of a {@link GestureHandler.hints} answer, in the
 *  user's language: what a click, drag or key does in this phase, and the
 *  keys it names (the host lights the held ones). */
export interface GestureHint {
  label: string;
  keys?: ModifierHint["keys"];
}

// ---------------------------------------------------------------- tools

export type ToolId = string;
export type ToolGroupId = string;
export type ToolSectionId = "selection" | "drawType" | "transform" | "modNav";

/** A tool option value: what the tool-settings store holds per key. */
export type ToolOptionValue = number | boolean | string;

/**
 * Extensions ADR 348, amendment 2 (Direct Layout C1) — show a field only
 * while another option has one of these values (the star inset while the
 * polygon tool draws stars). Declarative, so a host can evaluate it
 * without calling into the bundle.
 */
export interface ToolOptionCondition {
  key: string;
  is: ToolOptionValue | readonly ToolOptionValue[];
}

/** A named set of option values offered beside a field ("A4", "Hairline"):
 *  choosing it writes every key it names, the field's own included. */
export interface ToolOptionPreset {
  label: string;
  values: Readonly<Record<string, ToolOptionValue>>;
}

/** What every {@link ToolOptionField} may carry besides its kind
 *  (extensions ADR 348, amendment 2). */
export interface ToolOptionFieldBase {
  key: string;
  label: string;
  /** Shown only while the condition holds. Absent: always shown. */
  when?: ToolOptionCondition;
  /** A value the TOOL writes and the bar only shows (the measure tool's
   *  distance, the page the page tool is over): never edited by the user. */
  readout?: boolean;
  /** Named values offered beside the field. */
  preset?: readonly ToolOptionPreset[];
}

/** Each kind's `default` is the value the tool reads while the store
 *  holds none: the popover and the bar show it until one is set
 *  (extensions ADR 348, amendment 7). Absent: a number shows its minimum
 *  (0 without one), a toggle off, a select its first option. */
export type ToolOptionField =
  | (ToolOptionFieldBase & {
      kind: "number";
      min?: number;
      max?: number;
      step?: number;
      unit?: string;
      default?: number;
    })
  | (ToolOptionFieldBase & { kind: "toggle"; default?: boolean })
  | (ToolOptionFieldBase & {
      kind: "select";
      options: Array<{ value: string; label: string }>;
      default?: string;
    });

export interface ToolOptionsSpec {
  toolId: string;
  fields: ToolOptionField[];
}

export interface ToolContribution {
  /** Stable id, `<namespace>.<tool>` — namespace-checked at register. */
  id: ToolId;
  title: string;
  icon: string;
  /**
   * Extensions ADR 348, amendment 5 (Direct Layout MC) — the tool's own
   * glyph, from the bundle's icon set: the inner markup of a 24×24
   * viewBox, line strokes in currentColor, no script, foreignObject or
   * event handlers (the host sanitizes it, as `PanelContribution.iconSvg`).
   * The rail, its family cards and All tools draw it in place of `icon`,
   * which stays the host glyph other surfaces (the palette) show, so a
   * module's tools need no glyph in the host's first load.
   */
  iconSvg?: string;
  /** Single-key shortcut (`"p"`, `"shift+c"`). Wire it through the
   *  SDK's `contributeTool` so the activation command + guard exist. */
  shortcut?: string;
  /** Flyout group — one rail slot; shared group = shared flyout. */
  group: ToolGroupId;
  section: ToolSectionId;
  order?: number;
  /** Slot position hint within the section (B-14): the rail orders
   *  slots by the minimum slotOrder across a group's members; absent
   *  = first-seen registration order (late bundles trail). */
  slotOrder?: number;
  isGroupDefault?: boolean;
  cursor?: CursorSpec;
  /** Handler factory the host mounts when the tool activates. Absent
   *  = rail data only (inert). */
  gesture?: () => GestureHandler;
  options?: ToolOptionsSpec;
  when?: VisibilityPredicate;
  /**
   * Extensions ADR 339 — the tool reads Cmd/Ctrl as a GESTURE modifier
   * (a transform box's distort and shear), so holding Cmd while it is in
   * hand does not spring-load Direct Selection, as it does for other
   * tools. Absent = the host's spring-load applies.
   */
  cmdIsModifier?: boolean;
  /**
   * Extensions ADR 348, amendment 2 (Direct Layout C1) — the FAMILY the
   * tool's rail slot stands for, as its card names it ("Frame tools").
   * The tools of one `group` are one family; the first member that names
   * it wins. Absent: the host names the family after its default tool.
   * Amendment 3 (CB-2c): a family may hold several groups (the brief's
   * "Core · Selection" holds the Selection, Direct Selection and Page
   * slots); the rail shows them together, under one name and one card,
   * and each group keeps its own slot.
   */
  family?: string;
  /** A sub-section of the family card the tool is listed under ("Frames",
   *  "Shapes"). Absent: the card's unnamed first section. */
  subsection?: string;
  /** One sentence the family card and the tooltip show: what the tool
   *  does, in the user's terms ("Drag to draw a frame; click to type its
   *  size"). The title names the tool; this says what a drag does. */
  hint?: string;
  /**
   * Extensions ADR 348, amendment 3 (Direct Layout CB-2c) — the note the
   * FAMILY card ends with: what the family's modifiers do, across its
   * tools ("Alt-click a page to insert after it. Alt-drag an artboard to
   * duplicate it."). The first member of the family that names it wins.
   * Absent: the card has no note.
   */
  familyHint?: string;
  /**
   * Extensions ADR 348, amendment 9 — why the tool cannot be used on this
   * device, in a few words ("Needs WebGPU"). The rail and its cards show the
   * tool disabled with them, and the host derives no command and no key for
   * it. A bundle that learns this later takes the tool back and contributes
   * it again. Absent: the tool can be used.
   */
  unavailable?: string;
}

// --------------------------------------------------------------- panels

export interface PanelApi {
  id: string;
  /** Whether the panel may take the keyboard as it opens: the editor is the
   *  page, or the focus is in the editor already. An embedded editor leaves
   *  it with its host's page until it is used. Absent: an older host, whose
   *  panels wait to be focused. */
  mayTakeFocus?(): boolean;
}

export interface PanelProps {
  /** The live editor handle (cast to `PagedEditor`). */
  paged: unknown;
  api: PanelApi;
}

export interface PanelContribution {
  id: string;
  title: string;
  component: ComponentType<PanelProps>;
  defaultDock?: DockEdge;
  defaultGroup?: string;
  icon?: string;
  /** K-8 — opt into the editor's PANEL RAIL: hosts that support the
   *  rail door render a launcher item for this panel after the
   *  built-ins. Off by default (the Window menu + palette remain the
   *  baseline discovery surfaces). */
  rail?: boolean;
  /** K-8 — a self-contained SVG glyph (the inner markup of a 24×24
   *  viewBox, currentColor strokes/fills, no script/foreignObject/event
   *  handlers — the host SANITIZES before rendering). Used when `icon`
   *  names no host glyph; the honest fallback stays the iconless tab. */
  iconSvg?: string;
  when?: VisibilityPredicate;
  closable?: boolean;
  movable?: boolean;
  /** Provenance — the display name of the OWNING BUNDLE (e.g.
   *  "paged.draw"), stamped by the HOST at registration time from the
   *  bundle's manifest. Plugins never set this themselves; any value a
   *  bundle passes is overwritten by the host adapter. Additive: older
   *  editors simply ignore it. */
  source?: string;
  /** Other names a search finds the panel by, in English: its former
   *  titles after a rename (Direct Layout PN-2, "Review" for "Word changes
   *  and comments"). The host carries them as keywords of the panel's show
   *  command, so the command palette and the panel picker find the panel
   *  by them. Additive: older editors ignore it. */
  aliases?: readonly string[];
  /** Extensions ADR 1116 (Direct Layout C3) — the edit-context types this
   *  panel serves. Entering one opens it, shown where the user already has
   *  it (a pinned tab is revealed, never duplicated), else as a temporary
   *  tab in its {@link home}; leaving closes a temporary tab the user did
   *  not pin. Absent ⇒ no context opens it. */
  contexts?: readonly string[];
  /** Extensions ADR 1116 — where the panel lives when the host opens it:
   *  a place the HOST owns and arranges (ADR 023/024), named by its role,
   *  never by a host panel or group id. Absent ⇒ `defaultDock` decides. */
  home?: PanelHome;
  /** Extensions ADR 1116 — among the panels a context opens at once, the
   *  one with the highest priority is shown; the others open behind it.
   *  Absent ⇒ 0. */
  priority?: number;
  /** Extensions ADR 1116 — the narrowest width the panel is usable at, in
   *  CSS px. A host that sizes its docks widens the dock that shows the
   *  panel to it where the window has room; it never narrows a dock for
   *  it. Absent ⇒ any width. */
  minWidth?: number;
}

/** Extensions ADR 1116 — the host-owned homes of a panel
 *  ({@link PanelContribution.home}): `pages` (pages and masters),
 *  `structure` (layers and stories), `styles` (styles and libraries),
 *  `properties` (the selection's own settings), `paint` (swatches, colour
 *  and stroke) and `output` (checks, links and data). */
export type PanelHome =
  "pages" | "structure" | "styles" | "properties" | "paint" | "output";

// ------------------------------------------------------------- overlays

export interface OverlayPageRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OverlayProps {
  paged: unknown;
  /** Camera snapshot at the current frame. `rotation` (radians, clockwise
   *  on screen; absent = 0) is the view's Rotate View turn: the host draws
   *  overlays under `scale · R(rotation) · doc + (tx, ty)` already, so only
   *  an overlay placing screen-space HTML needs it. */
  camera: { scale: number; tx: number; ty: number; rotation?: number };
  /** Page rectangles in document space, in page-id order. */
  pageRects: ReadonlyMap<PageId, OverlayPageRect>;
}

export interface OverlayContribution {
  id: string;
  render: ComponentType<OverlayProps>;
  /** Z-order; higher renders on top. Default 100. */
  z?: number;
  when?: VisibilityPredicate;
}

// ------------------------------------------------------- frame surface

/**
 * A FRAME SURFACE (extensions ADR 334): a live editing surface a bundle
 * renders over one of its frames while its edit context is active. The
 * host positions it exactly over the frame's content box and keeps it
 * there through pan, zoom and the frame's own transform; inside it, one
 * CSS pixel is one point of frame content. Because it is DOM on the main
 * thread, the bundle gets native input (pointer capture, hover, right
 * click, a real caret and IME through its own text field; a wheel it does
 * not stop goes on to the canvas) with no round
 * trip to the render worker, and it paints opaque over the frame's page
 * content until the context ends.
 *
 * `contextType` names an edit context this same bundle registered; the
 * surface borrows that context's declaration and lifetime (it mounts when
 * the context is entered on a frame and unmounts when the context exits).
 */
export interface FrameSurfaceContribution {
  contextType: string;
  render: ComponentType<FrameSurfaceProps>;
  /** An optional BAR the host shows with the surface: a floating card in
   *  screen space, upright and unscaled whatever the zoom or the frame's
   *  rotation, attached above the frame (below it when there is no room).
   *  A spreadsheet's formula bar, a text editor's toolbar. It gets the same
   *  props as the surface; its form fields own their keys. */
  bar?: ComponentType<FrameSurfaceProps>;
}

/** What the host hands a {@link FrameSurfaceContribution}'s component. */
export interface FrameSurfaceProps {
  /** The frame the context was entered on. */
  elementId: string;
  /** The content box, pt (the component's own CSS size). */
  widthPt: number;
  heightPt: number;
  /** Screen pixels per point at the current zoom, before the device pixel
   *  ratio. A canvas backing store sized `pt * pxPerPt * devicePixelRatio`
   *  stays crisp at any zoom. */
  pxPerPt: number;
  /** `"frame"` over the frame on the page; `"fullscreen"` filling the
   *  editor's work area (only when the host supports it). */
  presentation: "frame" | "fullscreen";
  /** The frame's content box, pt, in either presentation: full screen
   *  shows more than the frame, and a surface may mark the part that
   *  lands on the page. */
  frameBoxPt: { widthPt: number; heightPt: number };
  /** A client (viewport) position mapped into content points, or null when
   *  it falls outside the content box. Honours rotation and skew, which a
   *  bounding rect does not. */
  toContentPt(clientX: number, clientY: number): [number, number] | null;
  /** Ask for a presentation; the host may refuse (it then keeps the
   *  current one). Probe `supports("editContext.frameSurface.fullscreen@1")`. */
  requestPresentation(presentation: "frame" | "fullscreen"): void;
  /** Leave the edit context: `commit: true` runs its `onCommit` first (a
   *  ✓ button, a click outside), `false` its `onCancel` (Esc). */
  exit(opts: { commit: boolean }): void;
}

// --------------------------------------------- commands + keybindings

export interface CommandContribution {
  id: string;
  title: string;
  category?: string;
  icon?: string;
  handler: (paged: unknown, payload?: unknown) => unknown | Promise<unknown>;
  when?: VisibilityPredicate;
  /**
   * Extensions ADR 348, amendment 5 (Direct Layout 08.11) — whether the
   * command applies now and, when not, why, in the user's words: the menus
   * keep the row and grey it with the reason, the palette lists it with
   * the reason, and an invocation that does not apply runs nothing. Asked
   * with the editor handle, as `when` is, whenever a menu or the palette
   * draws the command: answer synchronously from what the bundle already
   * knows (its own record of the selection). Absent: the command applies
   * whenever its `when` holds.
   */
  applicability?: (state: unknown) => CommandApplicability;
  /**
   * Extensions ADR 348, amendment 8 — for an {@link applicability} that
   * learns its answer after the selection changes (what a frame's placed
   * file is, read from the document): the bundle calls the listener when
   * the answer changed, and the menus and the palette ask again. A menu
   * whose rows all stopped applying leaves the bar. Absent: the answer
   * changes only with what the host redraws on anyway (the selection, the
   * edit context, the document).
   */
  onDidChangeApplicability?: (listener: () => void) => Disposable;
}

/** Where a command stands (extensions ADR 348, amendment 5): `here` it
 *  applies; `elsewhere` it applies, but not in the context the user is in;
 *  `disabled` nothing it could act on is there; `absent` it does not exist
 *  in this build or profile. */
export type CommandApplicabilityState =
  "here" | "elsewhere" | "absent" | "disabled";

/** A command's {@link CommandContribution.applicability}: its state and,
 *  when it is not `here`, the reason the host shows. */
export interface CommandApplicability {
  state: CommandApplicabilityState;
  reason?: string;
}

export interface KeybindingContribution {
  /** Lowercased combo: `"cmd+shift+h"`, `"p"`, `"escape"`. */
  key: string;
  command: string;
  when?: VisibilityPredicate;
  /**
   * Extensions ADR 348 (C2) — bind the key only while an edit context is
   * active: one this same bundle registered, or the document context the
   * bundle holds (`host.shell.setDocumentContext`). A scoped binding
   * outranks the host's own binding on the same key AND the host's text
   * input while its context is active: inside a Word document Cmd+B is
   * bold, not the host's chord, and Tab is a list level, not a tab
   * character. Outside the context the binding does not exist.
   *
   * The host keeps a small reserved set nobody may scope over: Cmd+S,
   * Cmd+P, Cmd+\ and Cmd+Shift+P (save, print, the chrome toggle, the
   * command palette). Registering a scoped binding on one of them throws.
   * Probe `supports("contribute.keybinding.scope@1")`.
   */
  scope?: { editContext: string };
}

// --------------------------------------------- control bar + status bar

/**
 * Extensions ADR 348 (C1) — a CONTROL-BAR GROUP: a bundle's segment in
 * the host's control bar (the row above the canvas that is about the
 * selection), shown while its edit context is active. Word's Home tab is
 * the case that forced it: inside a Word document the bar shows the
 * document's styles, the font, B/I/U and the paragraph buttons, the way
 * the frame-level context segment shows the context's tools.
 *
 * `scope.editContext` names an edit context this same bundle registered
 * (the group borrows its declaration, like a frame surface), or the
 * document context the bundle holds. Groups render in `order`, after the
 * host's own context segment.
 *
 * Since amendment 2 (Direct Layout C1) a group may also say how it yields
 * when the bar is short ({@link ControlGroupLayout}); the host lays it out
 * as one {@link ControlContribution} of type `custom` in a group of its
 * own, so a group written against the first version keeps working.
 */
export interface ControlBarGroupContribution extends ControlGroupLayout {
  /** `<namespace>.<group>`, namespace-checked at register. */
  id: string;
  /** A short label the host may show before the group (Word's tab name
   *  becomes a group label: "Home"). */
  title?: string;
  scope: { editContext: string };
  /** Lower comes first. Default 100. */
  order?: number;
  render: ComponentType<ControlBarGroupProps>;
}

/** What the host hands a {@link ControlBarGroupContribution}'s component. */
export interface ControlBarGroupProps {
  /** The context the group is shown for. */
  editContext: string;
  /** The group is drawn in its compact form (amendment 2): the bar is
   *  short, and the group said it has one (`compact`). Absent: full. */
  compact?: boolean;
}

// ------------------------------------------ control-bar controls (C1)

/**
 * Extensions ADR 348, amendment 2 (Direct Layout C1) — how a group of the
 * control bar yields when the bar is short. The host fills the bar in a
 * stable order and, when the controls do not fit, first draws groups in
 * their compact form, then moves whole groups into More (lowest priority
 * first, the rightmost of equals first), keeping a route to every control
 * it displaces. It never rearranges while a pointer is down, a value is
 * being typed or a picker is open.
 */
export interface ControlGroupLayout {
  /** Higher stays on the bar longer. 0–100; default 50. */
  priority?: number;
  /** Where the group goes when it no longer fits: into More (`"more"`, the
   *  default), onto the bar as a labelled entry that opens the group
   *  (`"label"`), or nowhere (`"never"`: an urgent warning, a readout the
   *  user must see). */
  collapse?: "more" | "label" | "never";
  /** The inspector section the group's ↗ opens: the full set of what the
   *  group shows a few of. Absent: no ↗. */
  detail?: ControlExpandedSurface;
  /** The group's compact form: the controls it moves into More first (its
   *  optional samples and secondary readouts), and for a group the host
   *  cannot measure (a `custom` control) the width it then needs, in CSS
   *  px. Absent: the group has no compact form. */
  compact?: { hides?: readonly string[]; minWidth?: number };
}

/** Where a control or group opens in full: a panel, and the section of it
 *  (the inspector's "Transform", Character's "OpenType"). */
export interface ControlExpandedSurface {
  panel: string;
  section?: string;
}

/**
 * The kind of a {@link ControlContribution}, which decides what the host
 * draws for a control without a `render`:
 *
 * - `number`, `length`, `angle`, `percent`: a numeric field (one grammar,
 *   expressions and relative entry, a scrubbed label) on `property`;
 * - `toggle`: a pressed/unpressed button on a boolean `property`, or a
 *   command's checked state;
 * - `select`: a list of the property's values;
 * - `swatch`: a colour chip on a colour `property`;
 * - `action`: a button that runs `command`;
 * - `readout`: a value the user reads and never edits;
 * - `custom`: the contribution's own `render` draws it (a curve, a mask,
 *   a range).
 */
export type ControlType =
  | "number"
  | "length"
  | "angle"
  | "percent"
  | "toggle"
  | "select"
  | "swatch"
  | "action"
  | "readout"
  | "custom";

/**
 * How a control's value is shown and typed: in the document's unit (a
 * geometry length, ADR 245), always in points (a type size), in the
 * control's own fixed unit (°, %), or without a unit.
 */
export type ControlUnitPolicy = "document" | "points" | "fixed" | "none";

/** What {@link ControlContribution.availability} is asked about. */
export interface ControlAvailabilityState {
  /** The bar's contexts now, most specific first. */
  contexts: readonly string[];
  /** The page items selected (0 for a text selection or none). */
  selectionCount: number;
  /** The active edit context's type, or null. */
  editContext: string | null;
}

/** A control is available, or says why not: an unavailable control stays
 *  visible with the reason as its description, never silently gone. */
export type ControlAvailability =
  { available: true } | { available: false; reason: string };

/**
 * Extensions ADR 348, amendment 2 (Direct Layout C1) — one CONTROL of the
 * host's control bar: a field, toggle or action with a stable identity
 * the host can allocate, move into More, pin, reorder and find by search.
 * The bar is the host's: a control declares what it is and where it
 * applies, and the host decides where it goes.
 *
 * A control reads and writes through ONE canonical door, `property` (an
 * object-model path, written through the same operation as the
 * inspector's field, so the two share one draft) or `command` (a command
 * id); a `custom` control draws itself with `render` and may name either
 * for search and permissions. A control that fails to render disables
 * only itself: the host keeps the document and offers "Reload controls".
 */
export interface ControlContribution {
  /** `<namespace>.<control>`, namespace-checked at register. */
  id: string;
  /** The short label over the field ("Leading"), in the user's language. */
  label: string;
  /** A glyph for compact and icon-only forms. */
  icon?: string;
  /**
   * Where the control applies: the bundle's own edit-context types, or
   * the host's layout contexts — `paged.layout.document` (nothing
   * selected), `paged.layout.object` (page items), `paged.layout.text` (a
   * caret or range), `paged.layout.cell` (a table cell),
   * `paged.layout.loaded` (a story or picture held for placing),
   * `paged.layout.locked` (a locked selection) and
   * `paged.layout.tool:<tool id>` (a tool in hand).
   */
  contexts: readonly string[];
  /** The group it belongs to ({@link ControlGroupContribution}'s id, the
   *  bundle's or the host's). A group nobody registered is the control's
   *  own, labelled with its label. */
  group: string;
  /** The object-model path it edits (`characterLeading`). */
  property?: string;
  /** The command it runs (`paged.object.group`). */
  command?: string;
  type: ControlType;
  /** Default `"document"` for a length, `"fixed"` for an angle or a
   *  percent, `"none"` otherwise. */
  unitPolicy?: ControlUnitPolicy;
  /** Whether it can act now, and why not. Asked on every selection
   *  change; keep it cheap. Absent: always available. */
  availability?(state: ControlAvailabilityState): ControlAvailability;
  /** The narrowest width, in CSS px, at which the control is still useful.
   *  The host widens it for a longer label. */
  minWidth?: number;
  /** Higher stays on the bar longer, within and across groups. 0–100,
   *  default 50. `0` offers the control in More, search and Customize
   *  without placing it on the bar until the user pins it. */
  priority?: number;
  /** Where the control opens in full (its inspector field). */
  expandedSurface?: ControlExpandedSurface;
  /** More words search finds it by ("1/2", "fraction"), in the user's
   *  language. */
  aliases?: readonly string[];
  /** A specialised editor: required for `custom`, optional otherwise. */
  render?: ComponentType<ControlProps>;
}

/** What the host hands a {@link ControlContribution}'s `render`. */
export interface ControlProps {
  /** The context the control is shown for. */
  context: string;
  /** Where it is drawn: on the bar or in the More popover. The same
   *  control in either place is the same field, with the same draft. */
  placement: "bar" | "more";
  /** Its group is drawn in its compact form. */
  compact: boolean;
}

/**
 * Extensions ADR 348, amendment 2 (Direct Layout C1) — a labelled GROUP
 * of controls: the bar draws its controls together under their labels,
 * with ↗ when it names a `detail`, and moves it as a whole.
 */
export interface ControlGroupContribution extends ControlGroupLayout {
  /** `<namespace>.<group>`, namespace-checked at register. */
  id: string;
  /** The group's name, said for the group and shown in More and
   *  Customize ("Tracking and kerning"). */
  label: string;
  /** The contexts it applies in (as {@link ControlContribution.contexts}). */
  contexts: readonly string[];
  /** The default position among the context's groups: lower comes first.
   *  Default 100. The user's order wins. */
  order?: number;
}

/**
 * Extensions ADR 348 (C3) — a STATUS-BAR ITEM: a short readout in the
 * host's status bar under the canvas, shown while its edit context is
 * active (Word's page X of Y, the word count, the zoom). Same scope rule
 * as {@link ControlBarGroupContribution}. The host shows the status bar
 * only while some item applies.
 */
export interface StatusItemContribution {
  /** `<namespace>.<item>`, namespace-checked at register. */
  id: string;
  scope: { editContext: string };
  /** `"start"` (the default) packs left, `"end"` right. */
  align?: "start" | "end";
  /** Lower comes first within its side. Default 100. */
  order?: number;
  render: ComponentType<StatusItemProps>;
}

/** What the host hands a {@link StatusItemContribution}'s component. */
export interface StatusItemProps {
  editContext: string;
}

// ------------------------------------------------------- presentation

/**
 * Extensions ADR 345 (C1) — where a presentation is shown:
 *
 * - `"screen"`: one surface filling the editor's window, in the browser's
 *   full screen where it allows it (a slide show on one screen).
 * - `"window"`: one surface in a window of its own; the editor stays as it
 *   was.
 * - `"secondary"`: two surfaces. The CONSOLE fills the editor's window (a
 *   presenter view) and the AUDIENCE goes in a window of its own, placed
 *   on another screen when the browser's Window Management permission is
 *   granted. When the window cannot open (a blocked popup), the
 *   presentation is shown on `"screen"` with the console role alone, and
 *   `PresentResult.target` says so.
 */
export type PresentationTarget = "screen" | "window" | "secondary";

/** Which surface of a presentation a render call fills: `"show"` the one
 *  surface of a `screen` or `window` presentation, `"console"` and
 *  `"audience"` the two of a `secondary` one. */
export type PresentationRole = "show" | "console" | "audience";

/**
 * The message lane between the surfaces of one presentation: a
 * `BroadcastChannel` named for the presentation, one end per surface, so
 * a message posted by the console reaches the audience and back (a
 * surface never receives its own messages). Messages are structured
 * clones: plain data.
 */
export interface PresentationChannel {
  post(message: unknown): void;
  onMessage(handler: (message: unknown) => void): Disposable;
}

/** What the host hands a presentation's `render`. */
export interface PresentationContext {
  /** The presentation's id (the contribution's). */
  id: string;
  /** Where it is shown (`"screen"` after a refused secondary window). */
  target: PresentationTarget;
  role: PresentationRole;
  /** The options `host.shell.present` was called with, as given. */
  options: Readonly<Record<string, unknown>>;
  /** The window the surface's element lives in: the editor's, or the one
   *  the host opened. Listen for size changes here. */
  window: Window;
  channel: PresentationChannel;
  /** End the presentation (every surface of it). */
  exit(): void;
}

/**
 * Extensions ADR 345 (C1) — a PRESENTATION: a full-screen surface a bundle
 * draws into while it is shown (a slide show, a presenter view). The host
 * owns the screen, the window and the chrome: it hides the editor's
 * regions, gives the surface the whole window, and calls `render` once per
 * surface with an empty element. `render` mounts whatever it wants (DOM,
 * a canvas, WebGPU) and answers a cleanup the host calls when the
 * presentation ends. Rendering is DOM, not React, because a surface can
 * live in a window the bundle's React root does not reach.
 *
 * Keys pressed in a surface belong to it: the element is a key-owning
 * container (`role="dialog"`, focused when shown), so the editor's own
 * bindings leave plain keys alone, and a Cmd/Ctrl chord reaches the
 * editor only if the surface's handler lets it bubble.
 */
export interface PresentationContribution {
  /** `<namespace>.<presentation>`, namespace-checked at register. */
  id: string;
  title?: string;
  render(
    el: HTMLElement,
    ctx: PresentationContext,
  ): void | (() => void) | Disposable;
}

/** What `host.shell.present` asks for. */
export interface PresentRequest {
  /** One of THIS bundle's presentations. */
  id: string;
  target: PresentationTarget;
  /** Handed to `render` as `ctx.options`. */
  options?: Record<string, unknown>;
}

/** What `host.shell.present` answers. */
export interface PresentResult {
  presented: boolean;
  /** Where it is shown; `"screen"` after a `"secondary"` request whose
   *  window could not open. */
  target?: PresentationTarget;
  /** Why not (or why on another target), for the bundle's log. */
  reason?: string;
}

/** The presentation being shown. */
export interface PresentationState {
  id: string;
  target: PresentationTarget;
  options: Readonly<Record<string, unknown>>;
}

/**
 * Presentations (extensions ADR 345): the registry and the host's
 * presenter. One presentation is shown at a time; presenting another ends
 * the current one first.
 */
export interface PresentationRegistry {
  register(contribution: PresentationContribution): Disposable;
  present(request: PresentRequest): Promise<PresentResult>;
  exit(): Promise<void>;
  current(): PresentationState | null;
  onChange(handler: () => void): Disposable;
  /** False when the host can only present on its own window (no
   *  `window.open`): `supports("shell.present.secondary@1")`. */
  readonly secondary?: boolean;
}

// ------------------------------------------------------------- views

/**
 * Extensions ADR 345 (C5) — a module VIEW: a bundle's work surface that
 * replaces the document canvas while it is shown (a slide sorter, an
 * outline). The editor keeps everything else (menus, panels, the
 * document), keeps the canvas alive behind it, and gives the canvas back
 * when the view is closed. One view is shown at a time.
 */
export interface ViewContribution {
  /** `<namespace>.<view>`, namespace-checked at register. */
  id: string;
  title: string;
  render: ComponentType<ViewProps>;
}

/** What the host hands a {@link ViewContribution}'s component. */
export interface ViewProps {
  /** The view's id. */
  id: string;
  /** Give the canvas back (the same as `host.shell.showView(null)`). */
  close(): void;
}

/** Views (extensions ADR 345): the registry and which one is shown. */
export interface ViewRegistry {
  register(contribution: ViewContribution): Disposable;
  /** Show a registered view, or the canvas (`null`). False for an unknown
   *  id. */
  show(id: string | null): boolean;
  /** The view shown, or null while the canvas is. */
  active(): string | null;
  onChange(handler: () => void): Disposable;
}

// -------------------------------------------------------- sub-contexts

/**
 * Extensions ADR 349 (C6) — what a SUB-CONTEXT edits: a page's header or
 * footer, or a note, in place on the page (editor ADR 301). Word's
 * headers live on masters (engine ADR 1022): their story is an ordinary
 * story, so the text edits address `storyId` directly while the user
 * sees them on `pageId`.
 */
export type SubContextKind = "header" | "footer" | "note";

/** What a bundle asks the host to enter (`host.shell.enterSubContext`, or
 *  the answer of a {@link SubContextProviderContribution}). */
export interface SubContextSpec {
  kind: SubContextKind;
  /** The body page the user edits on. */
  pageId: PageId;
  /** The story the text edits address (a master frame's story). */
  storyId: string;
  /** The editable area on `pageId`, page-local points
   *  `[top, left, bottom, right]`: the host leaves it clear, dims the
   *  rest of the page, and puts its bar next to it. */
  bounds: [number, number, number, number];
  /** The master the story's frame is on, when it is a master's. */
  masterId?: string;
  /** The frame showing the story. */
  frameId?: string;
  /** The bar's label ("First Page Header -Section 2-"). Absent: the host
   *  names the kind. */
  label?: string;
  /** THIS bundle's command ids the host offers on the bar, in order
   *  (Different first page, Link to previous, Insert page number, …). */
  commands?: readonly string[];
  /** Where the caret starts, a UTF-8 byte offset into the story. Absent:
   *  its end. */
  offset?: number;
}

/** The sub-context the host shows, and whose it is. */
export interface SubContextState extends SubContextSpec {
  pluginId: string;
}

/** A double-click the host offers to the providers. */
export interface SubContextHit {
  /** The edit context the providers were asked for: the active one, else
   *  the document context. */
  editContext: string;
  pageId: PageId;
  /** Page-local points (origin = the page's top-left). */
  pagePoint: [number, number];
}

/**
 * A bundle's answer to "the user double-clicked this point of a page"
 * while its edit context `editContext` is active (or is the document
 * context): a sub-context to enter, or `null` to leave the double-click
 * to the host (a word selection in the body). The host asks before it
 * hit-tests, so `resolve` should answer from what the bundle already
 * knows (the page's master and its header and footer frames).
 */
export interface SubContextProviderContribution {
  editContext: string;
  resolve(
    hit: SubContextHit,
  ): SubContextSpec | null | Promise<SubContextSpec | null>;
}

// ------------------------------------------------------- margin bands

/**
 * Extensions ADR 349 amendment 1 (C5) — where a margin-band item is
 * anchored: a range of a story's text in CONTENT offsets (UTF-8 bytes,
 * one synthetic `"\n"` per paragraph boundary: what the caret,
 * `viewport.revealText` and `host.text.selection` count). An empty range
 * anchors at a point. `host.text.contentRange` converts the story
 * characters the engine's collections report.
 */
export interface MarginBandAnchor {
  storyId: string;
  start: number;
  end: number;
}

/** One balloon of a margin band: a tracked change or a comment thread. */
export interface MarginBandItem {
  /** Unique within its band; the host keys layout and measurement on it. */
  id: string;
  anchor: MarginBandAnchor;
  /** What the balloon is, for the host's a11y label and data attribute
   *  (`"insert"`, `"delete"`, `"format"`, `"paraProps"`, `"comment"`, …).
   *  Free text: the host draws every kind the same way. */
  kind?: string;
  /** A CSS colour for the leader line and the balloon's edge (Word draws
   *  each author in a colour of their own). */
  color?: string;
}

/** What the host hands a {@link MarginBandContribution}'s component, once
 *  per item. */
export interface MarginBalloonProps {
  item: MarginBandItem;
  editContext: string;
  /** The caret or the selection touches the item's anchor: Word's
   *  "current" balloon, drawn emphasised. */
  active: boolean;
}

/**
 * Extensions ADR 349 amendment 1 (C5) — a MARKUP MARGIN BAND: a column
 * beside each page holding balloons anchored to text ranges (Word's
 * tracked-change balloons and threaded comments), shown while the edit
 * context `scope` names is active (editor ADR 300). The host owns the
 * geometry: it places each balloon level with its anchor's first line,
 * pushes overlapping balloons down, draws a leader line from the anchor
 * and keeps them there as the view scrolls and zooms and as the text
 * reflows. The bundle owns the content: `render` draws one balloon (React
 * in the host realm, like a panel). `items` is read again after
 * `onDidChange` fires.
 */
export interface MarginBandContribution {
  /** `<namespace>.<band>`, namespace-checked at register. */
  id: string;
  scope: { editContext: string };
  /** The band's accessible name ("Markup"). */
  title?: string;
  /** The balloons' width in screen pixels. Default 240. */
  width?: number;
  /** Lower bands sit nearer the page. Default 100. */
  order?: number;
  items(): readonly MarginBandItem[];
  /** Subscribe to "the items changed". */
  onDidChange(listener: () => void): Disposable;
  render: ComponentType<MarginBalloonProps>;
}

/** Margin bands (extensions ADR 349 amendment 1, C5). */
export interface MarginBandRegistry {
  register(contribution: MarginBandContribution): Disposable;
}

/** Sub-contexts (extensions ADR 349): the providers and the one shown. */
export interface SubContextRegistry {
  register(
    pluginId: string,
    contribution: SubContextProviderContribution,
  ): Disposable;
  /** Ask the providers of `hit.editContext` in registration order; the
   *  first answer enters. Resolves the state entered, or `null`. */
  resolve(hit: SubContextHit): Promise<SubContextState | null>;
  /** Enter `spec` for `pluginId` (replacing the one shown). */
  enter(pluginId: string, spec: SubContextSpec): boolean;
  /** Leave the one shown; with `pluginId`, only when it is that bundle's.
   *  Answers whether one was left. */
  exit(pluginId?: string): boolean;
  current(): SubContextState | null;
  onChange(handler: () => void): Disposable;
}

// ----------------------------------------------- importers + exporters
// Document IO contributions (K-2 / S-06 ↔ plugin-image I-05). An IMPORTER
// claims file extensions / MIME types; when the host opens a matching file
// (File menu, drag-drop, or `host.shell.pickFile`) it routes the bytes to
// the importer's `import()` INSTEAD of the default IDML loader — so the
// plugin owns what the file becomes (load into its own engine, lower a
// range, …; it does NOT replace the document unless it chooses to). An
// EXPORTER claims an extension and produces bytes on demand (the export UI
// lists it). Both mirror the `command` contract: a namespaced id the
// manifest must list, with the rich object handed in at register time.

/** A file handed to an importer — bytes already read at the host boundary
 *  (the contract never leaks a DOM `File`, so a bundle stays environment-
 *  agnostic / isolate-ready). */
export interface ImportRequest {
  /** Original file name incl. extension (e.g. `"budget.xlsx"`). */
  name: string;
  /** The file's raw bytes. */
  bytes: Uint8Array;
  /** MIME type the host reported (may be `""` when the OS gave none). */
  mimeType: string;
  /** The host opened a new, empty document for this file because nothing
   *  was open (editor ADR 262): an importer that adds content rather than
   *  opening a document of its own places that content on it, so the file
   *  arrives on the page and not only in a panel. Absent or false: add as
   *  usual. An importer that opens its own document ignores it. */
  newDocument?: boolean;
  /** What the person asked for. `open`: the file as content of the document
   *  on screen, which the host opened for it where it could. `place`: the
   *  file into `target`, or into an item of its own. `replace`: in the
   *  place of what `target` holds; its position, size and crop stay. Absent:
   *  the caller said nothing, and the importer decides.
   *
   *  With an intent, resolving means the content IS in the document. An
   *  importer that could not put it there rejects, and leaves what
   *  `target` held as it was. */
  intent?: "open" | "place" | "replace";
  /** The item the file goes into (`place`, `replace`): never read it from
   *  the selection, which may have moved on. */
  target?: ElementId;
}

export interface ImporterContribution {
  /** Stable id, `<namespace>.<importer>` — namespace-checked at register. */
  id: string;
  /** Human label for the Open/Import UI (e.g. `"Spreadsheet"`). */
  title: string;
  /** Extensions this importer handles, leading dot, lowercased
   *  (`[".xlsx"]`). The host matches an opened file by extension first. */
  extensions: readonly string[];
  /** MIME types this importer also matches (optional; feeds the file
   *  picker's `accept` and a secondary match when the extension is
   *  ambiguous). */
  mimeTypes?: readonly string[];
  /** Handle an opened file. The importer drives the host through its own
   *  surfaces (load into an engine, lower into the document, …); it does
   *  not return a document. Async so it can boot wasm / await mutations. */
  import(file: ImportRequest): void | Promise<void>;
}

/** What an exporter yields — bytes plus the suggested download name. */
export interface ExportResult {
  bytes: Uint8Array;
  /** Suggested file name (the host may still let the user rename). */
  fileName: string;
}

export interface ExporterContribution {
  /** Stable id, `<namespace>.<exporter>` — namespace-checked at register. */
  id: string;
  /** Human label for the Export UI (e.g. `"Workbook (.xlsx)"`). */
  title: string;
  /** The extension the produced file carries, leading dot (`".xlsx"`). */
  extension: string;
  /** MIME type to stamp on the produced blob (optional). */
  mimeType?: string;
  /** Produce the bytes to save, or null to abort silently (nothing to
   *  export). Async so it can pull from a wasm engine. */
  export(): Promise<ExportResult | null> | ExportResult | null;
}

// ----------------------------------------------------------- registries
// NARROW handle contracts: `register` is the only promised member —
// the editor's richer registries stay assignable.

export interface ToolRegistry {
  register(contribution: ToolContribution): Disposable;
}
export interface PanelRegistry {
  register(contribution: PanelContribution): Disposable;
}
export interface CommandRegistry {
  register(contribution: CommandContribution): Disposable;
}
export interface KeybindingRegistry {
  register(contribution: KeybindingContribution): Disposable;
}
export interface OverlayRegistry {
  register(contribution: OverlayContribution): Disposable;
}

/** W3.2 — the edit-context registry (the shell owns the stack + chrome
 *  + write-scope; this narrow contract is just the registration door).
 *  The contribution type lives in ./host (the bundle-facing surface). */
/** The host's menu registry, narrowed to what a bundle may do with it.
 *
 *  `register` only, and the item shape is the HOST's own
 *  `MenuItemContribution` rather than the plugin-facing
 *  `MenuContribution` — the SDK translates one into the other, turning
 *  the declarative `scope` into the `when` predicate the host already
 *  uses for "does this apply where you are standing". Keeping the
 *  translation in the SDK is what lets the plugin-facing shape stay
 *  declarative while the host keeps one vocabulary for visibility.
 *
 *  `path` is the row's address, its last segment the label. The route
 *  fields (`groupLabel`, `checked`, `labelFor`, `aliases`,
 *  `formerPaths`) are `MenuContribution`'s, with the state the host
 *  reads its predicates against passed in. */
export interface MenuRegistry {
  register(item: {
    path: string;
    command: string;
    order?: number;
    group?: string;
    when?: (state: unknown) => boolean;
    groupLabel?: string;
    checked?: boolean | "mixed" | ((state: unknown) => boolean | "mixed");
    labelFor?: (state: unknown) => string | null;
    aliases?: readonly string[];
    formerPaths?: readonly string[];
  }): Disposable;
}

export interface EditContextRegistry {
  register(contribution: EditContextContribution): Disposable;
}
/** Frame surfaces (extensions ADR 334), keyed by their edit-context type. */
export interface FrameSurfaceRegistry {
  register(contribution: FrameSurfaceContribution): Disposable;
  /** True when the host can show a surface full screen
   *  (`supports("editContext.frameSurface.fullscreen@1")`). */
  readonly fullscreen?: boolean;
}
/** Control-bar groups (extensions ADR 348, C1). */
export interface ControlBarGroupRegistry {
  register(contribution: ControlBarGroupContribution): Disposable;
}
/** Control-bar controls (extensions ADR 348, amendment 2). */
export interface ControlRegistry {
  register(contribution: ControlContribution): Disposable;
}
/** Control-bar control groups (extensions ADR 348, amendment 2). */
export interface ControlGroupRegistry {
  register(contribution: ControlGroupContribution): Disposable;
}
/** Status-bar items (extensions ADR 348, C3). */
export interface StatusItemRegistry {
  register(contribution: StatusItemContribution): Disposable;
}
/** W3.2 — the object-type registry (the shell owns hit-routing; a
 *  matching element's double-click enters its `editContextType`). */
export interface ObjectTypeRegistry {
  register(contribution: ObjectTypeContribution): Disposable;
}

/** K-2 / S-06 — the document-importer registry (the shell owns file→plugin
 *  routing in the open/drag-drop flow). Narrow: `register` only. */
export interface ImporterRegistry {
  register(contribution: ImporterContribution): Disposable;
}
/** K-2 / S-06 — the document-exporter registry (the export UI lists the
 *  registered exporters and pulls bytes on demand). */
export interface ExporterRegistry {
  register(contribution: ExporterContribution): Disposable;
}

export interface ShellRegistries {
  tools: ToolRegistry;
  panels: PanelRegistry;
  commands: CommandRegistry;
  keybindings: KeybindingRegistry;
  overlays: OverlayRegistry;
  /** W3.2 — edit contexts (B-02). Narrow: `register` only. Optional on
   *  the contract so a host that hasn't wired the registry yet stays
   *  assignable; the SDK adapter falls back to a recording stub. */
  editContexts?: EditContextRegistry;
  /** Menu entries (`contribute.menu`). Optional for the same reason as
   *  `editContexts`: a host predating the door stays assignable, and the
   *  SDK reports the contribution as unavailable rather than throwing. */
  menus?: MenuRegistry;
  /** W3.2 — object types (W-03). Optional for the same reason. */
  objectTypes?: ObjectTypeRegistry;
  /** K-2 / S-06 — document importers (file → plugin). Optional on the
   *  contract so a host that hasn't wired the registry stays assignable;
   *  the SDK adapter falls back to a tracked no-op (the headless harness
   *  injects a recording registry). */
  importers?: ImporterRegistry;
  /** K-2 / S-06 — document exporters (plugin → file). Optional likewise. */
  exporters?: ExporterRegistry;
  /** Document kinds (editor ADR 1266). Optional likewise. */
  documentKinds?: DocumentKindRegistry;
  /** Frame surfaces (extensions ADR 334). Optional likewise: without it
   *  the SDK warns and `supports("editContext.frameSurface@1")` is false. */
  frameSurfaces?: FrameSurfaceRegistry;
  /** Control-bar groups (extensions ADR 348). Optional likewise: without
   *  it the door warns and `supports("contribute.controlBarGroup@1")`'s
   *  dynamic twin `controlBar.groups@1` is false. */
  controlBarGroups?: ControlBarGroupRegistry;
  /** Control-bar controls and their groups (extensions ADR 348, amendment
   *  2). Optional likewise: without them the doors warn and
   *  `controlBar.controls@1` is false. */
  controls?: ControlRegistry;
  controlGroups?: ControlGroupRegistry;
  /** Status-bar items (extensions ADR 348). Optional likewise
   *  (`statusBar.items@1`). */
  statusItems?: StatusItemRegistry;
  /** Presentations (extensions ADR 345). Optional likewise: without it
   *  `host.shell.present` answers `{ presented: false }` and
   *  `supports("shell.present@1")` is false. */
  presentations?: PresentationRegistry;
  /** Module views that replace the canvas (extensions ADR 345, C5).
   *  Optional likewise (`shell.views@1`). */
  views?: ViewRegistry;
  /** Sub-contexts: a header, footer or note edited in place (extensions
   *  ADR 349, C6). Optional likewise (`shell.subContext@1`). */
  subContexts?: SubContextRegistry;
  /** Markup margin bands (extensions ADR 349 amendment 1, C5). Optional
   *  likewise (`shell.marginBand@1`). */
  marginBands?: MarginBandRegistry;
}

// ---------------------------------------------------- overlay signals

export interface MarqueeRectPageLocal {
  pageId: PageId;
  /** `[top, left, bottom, right]` in page-local pt. */
  rect: [number, number, number, number];
}

export interface ToolPreviewPolyline {
  pageId: PageId;
  points: ReadonlyArray<[number, number]>;
  /** Draw the closing edge (pen/polygon previews). */
  close?: boolean;
}

/**
 * A path/cubic tool preview (B-07). Where `ToolPreviewPolyline` forces
 * an in-progress pen run to FLATTEN its cubics (sampling artefacts at
 * high zoom, wasted work per pointermove), this variant carries the
 * true anchor/handle form so the host renders real Béziers — one SVG
 * `<path>` of `C` commands, exact at any zoom.
 *
 * `anchors` is the engine's `PathAnchorSpec` form (on-curve `anchor` +
 * incoming `left` + outgoing `right` handles, IDML `PathPointType`
 * semantics — structurally `draw-tools`' `AnchorTriple` and what
 * `insertPath` consumes, so the same run feeds both preview and
 * commit). `close` draws the closing cubic back to anchor 0. `dashed`
 * selects the dashed-vs-solid stroke from the shared preview vocabulary
 * (solid by default, matching the rubber-band family).
 */
export interface ToolPreviewPath {
  pageId: PageId;
  /** Cubic anchors in page-local pt (the `PathAnchorSpec` shape). */
  anchors: ReadonlyArray<{
    anchor: [number, number];
    left: [number, number];
    right: [number, number];
  }>;
  /** Close the contour (draw the cubic from the last anchor back to 0). */
  close?: boolean;
  /** Dashed stroke instead of the default solid (preview vocabulary). */
  dashed?: boolean;
  /** Paint inside the closed contour (extensions ADR 348, amendment 6):
   *  what a click would act on, shown before it. Ignored on an open
   *  contour. Absent: an outline only. */
  fill?: ToolPreviewFill;
  /** Where each further contour starts in `anchors` (amendment 6): a face
   *  with a hole is one path of several closed contours, filled even-odd.
   *  Absent: one contour. */
  subpathStarts?: readonly number[];
}

/**
 * Extensions ADR 348, amendment 6 (Direct Layout 10.09) — the paint a
 * closed preview contour is filled with:
 *   - `"region"`: the region a click acts on (the face under the
 *     pointer), the overlay's highlight tint;
 *   - `"merge"`: what the gesture joins into one shape;
 *   - `"remove"`: what the gesture deletes;
 *   - `#rrggbb`: the paint the click applies, as sRGB.
 * A host draws the tokens in its own overlay colours, translucent, and a
 * paint at partial opacity so the artwork under it stays readable; a
 * value it cannot read is drawn as `"region"`. Probe
 * `supports("overlay.fill@1")`.
 */
export type ToolPreviewFill = "region" | "merge" | "remove" | `#${string}`;

/**
 * A text tool-preview (the overlay TEXT primitive). Closes the RFI
 * gap "the overlay channel carries shapes only, no text primitive" —
 * consumer: paged.draw's Measure tool readout (an on-canvas
 * length/angle HUD was impossible with shapes alone); future
 * consumers: the Dimension tool, crop HUDs, Ruler markers.
 *
 * `x`/`y` are the text anchor position in page-local pt — the SAME
 * space every other preview variant uses. The host renders the label
 * at a constant SCREEN size (like its page captions), so `size` is a
 * screen-px font size (default host-chosen, ~11), not a document pt
 * size that would scale with zoom. `anchor` is SVG `text-anchor`
 * semantics relative to `x`. `background` opts into a small backing
 * plate behind the label for legibility over page content.
 *
 * PLAIN TEXT ONLY — the host sanitizes (control characters stripped,
 * no markup interpreted). Probe `supports("overlay.text@1")`.
 */
export interface ToolPreviewText {
  /** Explicit discriminant — the first in this vocabulary (the older
   *  variants discriminate structurally; new primitives get a `kind`). */
  kind: "text";
  pageId: PageId;
  /** Text anchor x, page-local pt. */
  x: number;
  /** Text BASELINE y, page-local pt. */
  y: number;
  /** The label. Plain text; the host sanitizes + may truncate. */
  text: string;
  /** Font size in screen px (constant under zoom). Host default ~11. */
  size?: number;
  /** Horizontal anchoring relative to `x` (SVG text-anchor). Default "start". */
  anchor?: "start" | "middle" | "end";
  /** Render a small backing plate behind the label for legibility. */
  background?: boolean;
}

/**
 * Extensions ADR 1103 — what the host's Selection tools ask about a
 * bundle's handles (`PagedEditor.overlaySignals.setHandleRouter`). The
 * SDK builds one per bundle from the handle sets that have an
 * `onHostDrag` listener; the host never sees the sets themselves.
 *
 * The host calls `hit` for the cursor while no drag is in flight and
 * `down` on a primary press of the Selection or Direct Selection tool,
 * before its own handles, the selection body and the marquee. When
 * `down` answers true the drag is the router's: every move goes to
 * `move` and the release to `up` (once), or `cancel` when the drag is
 * interrupted (Escape, pointer-capture loss, a window blur). Events
 * carry page-local points as the tools' events do.
 */
export interface HostHandleRouter {
  /** The handle under the pointer and its cursor, or null. */
  hit(
    pageId: string | null,
    pagePoint: [number, number] | null,
  ): { cursor?: CursorSpec } | null;
  /** A primary press: true when it landed on a handle and the drag is
   *  now the bundle's. */
  down(e: CanvasPointerEvent): boolean;
  move(e: CanvasPointerEvent): void;
  up(e: CanvasPointerEvent): void;
  cancel(): void;
}

/**
 * Extensions ADR 339 — a HANDLE: a small marker drawn at a constant
 * SCREEN size wherever the camera is, the handle primitive the shapes
 * above lacked (a square drawn in page pt grows and shrinks with the
 * zoom). `x`/`y` are its centre in page-local pt, like every other
 * variant. `shape`:
 *   - `"square"` — a resize handle (white fill, selection stroke);
 *   - `"round"` — a round handle (a path point, a rotate knob);
 *   - `"centre"` — a reference point (a ring with a cross);
 *   - `"rotateZone"` — nothing visible: the band outside a corner that
 *     rotates, drawn only as a hit area (and in debug overlays).
 * `sizePx` is the visible side / diameter in screen px (host default 8).
 * `active` draws it filled with the selection colour (the handle being
 * dragged). Probe `supports("overlay.handles@1")`; a host without it
 * draws nothing for this variant.
 */
export interface ToolPreviewHandle {
  kind: "handle";
  pageId: PageId;
  /** Centre, page-local pt. */
  x: number;
  y: number;
  shape: "square" | "round" | "centre" | "rotateZone";
  /** Visible size in screen px (constant under zoom). Host default 8. */
  sizePx?: number;
  /** Draw it as the handle being dragged. */
  active?: boolean;
}

export type ToolPreviewShape =
  | MarqueeRectPageLocal
  | ToolPreviewPolyline
  | ToolPreviewPath
  | ToolPreviewText
  | ToolPreviewHandle;

// ------------------------------------------------------------- client
// The NARROW engine-client contract — what the SDK and real bundles
// call. The editor's CanvasClient (100+ methods) stays assignable.

export interface PagedClient {
  /** `options.coalesce` (protocol 80, engine ADR 1304): consecutive writes
   *  with one key are one undo step. */
  mutate(
    mutation: Mutation,
    options?: { coalesce?: string; label?: string },
  ): Promise<WorkerToMain>;
  undo(): Promise<WorkerToMain>;
  redo(): Promise<WorkerToMain>;
  collection<T>(name: CollectionName): Promise<readonly T[]>;
  documentMeta(): Promise<DocumentMeta>;
  pathAnchors(id: ElementId): Promise<PathAnchorsResult | null>;
  elementGeometry(ids: ElementId[]): Promise<ElementGeometryItem[]>;
  setElementSelection(
    ids: ElementId[],
    mode: SelectionMode,
  ): Promise<ElementId[]>;
  send(message: MainToWorkerKind): Promise<WorkerToMain>;
  subscribe(listener: (msg: WorkerToMain) => void): () => void;
  /**
   * ADR 330 — put a face in the engine's DOCUMENT font registry for the
   * document open now: the client drops it before the next document loads
   * (whatever loads it), so no other document lays out with it. Resolves
   * with the engine's reply (`fontRegistered`, with the pages laid out
   * again). Rejects when no document is open, or when the document closed
   * before the face could be registered. Optional: without it
   * `host.assets.registerDocumentFont` sends `registerFont` itself, the
   * face lives for the engine session, and
   * `supports("assets.documentFont@2")` is false.
   */
  registerDocumentFont?(
    family: string,
    bytes: Uint8Array,
    style: string | null,
  ): Promise<WorkerToMain>;
  /**
   * Editor ADR 1203, amendment 3 — the editor's count of replies that may
   * have changed the open document, and its save point: a document that a
   * module's writes while opening it changed (`host.document.whileOpening`)
   * is marked saved again. Optional: a client without them (a headless
   * host) has no save state to keep, and those writes are plain writes.
   */
  readonly editMark?: number;
  markSaved?(mark?: number): void;
}

// -------------------------------------------------------- PagedEditor
// The NARROW editor handle: what gesture handlers receive from the
// host's tool spine and what `host.editor` exposes (the marked v0
// escape hatch — DESIGN.md §4.9).

export interface PagedEditor {
  client: PagedClient;
  registries: ShellRegistries;
  selection: {
    elementSelection: ElementId[];
    setElementSelection(ids: ElementId[]): void;
    setElementGeometry(items: ElementGeometryItem[]): void;
  };
  camera: {
    camera: { scale: number; tx: number; ty: number; rotation?: number };
  };
  /** S-13 font measurement — the editor routes this to the canvas-wasm
   *  `CanvasWorker.measureText` query (async across the worker boundary).
   *  `undefined` when the host build wires no shaper (headless / older
   *  editor); the host surface then falls back to an estimate. */
  text?: {
    measure(
      family: string,
      style: string | null,
      text: string,
      sizePt: number,
    ): Promise<{ advance: number; ascender: number; descender: number }>;
    /** D-27 — measure many strings in one face + size in ONE round-trip
     *  to the shaper; one entry per input, in order. Optional: absent,
     *  `host.text.measureStrings` fans out to `measure` and
     *  `supports("text.measureStrings@1")` is false. */
    measureMany?(
      family: string,
      style: string | null,
      texts: readonly string[],
      sizePt: number,
    ): Promise<Array<{ advance: number; ascender: number; descender: number }>>;
  };
  /** The canvases the engine draws a bundle's own frames on
   *  (`host.contribute.viewSurface`). Absent when the host has none; without
   *  `open`, as in a headless host, it only prints them. */
  viewSurfaces?: {
    open?(canvas: OffscreenCanvas, options: ViewSurfaceOptions): ViewSurface;
    /** A PDF of such frames (`host.contribute.viewPdf`). */
    pdf?(options: ViewPdfOptions): ViewPdfWriter;
  };
  /** C-1 — in-frame plugin scene layers. The editor routes these to the
   *  canvas-wasm `submitSceneLayer` / `clearSceneLayer` channel (async,
   *  across the worker boundary). `undefined` when the host build wires no
   *  scene channel (headless / older editor); `host.contribute.sceneLayer()`
   *  then warns + no-ops and `supports("rendering.sceneLayer@1")` is false. */
  sceneLayers?: {
    /**
     * `caller` (C-34) — the plugin submitting. OPTIONAL, and omitting it
     * keeps the prior behaviour exactly: the engine records no owner and
     * enforces nothing.
     *
     * When present the engine records which plugin claimed the frame's
     * render and refuses a foreign replace, because a frame's in-frame
     * render belongs to ONE content type and the door used to be an
     * unconditional insert. The SDK adapter fills it from the manifest
     * id, so a bundle never passes it itself.
     */
    /** Resolves with the engine's `sceneLayerApplied` report (protocol
     *  68: `fontFallbacks`, the text faces that fell back to the default
     *  font); an older host resolves `void`, read as "no fallbacks". */
    submit(
      elementId: string,
      layer: SceneLayer,
      caller?: string,
    ): Promise<void | { fontFallbacks?: readonly string[] | null }>;
    clear(elementId: string): Promise<void>;
    /** Protocol 66 — the BINARY scene-image lane (canvas-wasm
     *  `submitSceneImageDirect`): the bytes cross as a `Uint8Array`,
     *  transferred when `transfer` is true. Optional: absent on an older
     *  host, and the SDK then falls back to `submit()`. */
    submitImage?(
      elementId: string,
      image: SceneImage,
      caller?: string,
      transfer?: boolean,
    ): Promise<void>;
    /** Protocol 66 — patch tiles of the image `submitImage` set
     *  (canvas-wasm `submitSceneImageTilesDirect`). Optional with
     *  `submitImage`; the SDK uses the lane only when both exist. */
    submitImageTiles?(
      elementId: string,
      tiles: readonly SceneImageTile[],
      caller?: string,
      transfer?: boolean,
    ): Promise<void>;
  };
  /** Protocol 66 — the BINARY `.paged` parts lane (canvas-wasm
   *  `writePagedPartDirect` / `readPagedPartDirect` + `deletePagedPart`).
   *  FULL paths (`paged/<plugin-id>/…`); the SDK adapter scopes them.
   *  Optional: absent on an older host, and the SDK falls back to the
   *  JSON `client.send` messages. */
  parts?: {
    write(path: string, bytes: Uint8Array, caller?: string): Promise<void>;
    read(path: string): Promise<Uint8Array | null>;
    delete(path: string, caller?: string): Promise<boolean>;
  };
  /** Protocol 66 — the BINARY commit lane (canvas-wasm
   *  `mutateWithBytesDirect`): apply `mutation` (a `batch` included) after
   *  handing `bytes` to its FIRST `replaceImageBytes` whose `bytes` is `[]`,
   *  depth-first through batches. The engine refuses a mutation with no such
   *  slot. The buffer moves to the worker when `transfer` is true. Resolves
   *  with the same reply `client.mutate` does. Optional: absent on an older
   *  host, and the SDK then splices `Array.from(bytes)` into that slot and
   *  calls `client.mutate`. */
  mutateWithBytes?(
    mutation: Mutation,
    bytes: Uint8Array,
    transfer?: boolean,
  ): Promise<WorkerToMain>;
  /** Extensions ADR 1105 — the engine's decoder over bytes (canvas-wasm
   *  `decodeImageDirect`): `{ width, height, rgba }` straight-alpha sRGB,
   *  no side above `maxDim` when given, or null; of a PDF its 1-based
   *  `page`. Optional: absent on an older host, and
   *  `host.assets.decodeImage` then answers null. */
  decodeImage?(
    bytes: Uint8Array,
    maxDim?: number,
    page?: number,
  ): Promise<{ width: number; height: number; rgba: Uint8Array } | null>;
  /** Engine ADR 1537 — what bytes are as a picture and how large
   *  (canvas-wasm `pictureInfoDirect`), or null. Optional: absent on an
   *  older host, and `host.assets.pictureInfo` then answers null. */
  pictureInfo?(bytes: Uint8Array, page?: number): Promise<PictureInfo | null>;
  /** Engine ADR 1004 amendment — {@link mutateWithBytes} applied INTO the
   *  undo step `appliedSeq` names (canvas-wasm `amendWithBytesDirect`), as
   *  the `amendMutation` message does for a JSON mutation. Optional: absent
   *  on an older host, and the SDK then splices `Array.from(bytes)` into
   *  the slot and sends `amendMutation`. */
  amendWithBytes?(
    appliedSeq: number,
    mutation: Mutation,
    bytes: Uint8Array,
    transfer?: boolean,
  ): Promise<WorkerToMain>;
  /** C-6 (I-06) — the renderer RESOURCE-PROVIDER channel. The editor
   *  routes these to the canvas-wasm `claimImageResource` /
   *  `submitResourceTiles` / `releaseImageResource` messages (the v44
   *  wire) AND surfaces the worker's `resourceTilesNeeded` events
   *  (`onResourceTilesNeeded`) so the SDK adapter can pull + submit the
   *  tiles. `undefined` when the host build wires no resource channel
   *  (headless / older editor); `host.images.claimImageResource()` then
   *  warns + no-ops and `supports("rendering.resourceProvider@1")` is
   *  false. All four members mirror the editor's CanvasClient surface. */
  images?: {
    claim(claim: ImageResourceClaim): Promise<void>;
    release(imageId: string): Promise<void>;
    submitTiles(
      imageId: string,
      level: number,
      tiles: ProviderTileWire[],
      generation: number,
    ): Promise<void>;
    /** Subscribe to the worker's `resourceTilesNeeded` notifications
     *  (worker → main). The returned function unsubscribes. */
    onResourceTilesNeeded(
      listener: (need: ResourceTilesNeeded) => void,
    ): () => void;
  };
  overlaySignals: {
    setToolPreview(value: ToolPreviewShape | null): void;
    /** K-9 — the MULTI-shape tool-preview sink. `undefined` when the host
     *  build's overlay renderer predates the multi-shape channel (older
     *  editor / a headless host that wires only the single slot); the
     *  `host.overlay.setToolPreviews` door then degrades to the first
     *  shape on `setToolPreview` and
     *  `supports("overlay.multiPreview@1")` is false. Same slot as
     *  `setToolPreview` — this REPLACES the slot's content with the
     *  list; `null` clears it. */
    setToolPreviews?(value: readonly ToolPreviewShape[] | null): void;
    /** W-20 — the retained plugin overlay LAYERS, kept apart from the
     *  tool-preview slot. `key` is host-wide (the SDK passes
     *  `<manifest id>/<layer id>`). The FIRST call for a key fixes the
     *  layer's place in the stack (layers draw in first-set order, below
     *  the tool-preview slot); later calls replace its shapes, and `[]`
     *  empties it without giving up the place. Optional with
     *  `removeOverlayLayer`: on a host without both the SDK's
     *  `host.overlay.layer` draws nothing and
     *  `supports("overlay.layers@1")` is false. */
    setOverlayLayer?(key: string, shapes: readonly ToolPreviewShape[]): void;
    /** W-20 — drop a layer and its place in the stack. */
    removeOverlayLayer?(key: string): void;
    /** Extensions ADR 1103 — register (or, with `null`, drop) the router
     *  the host's own Selection tools ask before they hit-test the
     *  selection: a press on a handle the router answers is the
     *  bundle's drag, not a move or a marquee. `key` is host-wide (the
     *  SDK passes `<manifest id>/handleDrag`). Optional: on a host
     *  without it `supports("overlay.handles.hostDrag@1")` is false and
     *  a handle set's `onHostDrag` listeners never hear a drag. */
    setHandleRouter?(key: string, router: HostHandleRouter | null): void;
  };
  tool: {
    setBaseTool(id: ToolId): void;
  };
  contentSelection: {
    contentSelection: ContentSelection | null;
  };
}
