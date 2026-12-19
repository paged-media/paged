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

// THE SETTINGS DIRECTORY (Direct Layout ST, the brief's 12.01–12.03 and
// ch34): what the Settings dialog lists, in which order, under which
// names, and what a search finds. The settings come from the inventory
// (directory.json, generated from apps/editor/scripts/settings-inventory.json
// by scripts/settings-directory.mjs): each one's scope, page, label, reset
// group and protection. This module adds what the inventory does not
// hold: the groups and pages of the navigation, the translated names,
// the search aliases, how a value reads, and the rows of the active
// document, which belong to the publication and open their own editor.

import { defineMessages, type Strings } from "@paged-media/strings";

import { PAGED_FILE_PUBLICATION_SETUP } from "../state/commands/new-document";
import DIRECTORY from "./directory.json" with { type: "json" };

/** Whose a value is (the inventory's `scope`). */
export type SettingScope =
  "app" | "workspace" | "publication" | "session" | "host";

/** One setting as the directory lists it. */
export interface DirectoryEntry {
  id: string;
  /** The storage key, for a stored setting (a reset preview names it). */
  key?: string;
  storage: string;
  scope: SettingScope;
  /** The page that shows it; null where only its owner does. */
  section: string | null;
  /** The English label (the inventory's); `entryLabel` translates it. */
  label: string;
  /** The reset that restores it; null where none does. */
  resetGroup: string | null;
  /** User data a reset never deletes. */
  protected: boolean;
}

export const DIRECTORY_ENTRIES: readonly DirectoryEntry[] =
  DIRECTORY.settings as DirectoryEntry[];

const BY_ID = new Map(DIRECTORY_ENTRIES.map((e) => [e.id, e]));

export function directoryEntry(id: string): DirectoryEntry | undefined {
  return BY_ID.get(id);
}

/** The settings a page shows, in inventory order. */
export function entriesOfPage(page: string): DirectoryEntry[] {
  return DIRECTORY_ENTRIES.filter((e) => e.section === page);
}

/** The settings a reset group restores (protected data never is). */
export function entriesOfResetGroup(group: string): DirectoryEntry[] {
  return DIRECTORY_ENTRIES.filter(
    (e) => e.resetGroup === group && !e.protected,
  );
}

// ── the navigation ──────────────────────────────────────────────────

export const GROUP_TITLES = defineMessages("settings.group", {
  appearance: "Appearance and language",
  workspace: "Workspace and tools",
  keyboard: "Keyboard and learning",
  units: "Units and measurement",
  guides: "Guides, grid and snapping",
  aids: "Aids and display",
  history: "History and storage",
  models: "Models and collaboration",
  document: "In this document",
});

export const PAGE_TITLES = defineMessages("settings.page", {
  appearance: "Interface appearance",
  density: "Density and contrast",
  language: "Interface language",
  "workspace-behavior": "Workspace behavior",
  "reset-workspace": "Reset workspace",
  "tool-options": "Tool options",
  keyboard: "Keyboard navigation",
  shortcuts: "Shortcut lookup",
  hints: "Hints and learning",
  units: "Units and measurement",
  numeric: "Numeric entry",
  "view-scale": "View scale",
  calibration: "Display calibration",
  grid: "Grid spacing",
  "smart-guides": "Smart guides",
  snapping: "Snapping",
  "pixel-preview": "Pixel preview",
  "editing-aids": "Editing aids",
  "text-aids": "Text and production aids",
  "page-display": "Page display and proof",
  inspect: "Inspect overlays",
  history: "Undo history",
  stored: "Stored choices",
  models: "Models and processing",
  collaboration: "Collaboration",
  publication: "Publication settings",
  proof: "Proof settings",
  embedded: "Embedded editor settings",
});

export type SettingsPageId = keyof typeof PAGE_TITLES;

export interface SettingsGroup {
  id: keyof typeof GROUP_TITLES;
  pages: readonly SettingsPageId[];
}

