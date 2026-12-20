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

import type * as Api from "@paged-media/plugin-api";

import type { Disposable, Registrable } from "./types";

/**
 * Lifecycle handle the substrate passes into a panel. Bundles never
 * read this directly — the substrate wraps it so panel code only
 * sees the high-level `paged` handle. The contract's `PanelApi`.
 */
export type PanelApi = Api.PanelApi;

/**
 * Props every panel component receives: the editor handle (`paged`,
 * resolved to `PagedEditor` in the editor module) and the substrate's
 * lifecycle (`api`). The contract's `PanelProps`.
 */
export type PanelProps = Api.PanelProps;

/**
 * Declarative panel manifest. Panels are data: a stable id, a title, a
 * React component, and placement / visibility metadata — the contract's
 * `PanelContribution` (one definition, `@paged-media/plugin-api`) plus
 * the one field only the editor's own panels set.
 *
 * `source` is the contract's too: provenance, the display name of the
 * owning bundle, which the SDK adapter STAMPS from the manifest when a
 * bundle registers (whatever the bundle passed is overwritten). The
 * editor's built-in panels leave it unset, and `PanelHost` renders them
 * as `host`.
 */
export interface PanelContribution extends Api.PanelContribution {
  /** E6 — a DEVELOPER surface: kept out of the Window menu.
   *
   *  The menu listed every registered panel, so an end user browsing it
   *  found the REPL, the script editor and two panels titled "Swatch
   *  list (schema)" and "Structure (schema tree)" — which exist to give
   *  the schema tiers a real consumer for their tests. Four developer
   *  tools in a designer's Window menu, indistinguishable from the
   *  ninety real ones.
   *
   *  Since 2026-12-17 (editor ADR 207, amendment; ADR 1248) the app
   *  registers it only in a development build or when the page asks
   *  (`?debug=panels`): a production editor has no such panel, so the
   *  command palette, `openPanel` and a restored layout cannot reach it
   *  either. Where it is registered it stays out of the Window menu. */
  devOnly?: boolean;
  /** A product surface with no engine behind it yet (a concept or a
   *  "coming soon" card). Registered, like `devOnly`, only in a
   *  development build: a feature without engine support is omitted in
   *  production (editor ADR 207, amendment of 2026-12-17; ADR 1248,
   *  DL-D6). */
  unbacked?: boolean;
  /** UX audit F-18 — where the Window menu lists the panel: one of
   *  InDesign's categories, or `Workspace` for the few panels one click
   *  deep. Absent: derived from `defaultGroup` (PagedShell). */
  windowCategory?: WindowCategory;
  /** The panel opens where it is used (Edit ▸ Settings, Help, View ▸
   *  Diagnostics, a section of Properties): the Window menu has no row
   *  for it, and search finds it by its title (the Direct Layout brief's
   *  migration of the former Window ▸ Utilities; editor ADR 1248). */
  pointOfUse?: boolean;
  /** Other names a search finds the panel by: the names of the panels it
   *  replaced (Direct Layout PN-2; their ids are deprecated aliases of
   *  this one), in the editor's language. Its show command carries them
   *  as keywords, so the command palette and the panel picker both find
   *  "Page list" as Pages. */
  aliases?: readonly string[];
  /** Its name on a dock's tab, where the group and the tabs beside it say
   *  the rest ("Styles" beside "Library"; the Direct Layout brief's §03).
   *  The tab's tooltip, the menus and every message keep `title`. Absent:
   *  `title`. */
  tabTitle?: string;
}

/** The Window menu's sections, in their order: the direct panels, then a
 *  directory per task (the Direct Layout brief's 08.09; editor ADR 1248). */
export const WINDOW_CATEGORIES = [
  "Workspace",
  "Color",
  "Styles",
  "Type and tables",
  "Pages and layout",
  "Objects and images",
  "Interactive",
  "Data and automation",
  "Output and review",
  "Diagnostics",
] as const;

export type WindowCategory = (typeof WINDOW_CATEGORIES)[number];

/** A contract-authored panel registers here unchanged. */
export type _PanelRegistrable = Registrable<
  PanelContribution,
  Api.PanelContribution
>;

export type PanelRegistryEvent =
  | { kind: "registered"; contribution: PanelContribution }
  | { kind: "unregistered"; id: string };

export interface PanelRegistry extends Api.PanelRegistry {
  register(contribution: PanelContribution): Disposable;
  unregister(id: string): void;
  get(id: string): PanelContribution | undefined;
  list(): PanelContribution[];
  onChange(handler: (event: PanelRegistryEvent) => void): Disposable;
}

/**
 * Default in-memory `PanelRegistry`. Insertion order is preserved so
 * the substrate can rely on a deterministic mount sequence.
 */
export function createPanelRegistry(): PanelRegistry {
  const byId = new Map<string, PanelContribution>();
  const listeners = new Set<(event: PanelRegistryEvent) => void>();

  function emit(event: PanelRegistryEvent) {
    for (const fn of listeners) fn(event);
  }

  return {
    register(contribution) {
      if (byId.has(contribution.id)) {
        throw new Error(
          `PanelRegistry: id "${contribution.id}" already registered`,
        );
      }
      byId.set(contribution.id, contribution);
      emit({ kind: "registered", contribution });
      return {
        dispose() {
          if (byId.delete(contribution.id)) {
            emit({ kind: "unregistered", id: contribution.id });
          }
        },
      };
    },
    unregister(id) {
      if (byId.delete(id)) {
        emit({ kind: "unregistered", id });
      }
    },
    get(id) {
      return byId.get(id);
    },
    list() {
      return Array.from(byId.values());
    },
    onChange(handler) {
      listeners.add(handler);
      return {
        dispose() {
          listeners.delete(handler);
        },
      };
    },
  };
}
