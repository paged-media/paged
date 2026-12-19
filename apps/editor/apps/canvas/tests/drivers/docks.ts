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

// THE DOCK DRIVER. A dock is a `complementary` landmark named for its
// place: "Panels" and "Left panels" in the legacy cockpit, "Right dock"
// and "Left dock" in the Direct Layout shell. A spec that asks where a
// panel is asks for its side (`sideOf`), which reads the same on both. A
// panel group is a `tablist` of panel tabs. The legacy cockpit has one
// group per dock; Direct Layout stacks several in each (editor ADR 1248,
// superseding ADR 002, 265 and 271). Both answer the same questions here.

import type { Locator } from "@playwright/test";

import * as panels from "./panels";
import { accessibleName, all, scopeOf, type Target } from "./scope";

export type Side = "left" | "right";

/** The side of the dock named `name` (either shell's name), or null for a
 *  landmark that is not a dock. */
export function side(target: Target, name: string | null): Side | null {
  const { names } = scopeOf(target);
  if (name === names.panels || name === names.rightDock) return "right";
  if (name === names.leftPanels || name === names.leftDock) return "left";
  return null;
}

/** The dock on `at`, on either shell. */
export function onSide(target: Target, at: Side): Locator {
  const { root, names } = scopeOf(target);
  const [legacy, direct] =
    at === "right"
      ? [names.panels, names.rightDock]
      : [names.leftPanels, names.leftDock];
  return root
    .getByRole("complementary", { name: legacy, exact: true })
    .or(root.getByRole("complementary", { name: direct, exact: true }));
}

/** The docks on screen, by name. */
export async function list(target: Target): Promise<string[]> {
  const names: string[] = [];
  for (const dock of await all(
    scopeOf(target).root.getByRole("complementary"),
  )) {
    if (await dock.isVisible()) names.push(await accessibleName(dock));
  }
  return names;
}

/** The dock named `name`. */
export function dock(target: Target, name: string): Locator {
  return scopeOf(target).root.getByRole("complementary", { name, exact: true });
}

/** The panel groups (tab lists) of the dock named `name`, by name. */
export async function groups(target: Target, name: string): Promise<string[]> {
  const out: string[] = [];
  for (const list of await all(dock(target, name).getByRole("tablist"))) {
    out.push(await accessibleName(list));
  }
  return out;
}

/** The panel tabs of the group named `group`, in order. */
export async function tabs(target: Target, group: string): Promise<string[]> {
  const list = scopeOf(target).root.getByRole("tablist", {
    name: group,
    exact: true,
  });
  const out: string[] = [];
  for (const t of await all(list.getByRole("tab"))) {
    out.push(await accessibleName(t));
  }
  return out;
}

/** The name of the ancestor of `panel`'s tab that has `role`, or null. */
async function enclosing(
  target: Target,
  panel: string,
  role: "tablist" | "complementary",
): Promise<string | null> {
  const t = panels.tab(target, panel);
  if ((await t.count()) === 0) return null;
  const holder = t
    .first()
    .locator(
      `xpath=ancestor::*[@role="${role}"${role === "complementary" ? " or self::aside" : ""}][1]`,
    );
  if ((await holder.count()) === 0) return null;
  return accessibleName(holder);
}

/** The group that holds panel `panel` (its tab list's name), or null when
 *  the panel has no tab. */
export function groupOf(target: Target, panel: string): Promise<string | null> {
  return enclosing(target, panel, "tablist");
}

/** The dock that holds panel `panel`, or null. */
export function dockOf(target: Target, panel: string): Promise<string | null> {
  return enclosing(target, panel, "complementary");
}

/** The side of the dock that holds panel `panel`, or null. */
export async function sideOf(
  target: Target,
  panel: string,
): Promise<Side | null> {
  return side(target, await dockOf(target, panel));
}
