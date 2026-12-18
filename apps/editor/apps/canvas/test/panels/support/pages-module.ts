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

// What the Pages module's tests share: the page commands registered as the
// app registers them (Add page / Insert after, Append, and their key), a
// document of N pages, and reading the pages back from the engine.

import type { ShellRegistries } from "@paged-media/shell";

import {
  addPage,
  appendPage,
  buildInsertCommands,
  INSERT_KEYBINDINGS,
  insertOptionsOf,
  type InsertReport,
} from "../../../src/commands/insert";
import type { PanelHarness } from "../harness";
import { apply, type SceneBuilder } from "../fixtures";

export interface PageRow {
  selfId: string;
  name?: string;
  appliedMaster?: string | null;
  overrideList?: string[];
}

/** The insert commands, with the app's page handlers, and their keys. */
export function registerPageCommands(
  r: ShellRegistries,
  reports: Array<[string, string]> = [],
): void {
  const report: InsertReport = (severity, message) =>
    void reports.push([severity, message]);
  const none = () => undefined;
  for (const c of buildInsertCommands({
    textFrame: none,
    rectangle: none,
    ellipse: none,
    line: none,
    table: none,
    deletePage: none,
    placeImage: none,
    generateImage: none,
    facingPages: none,
    newPage: (p, payload) => addPage(p, report, insertOptionsOf(payload)),
    appendPage: (p, payload) => appendPage(p, report, insertOptionsOf(payload)),
  }))
    r.commands.register(c);
  for (const k of INSERT_KEYBINDINGS) r.keybindings.register(k);
}

export async function pagesOf(h: PanelHarness<unknown>): Promise<PageRow[]> {
  return (await h.client.collection("pages")) as PageRow[];
}

/** "MasterSpread/uB" and "uB" name the same master. */
export const bare = (ref: string | null | undefined) =>
  ref ? ref.slice(ref.lastIndexOf("/") + 1) : null;

/** A blank document grown to `count` pages, all on master A ("um"). */
export function pagesScene(
  count: number,
  more?: (
    pages: PageRow[],
    mutate: (m: unknown) => Promise<unknown>,
  ) => Promise<void>,
): SceneBuilder<{ pageIds: string[] }> {
  return async ({ client, handle }) => {
    const first = String(handle.pageIds[0]);
    const mutate = (m: unknown) => apply(client, m as never);
    if (count > 1)
      await mutate({
        op: "batch",
        args: {
          ops: Array.from({ length: count - 1 }, () => ({
            op: "insertPage",
            args: { afterPageId: first, masterId: "um" },
          })),
        },
      });
    let pages = (await client.collection("pages")) as PageRow[];
    if (more) {
      await more(pages, mutate);
      pages = (await client.collection("pages")) as PageRow[];
    }
    return { pageIds: pages.map((p) => p.selfId) };
  };
}

/** Wait until the camera stops moving (a tween runs frame by frame). */
export async function settleCamera(h: PanelHarness<unknown>): Promise<void> {
  let last = JSON.stringify(h.paged.camera.camera);
  for (let i = 0; i < 100; i++) {
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
    const now = JSON.stringify(h.paged.camera.camera);
    if (now === last && i > 2) return;
    last = now;
  }
}