/** The navigation, in order: the editor's groups, then the document's. */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { id: "appearance", pages: ["appearance", "density", "language"] },
  {
    id: "workspace",
    pages: ["workspace-behavior", "reset-workspace", "tool-options"],
  },
  { id: "keyboard", pages: ["keyboard", "shortcuts", "hints"] },
  {
    id: "units",
    pages: ["units", "numeric", "view-scale", "calibration"],
  },
  {
    id: "guides",
    pages: ["grid", "smart-guides", "snapping", "pixel-preview"],
  },
  {
    id: "aids",
    pages: ["editing-aids", "text-aids", "page-display", "inspect"],
  },
  { id: "history", pages: ["history", "stored"] },
  { id: "models", pages: ["models", "collaboration"] },
  { id: "document", pages: ["publication", "proof"] },
];

/** Every page in navigation order (the embedded page last: it shows only
 *  in an editor with a host's policy or without persistent storage). */
export const SETTINGS_PAGES: readonly SettingsPageId[] = [
  ...SETTINGS_GROUPS.flatMap((g) => g.pages),
  "embedded",
];

export function isSettingsPage(id: unknown): id is SettingsPageId {
  return (
    typeof id === "string" && (SETTINGS_PAGES as readonly string[]).includes(id)
  );
}

/** The group a page belongs to. */
export function groupOfPage(page: SettingsPageId): SettingsGroup | undefined {
  return SETTINGS_GROUPS.find((g) => g.pages.includes(page));
}

// ── the names ───────────────────────────────────────────────────────

/** The label of every setting a page shows, translated. The inventory's
 *  English is the source; settings-directory.test.ts holds them equal. */
export const ENTRY_LABELS = defineMessages("settings.label", {
  "paged.ml.settings": "Models and processing",
  "paged.theme": "Interface appearance",
  "paged.pasteboard": "Pasteboard",
  "paged.density": "Interface density",
  "paged.contrast": "Contrast",
  "paged.textSize": "Interface text size",
  "paged.units": "Geometry",
  "paged.workflowMode": "Last workspace",
  "paged.cockpit.v1": "Panel groups and order",
  "paged.cockpit.docks.v1": "Dock widths and open tabs",
  "paged.layout.v2": "Direct Layout arrangement",
  "paged.barPins.v1": "Control bar arrangement",
  "paged.workspace.directLayout": "Direct Layout workspace (preview)",
  "paged.adaptiveWorkspace": "Window layout",
  "paged.toolRail.lastUsed": "Tool groups",
  "paged.palette.recents.v1": "Recent commands",
  "paged.inspector.disclosure.v1": "Inspector sections",
  "paged.demoGuide.v1": "Demo guide",
  "paged.exportPdf.options.v1": "PDF export choices",
  "paged.exportPdf.presets.v1": "PDF export presets",
  "paged.newDocument.v1": "New document preset",
  "paged.session.lastDocument.v1": "Last library file",
  "paged.export.image.v1": "Image export choices",
  "paged.history.depth": "Maximum undo steps",
  "paged.keyboard.tabHidesPanels": "Tab after clicking the canvas",
  "paged.modifierHints.always": "Modifier hints",
  "paged.modifierHints.uses": "Hint uses per tool",
  "paged.actions.v1": "Saved actions",
  "paged.library": "Document library",
  "paged.locale": "Interface language",
  "paged.recovery": "Recovery of unsaved work",
  "view.textThreads": "Text threads",
  "view.frameEdges": "Frame edges",
  "view.marginsColumns": "Margins and columns",
  "view.guides": "Ruler guides",
  "view.baselineGrid": "Baseline grid",
  "view.oversetMarkers": "Overset markers",
  "view.hiddenCharacters": "Hidden characters",
  "view.nonprinting": "Nonprinting items",
  "view.snapToPoints": "Snap to points",
  "view.headingAnchors": "Heading anchors",
  "view.issueMarkers": "Issue markers",
  "view.xray": "Document X-Ray",
  "view.typography": "Typography Debugger",
  "view.dataMarkers": "Data bindings",
  "view.constraints": "Design constraints",
  "view.outline": "Outline",
  "view.overprintPreview": "Overprint Preview",
  "view.pixelPreview": "Pixel Preview",
  "view.showGrid": "Show grid",
  "view.pixelGrid": "Show pixel grid",
  "view.snapToGrid": "Snap to grid",
  "view.snapToPixel": "Snap to pixel",
  "view.smartGuides": "Smart guides",
  "view.screenMode": "Page display",
  "url.solo": "Single-module launch",
  "url.workspace": "Workspace from the launch link",
  "url.profile": "Capability profile",
  "paged.view.calibration": "Display calibration",
  "paged.view.editingAids": "Remembered editing aids",
  "paged.viewPreferences": "Guides and grid preferences",
});

