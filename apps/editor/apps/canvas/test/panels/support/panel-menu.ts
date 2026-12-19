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

// A panel's own menu, as a panel mounted alone draws it: its "⋯"
// (`PanelMenu`, packages/shell/src/layout/panel-menu.tsx). In a Direct
// Layout dock the same entries are in the group's "⋯".

import type { PanelHarness } from "../harness";

/** Open the panel's "⋯" and give the entry `selector` names. */
export async function panelMenuItem(
  h: Pick<PanelHarness, "root" | "user" | "act" | "settle">,
  selector: string,
): Promise<HTMLElement> {
  if (!document.querySelector(selector)) {
    const trigger = h.root.querySelector<HTMLElement>("[data-panel-menu]");
    if (!trigger) throw new Error("the panel has no menu");
    await h.act(() => trigger.focus());
    await h.user.keyboard("{Enter}");
    await h.settle();
  }
  const item = document.querySelector<HTMLElement>(selector);
  if (!item) throw new Error(`the panel's menu has no ${selector}`);
  return item;
}

/** What a panel's menu opens loads when it is asked for; loaded here
 *  before, it shows in the turn that asks. */
const parts = () =>
  Promise.all([
    import("../../../src/panels/pages/delete-pages-dialog"),
    import("../../../src/panels/pages/module/page-search"),
    import("../../../src/panels/structure/layer-options"),
  ]);

/** Choose the entry `selector` names. */
export async function choosePanelMenu(
  h: Pick<PanelHarness, "root" | "user" | "act" | "settle">,
  selector: string,
): Promise<void> {
  const item = await panelMenuItem(h, selector);
  await parts();
  // In act: what loads on demand is committed as soon as it is there.
  await h.act(() => h.user.click(item));
}

/** Close the menu without choosing. */
export async function closePanelMenu(
  h: Pick<PanelHarness, "user" | "settle">,
): Promise<void> {
  await h.user.keyboard("{Escape}");
  await h.settle();
}
