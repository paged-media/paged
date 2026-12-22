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

// The note over a list a module's edit context serves says whose content
// it is in words: the context's own label ("Image layers"), else its type
// in words, never the module's id (Direct Layout: no raw ids in panels).

import { afterEach, describe, expect, test } from "bun:test";
import { createBindingProviderRegistry } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { LayersPanel } from "../../src/panels/structure/layers-panel";
import { SwatchesPanel } from "../../src/panels/color/swatches-panel";
import { richScene } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";
import { settleTimers } from "./support/styles";

afterEach(unmountAll);

const PLUGIN = "media.paged.image";
const CONTEXT = "rasterImage";

/** The image editor's provider, serving the layers and swatches lists. */
function imageOwner() {
  const registry = createBindingProviderRegistry();
  registry.register({
    plugin: PLUGIN,
    contextType: CONTEXT,
    provider: {
      provides: { collections: ["layers", "swatches"] },
      readCollection: () => ({ kind: "rows", rows: [] }),
    },
  });
  registry.setContextActive(PLUGIN, CONTEXT, null, true);
  return registry;
}

const imageContext = {
  type: CONTEXT,
  entry: "doubleClick" as const,
  label: "Image",
  matches: () => false,
};

describe("the note over a list an edit context serves", () => {
  test("Layers names the context by its label, not by the module's id", async () => {
    covers("panel:paged.layers");
    const h = await mountPanel(LayersPanel, {
      id: "paged.layers",
      scene: richScene,
      bindingProviders: imageOwner(),
      registries: (r) => {
        r.editContexts.register(imageContext as never);
      },
    });
    await settleTimers(h);
    const note = h.root.querySelector("[data-layers-owner]");
    expect(note?.textContent).toBe("Image layers");
    expect(h.root.textContent).not.toContain(PLUGIN);
  });

  test("Swatches does the same; a context with no label is named by its type in words", async () => {
    covers("panel:paged.swatches");
    const h = await mountPanel(SwatchesPanel, {
      id: "paged.swatches",
      scene: richScene,
      bindingProviders: imageOwner(),
    });
    await settleTimers(h);
    const note = h.root.querySelector("[data-swatches-source]");
    expect(note?.textContent).toBe("Raster image swatches");
    expect(h.root.textContent).not.toContain(PLUGIN);
  });
});
