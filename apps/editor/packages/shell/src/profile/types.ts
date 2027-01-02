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

// The editor profile: which bundles, modes and chrome regions an editor has,
// and what each region holds. It is data, resolved once before the shell
// renders (docs/composable-editor.md §5, the generalisation of solo mode,
// ADR 213). A profile names a preset it `extends` and adjusts it; the
// resolver expands the chain into a `ResolvedProfile` that has no gaps.

import type { Role } from "@paged-media/client";

import type { ModeCockpitSlots } from "../registries/mode";

/** The regions of the chrome, by stable id. */
export const REGION_IDS = [
  "header",
  "menubar",
  "context-toolbar",
  "tool-rail",
  "left",
  "canvas",
  "right",
  "panel-rail",
  "mode-bar",
  "palette",
  "context-menu",
  "form",
  "actions-bar",
  // The bottom shelf and the document row above the canvas (editor ADR
  // 1251; ADR 274, amendment of 2026-12-17). `mode-bar` stays an alias of
  // the shelf and `panel-rail` of the groups' tab strips: a profile that
  // hides either hides what took its place.
  "shelf",
  "document-row",
] as const;

export type RegionId = (typeof REGION_IDS)[number];

/**
 * One entry of a region. A string is an id from the registry the region
 * draws on: a command, panel or tool id, or, in the menu bar, a top-level
 * menu label. The object forms are layout, and `host` is a component the
 * embedding host registers.
 */
export type RegionItem =
  | string
  | { readonly kind: "separator" }
  | { readonly kind: "spacer" }
  | {
      readonly kind: "group";
      readonly id: string;
      readonly items: readonly RegionItem[];
    }
  | { readonly kind: "host"; readonly id: string };

/**
 * What a region holds. `"all"` keeps everything the registry offers, in
 * registry order: the editor as it is today. A list is an allow-list, in
 * the order given.
 */
export interface RegionSpec {
  readonly items: "all" | readonly RegionItem[];
}

/**
 * Selects entries of a region: an exact id, a glob (`paged.object.*`),
 * `first` or `last`, or an index.
 */
export type ItemMatcher = string | number;

/** An edit applied to a region after the preset chain is merged. */
export type RegionEdit =
  | {
      readonly region: RegionId;
      readonly op: "remove";
      readonly match: ItemMatcher;
    }
  | {
      readonly region: RegionId;
      readonly op: "insert";
      readonly items: readonly RegionItem[];
      readonly before?: ItemMatcher;
      readonly after?: ItemMatcher;
    }
  | {
      readonly region: RegionId;
      readonly op: "set";
      readonly items: readonly RegionItem[];
    };

/** One workflow mode a profile declares. */
export interface ProfileMode {
  readonly id: string;
  readonly title: string;
  readonly blurb?: string;
  readonly slots?: ModeCockpitSlots;
  readonly paletteSuggestions?: readonly string[];
  /** Context menus the mode keeps on the menu bar; `"*"` keeps all. */
  readonly menus?: readonly string[];
}

/** Canvas furniture. `titleBar` has no effect any more: the document row
 *  names the document, and a profile hides it as a region. */
export interface CanvasFurniture {
  readonly titleBar?: boolean;
  readonly rulers?: boolean;
  readonly thumbnails?: boolean;
  /** The canvas is a preview: it pans and zooms (a drag, a pinch, the
   *  zoom buttons) and never selects or edits. Default false. */
  readonly preview?: boolean;
}

/**
 * What a fill shape shows below the compact breakpoint
 * (`COMPACT_MAX_WIDTH_PX`, editor ADR 294): `form-first`, the form at full
 * width with the preview collapsed above it; `field-sheet`, the canvas at
 * full width with the active field in a sheet at the bottom. `null`: the
 * same layout at every width, as a desktop editor.
 */
export type CompactLayout = "form-first" | "field-sheet";

/** Which plugin bundles an editor activates. */
export type BundleSelection = "all" | readonly string[];

/**
 * One row of an application's menu: a command by its id, a divider, or a
 * submenu. The row's words, tick, key and state are the command's own
 * (its registered menu row's, else its title); `label` renames it here.
 */
export type ApplicationMenuRow =
  string | { readonly kind: "separator" } | NamedCommand | ApplicationMenu;

/** A command under the name it has here, English; shown translated
 *  (`menuLabel`). */
export interface NamedCommand {
  readonly command: string;
  readonly label: string;
}

/** A menu of an application's bar, or a submenu in one. */
export interface ApplicationMenu {
  /** The menu's name, English; shown translated (`menuLabel`). */
  readonly menu: string;
  readonly rows: readonly ApplicationMenuRow[];
}

/**
 * What makes an editor ONE program (editor ADR 1265): whose files it
 * keeps, what its menus are, and what it does by itself when it is the
 * page.
 */
