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

// THE DRIVERS' COMMON GROUND (editor ADR 1249, plan W0.4 "Harness").
//
// The Direct Layout drivers reach the editor the way a person with a
// screen reader does: by role and accessible name, and by `data-dl-id`
// where the brief gives a part a study or registration id. Never by a
// CSS class, a style, or a `data-*` hook of today's chrome: the same spec
// then runs against the legacy cockpit and against the Direct Layout
// shell, and a chrome rewrite moves no test.
//
// A driver takes a `Target`: the Playwright page (one editor on it), or
// an `EditorScope` (one of several editors on a page, a locale other than
// English). Lookups start at the scope's root; what a popup renders into
// the document body (a menu, a dialog, a flyout) is looked up on the page.

import type { Locator, Page } from "@playwright/test";

/** The names of the chrome's fixed parts, in the editor's language. */
export interface ChromeNames {
  /** The menu bar (`menubar`). */
  menuBar: string;
  /** The menus that hold the whole menus a narrow bar has no room for:
   *  the later ones, or all of them. */
  nestedMenus: readonly [string, string];
  /** The tool rail (`toolbar`). */
  tools: string;
  /** The rail's All tools button and the dialog it opens. */
  allTools: string;
  /** The All tools section of the tools this build does not ship. */
  unavailableTools: string;
  /** The legacy cockpit's right dock (`complementary`) and its tab list. */
  panels: string;
  /** The legacy cockpit's left dock (`complementary`). */
  leftPanels: string;
  /** The Direct Layout shell's right dock (`complementary`). */
  rightDock: string;
  /** The Direct Layout shell's left dock (`complementary`). */
  leftDock: string;
  /** The control bar (`group`, `toolbar` or `region`). */
  controlBar: string;
  /** The bar's button for what its width leaves no room for, and the panel
   *  (`dialog`) that button opens. */
  more: RegExp;
  moreControls: string;
  /** The control bar's first field: what it edits. */
  target: string;
  /** The trail of entered edit contexts and groups (`navigation`). */
  editContext: string;
  /** The Direct Layout document row's way to the document, its page and
   *  the selection (`navigation`). */
  location: string;
  /** A panel's close control: the legacy dock tab's button, the Direct
   *  Layout group's "More actions" menu item. */
  closePanel(panel: string): string;
  /** The Direct Layout group's menu of actions on its panel (a button). */
  panelActions(panel: string): string;
  /** The legacy cockpit's mode switcher (`toolbar`). */
  workflowModes: string;
  /** The Direct Layout header's workspace selector (a button), naming the
   *  workspace in use. */
  workspace(name: string): string;
}

/** English, the editor's source language (the `defineMessages` texts). */
const ENGLISH: ChromeNames = {
  menuBar: "Main menu",
  nestedMenus: ["More", "Menu"],
  tools: "Tools",
  allTools: "All tools",
  unavailableTools: "Unavailable in this build",
  panels: "Panels",
  leftPanels: "Left panels",
  rightDock: "Right dock",
  leftDock: "Left dock",
  controlBar: "Control bar",
  more: /^More · \d+$/,
  moreControls: "More controls",
  target: "Target",
  editContext: "Edit context",
  location: "Location",
  closePanel: (panel) => `Close ${panel}`,
  panelActions: (panel) => `More actions for ${panel}`,
  workflowModes: "Workflow mode",
  workspace: (name) => `Workspace: ${name}`,
};

/** German, as the editor's German catalogue words these names. The
 *  harness spec boots the editor in de-AT and finds each part by them, so
 *  a catalogue change that moves one fails there. */