/** A setting's translated label (its inventory English when unnamed). */
export function entryLabel(strings: Strings, entry: DirectoryEntry): string {
  const message = (ENTRY_LABELS as Record<string, string>)[entry.id];
  return message ? strings.t(message) : entry.label;
}

/** Words a search also finds a setting or a page by: the names the
 *  surfaces used before, and what people call it. Comma separated. */
export const ALIASES = defineMessages("settings.alias", {
  "paged.theme": "theme, dark mode, light mode, colour scheme, color scheme",
  "paged.pasteboard":
    "pasteboard, canvas colour, canvas color, surround, artboard background",
  "paged.density":
    "density, spacing, compact, comfortable, professional, standard",
  "paged.contrast": "contrast, high contrast, accessibility",
  "paged.locale": "language, locale, translation",
  "paged.units": "units, millimetres, millimeters, inches, points, ruler units",
  "paged.keyboard.tabHidesPanels": "tab, hide panels, InDesign",
  "paged.modifierHints.always": "modifier hints, tips, shortcuts strip",
  "paged.history.depth": "undo, history depth, steps",
  "paged.adaptiveWorkspace": "adaptive workspace, drawers, narrow window",
  "paged.palette.recents.v1": "recents, recent commands, command search",
  "paged.view.calibration": "calibration, ruler, print size, actual size",
  "paged.viewPreferences": "grid, gridline, subdivisions, tolerance",
  "view.smartGuides": "smart guides, construction guides, equal spacing",
  "view.guides": "guides, ruler guides",
  "view.snapToPoints": "snap, snapping, capture distance",
  "view.pixelPreview": "pixel preview, pixels",
  "view.screenMode": "proof view, preview, bleed, slug, presentation",
  "paged.ml.settings": "models, AI, image generation, licence, license",
  "page.shortcuts": "keyboard shortcuts, key bindings, hotkeys",
  "page.view-scale":
    "zoom, 100%, actual size, standard size, print size, calibrated size",
  "page.numeric": "numbers, decimal comma, paste, expression",
  "page.collaboration": "share, sharing, invite, comments, review",
  "page.reset-workspace": "reset, restore layout, default workspace",
  "page.stored": "stored, remembered, recents, clear",
  "doc.setup": "document setup, bleed, slug, facing pages, page size",
  "doc.margins": "margins, columns, gutter",
  "doc.theme": "document theme, theme colours, tints",
  "doc.themeFonts": "theme fonts, fonts, headings font",
  "doc.color": "working color, colour settings, CMYK, profile",
  "doc.proof": "soft proof, proof, rendering intent, paper white",
});

/** A message's comma-separated words, trimmed. */
const words = (s: string) =>
  s
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);

/** The aliases of a setting, page or document row: translated and in
 *  English, so a search in either language finds it. */
export function aliasesOf(strings: Strings, id: string): string[] {
  const message = (ALIASES as Record<string, string>)[id];
  if (!message) return [];
  return [...new Set([...words(strings.t(message)), ...words(message)])];
}

// ── the active document's rows ──────────────────────────────────────

const DOCUMENT_ROW_TITLES = defineMessages("settings.document", {
  setup: "Document setup",
  margins: "Margins and columns",
  theme: "Document theme",
  themeFonts: "Theme fonts",
  color: "Working color",
  proof: "Proof settings",
});

/** A setting of the active document. It belongs to the publication, so
 *  the directory never edits it: its row opens the editor that owns it,
 *  in the document's own scope. Since Direct Layout 18.05 that is File ▸
 *  Publication setup…, at the section that holds the setting. */
export interface DocumentRow {
  id: string;
  title: string;
  page: SettingsPageId;
  /** The command that opens its editor, and the command's arguments. */
  command: string;
  args?: unknown;
  /** Its editor works on the page in view (pinned when it opens), not on
   *  the whole document: the row names that page (the brief's 12.25). */
  pageScoped?: true;
}

