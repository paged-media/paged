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

// B4 — View-menu toggles that an OVERLAY reads and a COMMAND flips.
//
// A store in the editor's scope rather than a context: the writer is a
// command (its handler gets the editor, and so the scope) and the reader
// is an overlay mounted inside the canvas's SVG. Threading a boolean
// between them through React state would mean a provider that exists for
// one value and renders nothing, and the value has to survive a dock
// close/reopen, which the scope (the editor's lifetime) does for free.
// Per editor (plan task E1): two editors on a page have their own View
// menus.
//
// `useSyncExternalStore` rather than an event + local state, because the
// overlay must re-render the instant the command flips the flag — and
// that is exactly the hook's contract. Getting this wrong is not
// hypothetical: Phase E shipped 0 accelerators because a `useMemo` was
// keyed on a registry whose identity never changes while its contents
// grow. A subscription that the store itself notifies cannot drift that
// way.

import { isRecord } from "../lib/stored-settings";
import { scoped, type EditorScope } from "./editor-scope";
import { storedSetting } from "./stored-setting";
import { bindSetting } from "../settings/bindings";

export type ViewToggle =
  | "textThreads"
  | "snapToPoints"
  | "headingAnchors"
  | "dataMarkers"
  // Editor ADR 1223 — the publication's issues on the page.
  | "issueMarkers"
  // Editor ADRs 1237 and 1238 — Document X-Ray and the Typography
  // Debugger's lines on the canvas.
  | "xray"
  | "typography"
  // Editor ADR 287 — the screen modes and the grids / snapping of the
  // View menu. `outline` / `overprintPreview` / `pixelPreview` resolve to
  // ONE engine view mode (`viewModeOf`); Overprint Preview and Pixel
  // Preview exclude each other, as in Illustrator.
  | "outline"
  | "overprintPreview"
  | "pixelPreview"
  | "showGrid"
  | "pixelGrid"
  | "snapToGrid"
  | "snapToPixel"
  | "smartGuides"
  // Editor ADR "Editing aids and Proof view" — the editing aids, each
  // remembered (`paged.view.editingAids`); `textThreads` above is one.
  | EditingAidToggle;

/** The editing aids (the redesign strategy's §4.1): the nonprinting
 *  structure drawn over the page while editing. `textThreads` is the
 *  View menu's Show text threads. */
export type EditingAidToggle =
  | "frameEdges"
  | "marginsColumns"
  | "guides"
  | "baselineGrid"
  | "textThreads"
  | "oversetMarkers"
  | "hiddenCharacters"
  | "nonprinting"
  // Data ADR 566 — the binding badges of paged.data (the data markers).
  | "dataMarkers"
  // Editor ADR 1233 — the document's design constraints, as glyphs.
  | "constraints";

/** The editing aids in the order the control lists them. */
export const EDITING_AID_TOGGLES: readonly EditingAidToggle[] = [
  "frameEdges",
  "marginsColumns",
  "guides",
  "baselineGrid",
  "textThreads",
  "oversetMarkers",
  "hiddenCharacters",
  "nonprinting",
  "dataMarkers",
  "constraints",
];

const isAid = (t: ViewToggle): t is EditingAidToggle =>
  (EDITING_AID_TOGGLES as readonly string[]).includes(t);

type Listener = () => void;

