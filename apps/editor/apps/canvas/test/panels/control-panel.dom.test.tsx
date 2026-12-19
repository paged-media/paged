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

// Control (paged.control): Customize the toolbar (study 22.05, editor ADR
// 1254), the bar's own Customize in a panel, for the current context.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { useRegistries } from "@paged-media/shell";
import {
  BAR_CONTEXT,
  barArrangementOf,
} from "@paged-media/shell/control-bar-ui";
import { useEffect } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { ControlPanel } from "../../src/panels/inspector/control-panel";
import { richScene, type RichScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

function Customize() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  return <ControlPanel />;
}

const mount = () => {
  // The bar's arrangement is stored; each test starts from none.
  localStorage.clear();
  return mountPanel(Customize, {
    id: "paged.control",
    scene: richScene,
  }) as Promise<H>;
};

const rows = (h: H) =>
  [...h.root.querySelectorAll("[data-customize-entry]")].map((e) =>
    e.getAttribute("data-customize-entry"),
  );

describe("Customize the toolbar", () => {
  test("nothing selected: the document bar's groups, in order", async () => {
    covers("panel:paged.control");
    const h = await mount();
    expect(h.root.querySelector("[data-customize-panel]")).not.toBeNull();
    expect(rows(h)).toEqual([
      "paged.layout.pages",
      "paged.layout.newObjects",
      "paged.layout.view",
    ]);
  });

  test("a frame: pin Rotation from search; it lands in the object bar's arrangement only", async () => {
    covers("panel:paged.control");
    const h = await mount();
    await h.select([h.scene.rect]);
    expect(rows(h)[0]).toBe("paged.layout.transform");
    const search = h.root.querySelector<HTMLInputElement>(
      "[data-customize-search]",
    )!;
    await h.user.type(search, "Rot");
    await h.settle();
    const from = h.mark();
    await h.click(
      h.root.querySelector('[data-pin-control="paged.layout.rotation"]')!,
    );
    expect(h.mutations(from)).toEqual([]);
    expect(barArrangementOf(h.scope).get()[BAR_CONTEXT.object]?.pins).toEqual([
      "paged.layout.rotation",
    ]);
    expect(barArrangementOf(h.scope).get()[BAR_CONTEXT.text]).toBeUndefined();
  });
});
