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

// The Layers list of a picture (image ADR 498, editor ADR 1268): the module
// says which layer is the current one and hears which one is chosen, and the
// rows have nothing of a page's layers where the picture is the document.

import { afterEach, describe, expect, test } from "bun:test";
import { createBindingProviderRegistry } from "@paged-media/plugin-sdk";
import { useEditContextStack } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";
import { useEffect } from "react";

import { LayersPanel } from "../../src/panels/structure/layers-panel";
import { richScene } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";
import { settleTimers } from "./support/styles";

afterEach(unmountAll);

const PLUGIN = "media.paged.image";
const CONTEXT = "rasterImage";

/** A picture's two layers; `current` is the one its edits go to. */
function pictureLayers() {
  const registry = createBindingProviderRegistry();
  const picture = { current: "ink", chosen: [] as unknown[] };
  registry.register({
    plugin: PLUGIN,
    contextType: CONTEXT,
    provider: {
      provides: { collections: ["layers"], currentRows: ["layers"] },
      readCollection: () => ({
        kind: "rows",
        rows: ["ink", "paper"].map((id) => ({
          selfId: id,
          name: id,
          visible: true,
          locked: false,
          printable: true,
          current: id === picture.current,
        })) as never,
      }),
      chooseRow(request) {
        picture.chosen.push(request);
        picture.current = request.id;
        registry.notifyChanged(PLUGIN, CONTEXT);
      },
    },
  });
  registry.setContextActive(PLUGIN, CONTEXT, null, true);
  return { picture, registry };
}

let enter: ((stays: boolean) => void) | null = null;

function Layers() {
  const stack = useEditContextStack();
  useEffect(() => {
    enter = (stays) =>
      void stack.enter(
        { type: CONTEXT, label: "Image" } as never,
        { kind: "rectangle", id: "r" } as never,
        undefined,
        { stays },
      );
  });
  return <LayersPanel />;
}

async function mount(stays: boolean) {
  const { picture, registry } = pictureLayers();
  const h = await mountPanel(Layers, {
    id: "paged.layers",
    scene: richScene,
    bindingProviders: registry,
  });
  await h.act(() => enter!(stays));
  await settleTimers(h);
  const row = (id: string) =>
    h.root.querySelector<HTMLElement>(`[data-list-row="${id}"]`)!;
  const current = () =>
    h.root
      .querySelector('[role="treeitem"][aria-selected="true"]')
      ?.querySelector("[data-list-row]")
      ?.getAttribute("data-list-row");
  const menu = async () => {
    await h.click(h.root.querySelector('[data-row-menu-button="layer:ink"]')!);
    return [...h.root.querySelectorAll("[data-row-menu-item]")].map(
      (i) => i.textContent ?? "",
    );
  };
  return { current, h, menu, picture, row };
}

describe("the layers of a picture", () => {
  test("the module's current one is shown, and a choice goes to the module", async () => {
    covers("panel:paged.layers");
    const { current, h, picture, row } = await mount(true);
    expect(current()).toBe("ink");
    await h.click(row("paper"));
    await settleTimers(h);
    expect(picture.chosen).toContainEqual({
      collection: "layers",
      id: "paper",
    });
    expect(current()).toBe("paper");

    // The module's own change (an undo, a new layer) shows as well.
    await h.click(row("ink"));
    await settleTimers(h);
    expect(current()).toBe("ink");
  });

  test("have no colour and no page's choices where the picture is the document", async () => {
    const own = await mount(true);
    expect(own.h.root.querySelector("[data-layer-colour]")).toBeNull();
    const words = /print|selection|options/i;
    const offered = await own.menu();
    expect(offered.length).toBeGreaterThan(2);
    expect(offered.filter((i) => words.test(i))).toEqual([]);

    const inFrame = await mount(false);
    expect(inFrame.h.root.querySelector("[data-layer-colour]")).not.toBeNull();
    expect((await inFrame.menu()).filter((i) => words.test(i))).not.toEqual([]);
  });
});