const DEFAULTS: Readonly<Record<ViewToggle, boolean>> = {
  // Off by default. The thread lines are a diagnostic view, not chrome
  // the document always wears — InDesign hides them behind
  // View ▸ Extras ▸ Show Text Threads for the same reason.
  textThreads: false,
  // ON by default, as Illustrator's Snap to Point and Smart Guides are:
  // the Pen and Direct Selection snap to the page's edges and centre and
  // to anchors (RFI C-68). Read by the tools, not an overlay.
  snapToPoints: true,
  // Off by default. Where each heading anchor resolved (the engine's
  // Tier 3 numbering) is a diagnostic of the resolver, not something the
  // page carries: drawn always, every document with a heading wore a
  // green badge nobody asked for.
  headingAnchors: false,
  // Off by default. The data field markers (editor ADR 291) show which
  // frames a binding places content in and its sync state: InDesign data
  // tools keep such markers behind a View option too, and they never print.
  dataMarkers: false,
  // Off by default: a marker on every missing link of a large document is
  // a diagnostic view, opened from Publication health or the View menu
  // (editor ADR 1223), and it never prints.
  issueMarkers: false,
  // Off by default: X-Ray outlines every item by the style that shapes it
  // and the Typography Debugger colours every line of the selected story
  // (editor ADRs 1237, 1238). Both are diagnostic views, never printed.
  xray: false,
  typography: false,
  // Preview is the default screen: overprints knock out, as Illustrator's
  // and InDesign's screens draw them until Overprint Preview is on.
  outline: false,
  overprintPreview: false,
  pixelPreview: false,
  // The document grid is hidden and not snapped to by default (both
  // apps); the pixel grid shows at 600 % and above once Pixel Preview is
  // on, Illustrator's "Show Pixel Grid" default.
  showGrid: false,
  pixelGrid: true,
  snapToGrid: false,
  snapToPixel: false,
  // On by default, as Illustrator's Smart Guides are.
  smartGuides: true,
  // Editing aids. Off: the frame edges of every page item (a clean page
  // reads as the publication; the selection still shows its own) and the
  // document's baseline grid, as InDesign hides it by default.
  frameEdges: false,
  baselineGrid: false,
  // On, as before they could be hidden: margins and columns, the ruler
  // guides, the overset marker on a frame whose story runs over.
  marginsColumns: true,
  guides: true,
  oversetMarkers: true,
  // Off, as in InDesign: the marks the engine reports where spaces, tabs
  // and returns stand (engine ADR 1306).
  hiddenCharacters: false,
  // On, as InDesign's Normal view shows them: nonprinting items on screen.
  // Off, the engine leaves them off the screen, as it does in a proof and
  // in print (`ViewSettings.hideNonprinting`).
  nonprinting: true,
  // Editor ADR 1233 — on: a document's design constraints are its own
  // intent, shown where they hold (a document without any shows nothing).
  constraints: true,
};

/** Where the editing aids are remembered (an editor preference). */
const AIDS_STORAGE_KEY = "paged.view.editingAids";

/** The stored aids, a record read aid by aid (`loadAids`). */
export const EDITING_AIDS_SETTING = storedSetting<Record<string, unknown>>(
  AIDS_STORAGE_KEY,
  {},
  isRecord,
);

/** The stored aids, field by field: a value that is not a boolean, or an
 *  aid that is not known, is ignored (ADR 247). Storage unavailable: the
 *  defaults. */
function loadAids(scope: EditorScope): Partial<Record<ViewToggle, boolean>> {
  const out: Partial<Record<ViewToggle, boolean>> = {};
  const stored = EDITING_AIDS_SETTING.read(scope);
  for (const aid of EDITING_AID_TOGGLES) {
    const v = stored[aid];
    if (typeof v === "boolean") out[aid] = v;
  }
  return out;
}

/** Remember the aids (persistence is a convenience only). */
function saveAids(scope: EditorScope, state: Record<ViewToggle, boolean>) {
  const aids: Partial<Record<EditingAidToggle, boolean>> = {};
  for (const aid of EDITING_AID_TOGGLES) aids[aid] = state[aid];
  EDITING_AIDS_SETTING.write(scope, aids);
}

/** The pairs that exclude each other: turning one on turns the other off. */
const EXCLUSIVE: Partial<Record<ViewToggle, ViewToggle>> = {
  overprintPreview: "pixelPreview",
  pixelPreview: "overprintPreview",
};

/** The engine's view mode (wire `ViewMode`) the toggles add up to. */
export type ViewModeName =
  "preview" | "outline" | "overprintPreview" | "pixelPreview";

export function viewModeOf(scope: EditorScope): ViewModeName {
  const state = scope.get(TOGGLES).state;
  if (state.outline) return "outline";
  if (state.pixelPreview) return "pixelPreview";
  if (state.overprintPreview) return "overprintPreview";
  return "preview";
}