const GERMAN: ChromeNames = {
  menuBar: "Hauptmenü",
  nestedMenus: ["Mehr", "Menü"],
  tools: "Werkzeuge",
  allTools: "Alle Werkzeuge",
  unavailableTools: "In dieser Version nicht verfügbar",
  panels: "Bedienfelder",
  leftPanels: "Linke Bedienfelder",
  rightDock: "Rechtes Dock",
  leftDock: "Linkes Dock",
  controlBar: "Steuerungsleiste",
  more: /^Mehr · \d+$/,
  moreControls: "Weitere Steuerelemente",
  target: "Ziel",
  editContext: "Bearbeitungskontext",
  location: "Position",
  closePanel: (panel) => `${panel} schließen`,
  panelActions: (panel) => `Weitere Aktionen für ${panel}`,
  workflowModes: "Arbeitsmodus",
  workspace: (name) => `Arbeitsbereich: ${name}`,
};

/** The chrome's names in `locale` (a BCP 47 tag): German for German, else
 *  English, the editor's own fallback for a language it has no catalogue
 *  for. */
export function chromeNames(locale: string): ChromeNames {
  return /^de(-|$)/i.test(locale) ? GERMAN : ENGLISH;
}

/** One editor on a page. */
export interface EditorScope {
  readonly page: Page;
  /** Where the editor's chrome is looked up: its root element, or the
   *  whole page when it is the only editor there. */
  readonly root: Page | Locator;
  readonly names: ChromeNames;
}

/** What every driver function takes. */
export type Target = Page | EditorScope;

/** The editor scope of `page` or of one editor's `root` on it, its chrome
 *  named in `locale` (English by default). */
export function editorScope(
  page: Page,
  options: { root?: Locator; locale?: string } = {},
): EditorScope {
  return {
    page,
    root: options.root ?? page,
    names: chromeNames(options.locale ?? "en"),
  };
}

export function scopeOf(target: Target): EditorScope {
  return "names" in target ? target : editorScope(target);
}

/** The part the brief identifies as `id` (a study or registration id,
 *  `data-dl-id`), in the target's editor. */
export function dlId(target: Target, id: string): Locator {
  const quoted = id.replace(/["\\]/g, "\\$&");
  return scopeOf(target).root.locator(`[data-dl-id="${quoted}"]`);
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A control's name: its label, or the label with a parenthesised unit or
 *  shortcut after it ("Leading (pt)", "Selection (V)"). */
export function labelled(label: string): RegExp {
  return new RegExp(`^${escapeRegExp(label)}(?:\\s*\\(.*\\))?$`, "u");
}

/** What a menu item's name may carry after its label: the key column
 *  ("⌘Z", "Ctrl+Shift+Z", "F7", "Delete") or a seam's "soon". */
const KEY_COLUMN =
  "(?:[⌃⌥⇧⌘].*|(?:Ctrl|Alt|Shift|Super|Win|Cmd)\\+.+|F\\d{1,2}|[A-Z0-9]|[A-Z][a-z]+|[^\\p{L}\\p{N}\\s].*|soon)";

/** A menu item's name: its label, then perhaps its key column. */
export function menuItemName(label: string): RegExp {
  return new RegExp(`^${escapeRegExp(label)}(?:\\s*${KEY_COLUMN})?$`, "u");
}

/** A located element's accessible name: `aria-label`, else the text of
 *  what `aria-labelledby` names, else its text. Enough for the chrome's
 *  landmarks, groups and tab lists, which are all named one of these ways. */
export async function accessibleName(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const label = el.getAttribute("aria-label");
    if (label) return label.trim();
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      return by
        .split(/\s+/)
        .map((id) => {
          const ref = document.getElementById(id);
          return (
            ref?.getAttribute("aria-label") ??
            ref?.textContent ??
            ""
          ).trim();
        })
        .filter(Boolean)
        .join(" ");
    }
    return (el.textContent ?? "").replace(/\s+/g, " ").trim();
  });
}

/** Every element `locator` matches. */
export async function all(locator: Locator): Promise<Locator[]> {
  const n = await locator.count();
  return Array.from({ length: n }, (_, i) => locator.nth(i));
}