const setup = (section: "document" | "margins" | "color" | "theme") => ({
  command: PAGED_FILE_PUBLICATION_SETUP,
  args: { section },
});

export const DOCUMENT_ROWS: readonly DocumentRow[] = [
  {
    id: "doc.setup",
    title: DOCUMENT_ROW_TITLES.setup,
    page: "publication",
    ...setup("document"),
  },
  {
    id: "doc.margins",
    title: DOCUMENT_ROW_TITLES.margins,
    page: "publication",
    pageScoped: true,
    ...setup("margins"),
  },
  {
    id: "doc.theme",
    title: DOCUMENT_ROW_TITLES.theme,
    page: "publication",
    ...setup("theme"),
  },
  {
    id: "doc.themeFonts",
    title: DOCUMENT_ROW_TITLES.themeFonts,
    page: "publication",
    ...setup("theme"),
  },
  {
    id: "doc.color",
    title: DOCUMENT_ROW_TITLES.color,
    page: "publication",
    ...setup("color"),
  },
  {
    id: "doc.proof",
    title: DOCUMENT_ROW_TITLES.proof,
    page: "proof",
    ...setup("color"),
  },
];

// ── how a value reads ───────────────────────────────────────────────

const VALUE = defineMessages("settings.value", {
  on: "On",
  off: "Off",
  system: "System",
  light: "Light",
  dark: "Dark",
  midGrey: "Mid grey",
  asInterface: "As the interface",
  standard: "Standard",
  comfortable: "Comfortable",
  compact: "Compact",
  high: "High",
  custom: "Custom",
  steps: "{count} undo steps",
  items: "{count, plural, one {# item} other {# items}}",
  calibrated: "Calibrated",
  notCalibrated: "Not calibrated",
  automatic: "Automatic",
  keepDocked: "Keep panels docked",
  moveFocus: "Move focus",
  hidePanels: "Hide tools and panels",
  always: "Always",
  firstFive: "First five uses",
  never: "Never",
});

export { VALUE as VALUE_LABELS };

/** A count in the editor's language ("10.000" in German). */
export function formatCount(strings: Strings, n: number): string {
  return new Intl.NumberFormat(strings.locale).format(n);
}

/** How a setting's value reads in a row ("Dark", "mm", "10,000 steps"). */
export function formatSettingValue(
  strings: Strings,
  id: string,
  value: unknown,
): string {
  const t = strings.t;
  switch (id) {
    case "paged.theme":
      return value === "dark"
        ? t(VALUE.dark)
        : value === "light"
          ? t(VALUE.light)
          : t(VALUE.system);
    case "paged.pasteboard":
      return value === "light"
        ? t(VALUE.light)
        : value === "medium"
          ? t(VALUE.midGrey)
          : value === "dark"
            ? t(VALUE.dark)
            : t(VALUE.asInterface);
    case "paged.density":
      return value === "compact"
        ? t(VALUE.compact)
        : value === "comfortable"
          ? t(VALUE.comfortable)
          : t(VALUE.standard);
    case "paged.contrast":
      return value === "more"
        ? t(VALUE.high)
        : value === "standard"
          ? t(VALUE.standard)
          : t(VALUE.system);
    case "paged.history.depth":
      return typeof value === "number"
        ? t(VALUE.steps, { count: formatCount(strings, value) })
        : String(value);
    case "paged.adaptiveWorkspace":
      return value === false ? t(VALUE.keepDocked) : t(VALUE.automatic);
    case "paged.keyboard.tabHidesPanels":
      return value === true ? t(VALUE.hidePanels) : t(VALUE.moveFocus);
    case "paged.modifierHints.always":
      return value === "always"
        ? t(VALUE.always)
        : value === "never"
          ? t(VALUE.never)
          : t(VALUE.firstFive);
    case "paged.view.calibration":
      return value === null || value === undefined
        ? t(VALUE.notCalibrated)
        : t(VALUE.calibrated);
  }
  if (typeof value === "boolean") return value ? t(VALUE.on) : t(VALUE.off);
  if (typeof value === "string") return value;
  if (typeof value === "number") return formatCount(strings, value);
  if (Array.isArray(value)) return t(VALUE.items, { count: value.length });
  return t(VALUE.custom);
}
