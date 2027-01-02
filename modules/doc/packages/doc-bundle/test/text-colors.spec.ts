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

import { describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import { setTextColor } from "../src/word/colors";

const RED = "Color/docx-FF0000";

function host(start: number, end: number) {
  const sent: unknown[] = [];
  const fake = {
    text: {
      selection: () => ({ storyId: "s", start, end }),
      format: async (writes: unknown) => void sent.push({ format: writes }),
    },
    document: { mutate: async (m: unknown) => void sent.push(m) },
  };
  return { host: fake as unknown as BundleHost, sent };
}

const write = {
  path: "characterFillColor",
  value: { type: "colorRef", value: RED },
};
const make = {
  op: "createSwatch",
  args: {
    spec: {
      selfId: RED,
      name: "docx FF0000",
      space: "RGB",
      value: [255, 0, 0],
    },
  },
};

describe("a text colour of an application of Word files", () => {
  it("is the document's swatch once it has one", async () => {
    const { host: h, sent } = host(0, 4);
    await setTextColor(h, [{ selfId: RED, name: "docx FF0000" }], RED);
    expect(sent).toEqual([{ format: [write] }]);
  });

  it("is made with the first text that takes it, in one step", async () => {
    const { host: h, sent } = host(0, 4);
    await setTextColor(h, [], RED);
    expect(sent).toEqual([
      {
        op: "batch",
        args: {
          ops: [
            make,
            {
              op: "formatText",
              args: { storyId: "s", start: 0, end: 4, writes: [write] },
            },
          ],
        },
      },
    ]);
  });

  it("at a caret is held for what is typed next", async () => {
    const { host: h, sent } = host(2, 2);
    await setTextColor(h, [], RED);
    expect(sent).toEqual([make, { format: [write] }]);
  });
});
