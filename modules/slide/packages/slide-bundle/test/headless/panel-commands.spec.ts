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

// The Slide and Deck panels' commands (Direct Layout 28.03, 28.06), on the
// real engine: Move to position moves the selected slide, one undo step,
// and leaves it where it is outside 1 to the slide count; the deck's fonts
// open the editor's Fonts panel.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { covers } from "@paged-media/test-kit";

import type { CommandContribution } from "@paged-media/plugin-api";
import { createHeadlessHost, type HeadlessHost } from "@paged-media/plugin-sdk";

import slideBundle from "../../src/index";
import { IMPORT_PPTX_COMMAND } from "../../src/object-model";
import { MOVE_SLIDE_TO_COMMAND, SHOW_FONTS_COMMAND } from "../../src/panels";

const ENGINE_ANCHOR = fileURLToPath(new URL("..", import.meta.url));
const FIXTURE = new URL(
  "../../../../slide-conformance/fixtures/placeholders.pptx",
  import.meta.url,
);
const P = "plugin:media.paged.slide";

let h: HeadlessHost;
const run = (id: string, payload: unknown) => {
  const c = h.contributions.find((x) => x.kind === "command" && x.id === id);
  if (!c) throw new Error(`${id} is not registered`);
  return (c.value as CommandContribution).handler(null, payload);
};
const index = async (slide: string) => {
  const v = await h.objects.get(slide, "index");
  return v.kind === "value" ? v.value : v;
};

beforeEach(async () => {
  h = await createHeadlessHost({ resolveFrom: ENGINE_ANCHOR });
  h.loadBundle(slideBundle);
  await h.objects.invoke(IMPORT_PPTX_COMMAND, {
    bytes: new Uint8Array(readFileSync(FIXTURE)),
    name: "placeholders.pptx",
  });
}, 60_000);
afterEach(() => h.dispose());

describe("the slide panels' commands, headless", () => {
  it("Move to position moves the slide there in one undo step, and nowhere outside the deck", async () => {
    covers("command:media.paged.slide.command.moveSlideTo");
    const slides = await h.objects.query(`${P}/slide`);
    expect(slides).toHaveLength(10);
    const fourth = slides[3]!;
    expect(await index(fourth)).toBe(4);
    for (const position of [0, 11, 2.5]) {
      await run(MOVE_SLIDE_TO_COMMAND, { slide: fourth, position });
      expect(await index(fourth)).toBe(4);
    }
    await run(MOVE_SLIDE_TO_COMMAND, { slide: fourth, position: 6 });
    expect(await index(fourth)).toBe(6);
    await h.host.document.undo();
    expect(await index(fourth)).toBe(4);
  });

  it("Fonts… opens the editor's Fonts panel where the host opens panels", async () => {
    covers("command:media.paged.slide.command.showFonts");
    const c = h.contributions.find(
      (x) => x.kind === "command" && x.id === SHOW_FONTS_COMMAND,
    );
    if (!h.host.supports("shell.openPanel@1")) {
      expect(c).toBeUndefined();
      return;
    }
    const opened: string[] = [];
    const real = h.host.shell.openPanel;
    (h.host.shell as { openPanel: (id: string) => void }).openPanel = (id) =>
      opened.push(id);
    try {
      await run(SHOW_FONTS_COMMAND, undefined);
    } finally {
      (h.host.shell as { openPanel: typeof real }).openPanel = real;
    }
    expect(opened).toEqual(["paged.fonts"]);
  });
});