const TOGGLES = scoped("viewToggles", (scope) => ({
  state: { ...DEFAULTS, ...loadAids(scope) } as Record<ViewToggle, boolean>,
  listeners: new Set<Listener>(),
}));

const notify = (scope: EditorScope): void => {
  for (const l of [...scope.get(TOGGLES).listeners]) l();
};

export function getViewToggle(scope: EditorScope, which: ViewToggle): boolean {
  return scope.get(TOGGLES).state[which];
}

export function setViewToggle(
  scope: EditorScope,
  which: ViewToggle,
  on: boolean,
): void {
  const { state } = scope.get(TOGGLES);
  if (state[which] === on) return;
  state[which] = on;
  const other = EXCLUSIVE[which];
  if (on && other) state[other] = false;
  if (isAid(which)) saveAids(scope, state);
  notify(scope);
}

export function toggleViewToggle(
  scope: EditorScope,
  which: ViewToggle,
): boolean {
  setViewToggle(scope, which, !getViewToggle(scope, which));
  return getViewToggle(scope, which);
}

export function subscribeViewToggles(
  scope: EditorScope,
  listener: Listener,
): () => void {
  const { listeners } = scope.get(TOGGLES);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reset to the defaults — tests only, so one spec's toggle cannot leak
 *  into the next. (The specs share a page instance per file; a leaked
 *  value would make the next test pass for the wrong reason.) */
export function resetViewToggles(scope: EditorScope): void {
  const { state } = scope.get(TOGGLES);
  let changed = false;
  for (const k of Object.keys(state) as ViewToggle[]) {
    if (state[k] !== DEFAULTS[k]) {
      state[k] = DEFAULTS[k];
      changed = true;
    }
  }
  if (changed) notify(scope);
  EDITING_AIDS_SETTING.clear(scope);
}

// `paged.view.editingAids` itself, for the directory: the aids as one
// remembered record. Its reset puts every aid back and forgets the key, so
// a later default is the editor's, not a copy of today's.
const aidsOf = (scope: EditorScope): Record<EditingAidToggle, boolean> => {
  const out = {} as Record<EditingAidToggle, boolean>;
  for (const aid of EDITING_AID_TOGGLES) out[aid] = getViewToggle(scope, aid);
  return out;
};
const AIDS_DEFAULTS = Object.fromEntries(
  EDITING_AID_TOGGLES.map((aid) => [aid, DEFAULTS[aid]]),
) as Record<EditingAidToggle, boolean>;
const AIDS_SEEN = scoped("viewToggles.aids", () => ({
  key: "",
  value: AIDS_DEFAULTS,
}));
bindSetting<Record<EditingAidToggle, boolean>>(AIDS_STORAGE_KEY, {
  get: (scope) => {
    const value = aidsOf(scope);
    const key = JSON.stringify(value);
    const seen = scope.get(AIDS_SEEN);
    if (seen.key !== key) {
      seen.key = key;
      seen.value = value;
    }
    return seen.value;
  },
  set: (scope, aids) => {
    for (const aid of EDITING_AID_TOGGLES)
      if (typeof aids[aid] === "boolean") setViewToggle(scope, aid, aids[aid]);
  },
  isSet: (scope) => EDITING_AIDS_SETTING.stored(scope),
  reset: (scope) => {
    for (const aid of EDITING_AID_TOGGLES)
      setViewToggle(scope, aid, DEFAULTS[aid]);
    EDITING_AIDS_SETTING.clear(scope);
  },
  subscribe: subscribeViewToggles,
  defaults: AIDS_DEFAULTS,
});

// The Settings directory reaches each toggle by its inventory id
// (`view.<toggle>`, scripts/settings-inventory.json): the same value the
// View menu ticks and the canvas draws.
for (const which of Object.keys(DEFAULTS) as ViewToggle[])
  bindSetting<boolean>(`view.${which}`, {
    get: (scope) => getViewToggle(scope, which),
    set: (scope, on) => setViewToggle(scope, which, on === true),
    reset: (scope) => setViewToggle(scope, which, DEFAULTS[which]),
    subscribe: subscribeViewToggles,
    defaults: DEFAULTS[which],
  });