export interface ApplicationSpec {
  /** A stable name: `sheet`. */
  readonly id: string;
  /** The document kind that answers New, Open, Save and Undo (ADR 1266),
   *  by its contribution id. Absent: a Paged document. */
  readonly documentKind?: string;
  /** The menu bar, in order. What it does not name is not on the bar.
   *  Absent: the editor's own menus, as the `menubar` region keeps them. */
  readonly menus?: readonly ApplicationMenu[];
  /** The commands of the header's Export button: the first is the button
   *  itself, the others its menu. None: no button. Absent: the PDF export,
   *  and the exports registered for the File menu. */
  readonly exports?: readonly string[];
  /** Commands with a button of their own in the header, before Export:
   *  what the program is opened for beside editing (a presentation's
   *  Present). Absent: none. */
  readonly actions?: readonly NamedCommand[];
  /** When the editor is the page: keep the local library. Default false. */
  readonly library?: boolean;
  /** When the editor is the page: keep a recovery journal (ADR 1204).
   *  Default false. */
  readonly recovery?: boolean;
  /** `closed`: the side docks are closed the first time the application
   *  starts, and open with the panel a command or the Window menu shows.
   *  Its own arrangement: what the docks open with in place of the
   *  editor's (editor ADR 1268). Absent: they show the mode's panels. */
  readonly docks?: "closed" | ApplicationDocks;
  /** With nothing selected the control bar says what the next object is
   *  painted with, and changes it: an application one draws in. Default
   *  false. */
  readonly newObjects?: boolean;
  /** `document`: what one types in is the document, as in a word processor.
   *  The caret is never given up (by Escape, by a click beside the text),
   *  a drag with the Type tool draws no frame, and a document opens at a
   *  size to read it. Absent: text is in frames, and leaving it selects
   *  its frame. */
  readonly text?: "document";
  /** `system`: on a Mac Option and an arrow move the caret a word, Command
   *  and an arrow to the line's ends, as everywhere on the system. Absent:
   *  InDesign's keys. `text: "document"` brings them along. */
  readonly caretKeys?: "system";
}

/** The panels an application's docks open with: by side, the groups from
 *  the top, each the panels of its tabs, the first one shown. A side that
 *  is absent or empty has no dock until a panel opens there. */
export interface ApplicationDocks {
  readonly left?: readonly (readonly string[])[];
  readonly right?: readonly (readonly string[])[];
  /** How wide a dock opens (CSS px), until the person sizes it. Absent: as
   *  the editor's. */
  readonly width?: { readonly left?: number; readonly right?: number };
}

/** An editor profile as a host or a preset writes it. */
export interface EditorProfile {
  /** The preset this profile starts from. */
  readonly extends?: string;
  /** Product name: the mode title and the title-bar badge. */
  readonly title?: string;
  readonly blurb?: string;
  /** Plugin bundles to activate, by manifest id. */
  readonly bundles?: BundleSelection;
  /** HOST panels registered; plugin panels arrive with their bundle. */
  readonly panels?: "all" | readonly string[];
  /** Workflow modes; `"all"` keeps the application's own set. */
  readonly modes?: "all" | readonly ProfileMode[];
  /** Regions. An absent key inherits the preset's; `null` removes it. */
  readonly regions?: Partial<Record<RegionId, RegionSpec | null>>;
  /** Region edits, applied in order after the chain is merged. */
  readonly adjust?: readonly RegionEdit[];
  readonly canvas?: CanvasFurniture;
  /** The size of the document created at start when none is open. */
  readonly documentSizePt?: readonly [number, number];
  /** Suffix that separates this profile's stored layout and mode. */
  readonly storageScope?: string;
  /** Feature switches seeded at start, by feature id or glob
   *  (`command:paged.object.*`, `chrome:rulers`); docs/composable-editor.md §6. */
  readonly features?: Readonly<Record<string, boolean>>;
  /** The session's role (docs/composable-editor.md §7.6): what the engine
   *  lets this editor do to a template. Not stored in the document. */
  readonly role?: Role;
  /** The layout below the compact breakpoint (editor ADR 294). Absent
   *  inherits the preset's; `null` keeps the desktop layout. */
  readonly compact?: CompactLayout | null;
  /** The program this editor is (editor ADR 1265). Absent inherits the
   *  preset's; `null` makes it the general editor again. */
  readonly application?: ApplicationSpec | null;
}

/**
 * A region after resolution. `all` keeps every registry entry except those
 * `exclude` matches, followed by `append`; `list` is an exact allow-list.
 */
export type ResolvedRegion =
  | {
      readonly kind: "all";
      readonly exclude: readonly ItemMatcher[];
      readonly append: readonly RegionItem[];
    }
  | { readonly kind: "list"; readonly items: readonly RegionItem[] };

/** A profile with its chain expanded and every field present. */
export interface ResolvedProfile {
  /** The presets that were expanded, outermost last. */
  readonly chain: readonly string[];
  readonly title: string | null;
  readonly blurb: string | null;
  readonly bundles: BundleSelection;
  readonly panels: "all" | readonly string[];
  readonly modes: "all" | readonly ProfileMode[];
  /** Every region id is present; `null` means not rendered. */
  readonly regions: Readonly<Record<RegionId, ResolvedRegion | null>>;
  readonly canvas: Required<CanvasFurniture>;
  readonly documentSizePt: readonly [number, number] | null;
  readonly storageScope: string;
  /** Every layer's switches, base first; a later key overrides. */
  readonly features: Readonly<Record<string, boolean>>;
  readonly role: Role;
  readonly compact: CompactLayout | null;
  readonly application: ApplicationSpec | null;
}

/** Something about a profile that was ignored, with where it was. */
export interface ProfileProblem {
  /** A dotted path into the profile, e.g. `regions.menubar.items[2]`. */
  readonly path: string;
  readonly message: string;
  /**
   * The problems a host must not start an editor with (ADR 274, amendment
   * of 2026-12-17): `extends` names no preset, or a preset chain returns to
   * itself. The chain then ends there and the profile resolves to the base,
   * the full editor; an embed refuses to mount instead. So it does for a
   * role that is none (`unknownRole`, amendment of 2026-12-30): ignored, the
   * session would run in the preset's.
   */
  readonly code?: "unknownPreset" | "presetCycle" | "unknownRole";
  /** The preset named where the chain ended. */
  readonly preset?: string;
  /** The closest known name by edit distance: a preset, a role, a key of
   *  the profile, a region. */
  readonly suggestion?: string | null;
}
