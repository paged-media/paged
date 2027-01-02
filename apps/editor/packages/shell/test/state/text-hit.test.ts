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

import { describe, expect, test } from "bun:test";

import type { CanvasClient, PageId } from "@paged-media/client";

import { setApplication } from "../../src/state/documents/document-kind";
import { createEditorScope } from "../../src/state/editor-scope";
import { pressHit } from "../../src/state/text-hit";

const PAGE = "p1" as PageId;
const FRAME = { kind: "textFrame", id: "f" };

/** A Letter page with 72 pt margins, and text in all of them. */
function textPage() {
  const asked: Array<[number, number]> = [];
  const client = {
    async collection() {
      return [
        {
          selfId: PAGE,
          sizePt: [612, 792],
          marginTopPt: 72,
          marginLeftPt: 72,
          marginBottomPt: 72,
          marginRightPt: 72,
        },
      ];
    },
    async send(m: { payload: { docPoint: [number, number] } }) {
      const [x, y] = m.payload.docPoint;
      asked.push([x, y]);
      const inText = x > 72 && x < 540 && y > 72 && y < 720;
      return {
        kind: "hitResult",
        payload: inText
          ? { element: FRAME, storyId: "s1", offsetWithinStory: 4 }
          : { element: null, storyId: null, offsetWithinStory: null },
      };
    },
  } as unknown as CanvasClient;
  return { client, asked };
}

function wordProcessor() {
  const scope = createEditorScope();
  setApplication(scope, {
    id: "words",
    documentKind: "words.file",
    text: "document",
  });
  return scope;
}

describe("a press on a page whose text is the document", () => {
  test("in the margin it is the line's beside it", async () => {
    const { client, asked } = textPage();
    const at = (x: number, y: number) =>
      pressHit(client, wordProcessor(), PAGE, [x, y], "text");
    expect((await at(20, 300))?.element).toEqual(FRAME as never);
    expect(asked).toEqual([
      [20, 300],
      [72.5, 300],
    ]);
    expect((await at(600, 780))?.element).toEqual(FRAME as never);
    expect(asked.at(-1)).toEqual([539.5, 719.5]);
  });

  test("on the text it is asked once", async () => {
    const { client, asked } = textPage();
    await pressHit(client, wordProcessor(), PAGE, [100, 300], "text");
    expect(asked).toHaveLength(1);
  });

  test("a publication's margin has no text, and an object is no line", async () => {
    const { client, asked } = textPage();
    const plain = createEditorScope();
    expect(
      (await pressHit(client, plain, PAGE, [20, 300], "text"))?.element,
    ).toBeNull();
    expect(
      (await pressHit(client, wordProcessor(), PAGE, [20, 300], "any"))
        ?.element,
    ).toBeNull();
    expect(asked).toHaveLength(2);
  });
});
