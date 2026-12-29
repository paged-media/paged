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

// A panel's colour field: the swatch by its name, never its id, and the one
// swatch chooser under it.

import { afterEach, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { StrokePanel } from "../../src/panels/appearance/stroke-panel";
import { richScene } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

test("names the swatch, offers the document's, writes the one chosen; Escape closes it and None clears", async () => {
  covers("panel:paged.stroke");
  const h = await mountPanel(StrokePanel, {
    id: "paged.stroke",
    scene: richScene,
  });
  await h.select([h.scene.rect]);
  const field = () => h.field("frameStrokeColor");
  const face = () =>
    field().querySelector<HTMLButtonElement>("[data-swatch-field-face]")!;
  const choices = () => field().querySelector("[data-swatch-field-choices]");
  expect(face().textContent).toBe("None");
  expect(field().querySelector("input")).toBeNull();

  await h.click(face());
  expect(face().getAttribute("aria-expanded")).toBe("true");
  await h.user.keyboard("{Escape}");
  expect(choices()).toBeNull();
  expect(document.activeElement).toBe(face());

  await h.click(face());
  const from = h.mark();
  await h.click(field().querySelector('[data-swatch-id="Color/Black"]')!);
  expect(h.mutations(from)).toHaveLength(1);
  expect(choices()).toBeNull();
  expect(face().textContent).toBe("Black");
  expect(face().textContent).not.toContain("Color/");

  await h.click(face());
  await h.click(field().querySelector("[data-swatch-none]")!);
  expect(face().textContent).toBe("None");
});
