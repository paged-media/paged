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

// The verbs of slide masters and layouts (slide ADR 712) as commands: the
// Slide Master view (Presentations ▸ Slide master) and Reset Slide as palette
// commands with typed twins of the same id; listing, renaming, preserving
// and deleting layouts, inserting placeholders, a placeholder's text style
// and Change Layout as typed commands for scripts and the CLI (the view and
// the Slides panel run the same functions).

import type {
  BundleHost,
  Disposable,
  TypedCommandContribution,
} from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import { MASTERS } from "./messages.js";
import { routeExtras, type SlideMenuRow } from "./menu-routes.js";
import type { DeckModel } from "./model.js";
import { modelled, typed } from "./typed.js";

import appliedResult from "../schema/applied.result.json" with { type: "json" };
import presentedResult from "../schema/presented.result.json" with { type: "json" };
import emptyStruct from "../schema/empty.json" with { type: "json" };
import layoutsResult from "../schema/layouts.result.json" with { type: "json" };
import renameArgs from "../schema/rename-layout.args.json" with { type: "json" };
import preserveArgs from "../schema/set-preserve.args.json" with { type: "json" };
import layoutRefArgs from "../schema/layout-ref.args.json" with { type: "json" };
import insertPlaceholderArgs from "../schema/insert-placeholder.args.json" with { type: "json" };
import placeholderStyleArgs from "../schema/set-placeholder-style.args.json" with { type: "json" };
import changeLayoutArgs from "../schema/change-layout.args.json" with { type: "json" };
import slideRefArgs from "../schema/slide-ref.args.json" with { type: "json" };

const P = "media.paged.slide";
const C = `${P}.command`;

/** The Slide Master view (a module view in place of the canvas). */
export const MASTER_VIEW = `${P}.view.master`;

/** The palette commands (each with a typed twin of the same id). */
export const MASTER_CMD = {
  slideMaster: `${C}.slideMaster`,
  resetSlide: `${C}.resetSlide`,
} as const;

/** The typed commands only scripts run. */
export const MASTER_TYPED = {
  layouts: `${P}.layouts`,
  renameLayout: `${P}.renameLayout`,
  setPreserve: `${P}.setPreserve`,
  deleteLayout: `${P}.deleteLayout`,
  insertPlaceholder: `${P}.insertPlaceholder`,
  setPlaceholderStyle: `${P}.setPlaceholderStyle`,
  changeLayout: `${P}.changeLayout`,
} as const;

/** `[path, command, group, order, formerPaths]`: Presentations ▸ Slide
 *  master beside the Slide sorter (190), Reset slide after Delete slide
 *  (130), both in the Slide editing section (menu-routes.ts). */
export const MASTER_MENU: SlideMenuRow[] = [
  [
    "Presentations/Slide master",
    MASTER_CMD.slideMaster,
    "views",
    195,
    ["View/Slide Master"],
  ],
  [
    "Presentations/Reset slide",
    MASTER_CMD.resetSlide,
    "slide",
    135,
    ["Slide/Reset slide"],
  ],
];

export interface MasterDeps {
  /** The active slide's page id, or null. */
  activePage(): string | null;
  /** Whether a deck is open. */
  deckOpen(): boolean;
  /** Whether this host shows module views. */
  views: boolean;
}

/** The typed commands of masters and layouts, in the manifest's order. */
export function masterTypedCommands(
  host: BundleHost,
  deps: MasterDeps,
  model: DeckModel,
): TypedCommandContribution[] {
  const rows: [string, string, unknown, unknown][] = [
    [MASTER_CMD.resetSlide, t(MASTERS.resetSlide), slideRefArgs, appliedResult],
    [MASTER_TYPED.layouts, t(MASTERS.listLayouts), emptyStruct, layoutsResult],
    [
      MASTER_TYPED.renameLayout,
      t(MASTERS.renameLayout),
      renameArgs,
      appliedResult,
    ],
    [
      MASTER_TYPED.setPreserve,
      t(MASTERS.setPreserve),
      preserveArgs,
      appliedResult,
    ],
    [
      MASTER_TYPED.deleteLayout,
      t(MASTERS.deleteLayoutTyped),
      layoutRefArgs,
      appliedResult,
    ],
    [
      MASTER_TYPED.insertPlaceholder,
      t(MASTERS.insertPlaceholderTyped),
      insertPlaceholderArgs,
      appliedResult,
    ],
    [
      MASTER_TYPED.setPlaceholderStyle,
      t(MASTERS.setPlaceholderStyle),
      placeholderStyleArgs,
      appliedResult,
    ],
    [
      MASTER_TYPED.changeLayout,
      t(MASTERS.changeLayout),
      changeLayoutArgs,
      appliedResult,
    ],
  ];
  return [
    typed(
      MASTER_CMD.slideMaster,
      t(MASTERS.slideMaster),
      emptyStruct,
      presentedResult,
      () => {
        if (!deps.views || !host.supports("shell.views@1"))
          return { presented: false };
        const shown = host.shell.activeView() === MASTER_VIEW;
        return { presented: host.shell.showView(shown ? null : MASTER_VIEW) };
      },
    ),
    ...rows.map(([id, title, args, result]) =>
      modelled(model, id, title, args, result),
    ),
  ];
}

/** The palette commands and their menu entries. */
export function contributeMasterCommands(
  host: BundleHost,
  deps: MasterDeps,
  model: DeckModel,
): Disposable & { ids: ReadonlySet<string> } {
  const handles: Disposable[] = [];
  const ids = new Set<string>();
  const add = (
    id: string,
    title: string,
    when: () => boolean,
    handler: () => Promise<unknown> | unknown,
  ) => {
    ids.add(id);
    handles.push(
      host.contribute.command({
        id,
        title,
        category: "Slide",
        when,
        handler: async () => {
          try {
            await handler();
          } catch (e) {
            host.log.warn(
              `paged.slide ${id}: ${e instanceof Error ? e.message : String(e)}`,
            );
          }
        },
      }),
    );
  };
  if (deps.views)
    add(
      MASTER_CMD.slideMaster,
      t(MASTERS.slideMaster),
      () => deps.deckOpen() && host.supports("shell.views@1"),
      () => {
        const shown = host.shell.activeView() === MASTER_VIEW;
        host.shell.showView(shown ? null : MASTER_VIEW);
      },
    );
  add(
    MASTER_CMD.resetSlide,
    t(MASTERS.resetSlide),
    () => deps.deckOpen() && deps.activePage() !== null,
    () => model.run("resetSlide"),
  );
  for (const [path, command, group, order, formerPaths] of MASTER_MENU) {
    if (ids.has(command))
      handles.push(
        host.contribute.menu({
          path,
          command,
          group,
          order,
          formerPaths,
          ...routeExtras(path, group, formerPaths),
        }),
      );
  }
  return {
    ids,
    dispose() {
      for (const h of handles.splice(0).reverse()) h.dispose();
      ids.clear();
    },
  };
}
