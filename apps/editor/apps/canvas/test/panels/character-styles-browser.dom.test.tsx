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

// The Styles browser's character face (the brief's 16.02), headless over
// the real engine: at a caret the panel and the bar choose the style of
// the NEXT TEXT through one held state, so the same choice made on either
// gives the typed word the same run.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { FindHit, Mutation, WorkerToMain } from "@paged-media/client";

import { DesignControlBar } from "../../src/cockpit/control-bar";
import {
  CharacterStylesPanel,
  NO_CHARACTER_STYLE,
} from "../../src/panels/styles/character-styles-panel";
import { insertAt } from "../../src/ui/useTextEditing";
import {
  apply,
  textScene,
  type SceneBuilder,
  type TextScene,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { choosePanelMenu } from "./support/panel-menu";

afterEach(() => unmountAll());

interface Scene extends TextScene {
  emphasis: string;
}

/** "Hello world / Second paragraph" in roman, and an Emphasis style that
 *  sets italic. */
const scene: SceneBuilder<Scene> = async (ctx) => {
  const text = await textScene(ctx);
  await apply(ctx.client, {
    op: "createCharacterStyle",
    args: { selfId: "CharacterStyle/Emphasis", name: "Emphasis" },
  } as Mutation);
  await apply(ctx.client, {
    op: "set",
    args: {
      address: "style:character/CharacterStyle/Emphasis",
      path: "characterFontStyle",
      value: { type: "text", value: "Italic" },
    },
  } as Mutation);
  return { ...text, emphasis: "CharacterStyle/Emphasis" };
};

type H = PanelHarness<Scene>;

function Both() {
  return (
    <>
      <DesignControlBar />
      <CharacterStylesPanel />
    </>
  );
}

/** After "Hello world". */
const CARET = 11;
const WORD = "grain";

const range = (h: H, a: number, b: number) =>
  `storyRange:${h.scene.storyId}@${a}..${b}`;

async function found(h: H, text: string): Promise<number> {
  const reply = (await h.client.send({
    kind: "requestFindText",
    payload: { spec: { find: text } },
  } as never)) as WorkerToMain;
  return (reply.payload as { hits: FindHit[] }).hits.length;
}

/** Types the word at the caret the way the canvas does, reads the run it
 *  made and the roman text before it, then undoes the insertion. */
async function typeAndRead(h: H) {
  await h.act(() =>
    insertAt(
      h.client,
      h.paged.contentSelection.contentSelection!,
      WORD,
      h.paged.contentSelection.setContentSelection,
    ),
  );
  await h.settle();
  expect(await found(h, WORD)).toBe(1);
  const run = {
    style: await h.get(
      range(h, CARET, CARET + WORD.length),
      "appliedCharacterStyle",
    ),
    before: await h.get(range(h, 0, CARET), "appliedCharacterStyle"),
  };
  await h.act(() => h.client.undo());
  expect(await found(h, WORD)).toBe(0);
  return run;
}

describe("Styles browser: character styles", () => {
  test("DL-16.02 — at a caret, Emphasis chosen in the panel and in the bar gives the typed word the same italic run; the preceding roman text keeps no character style", async () => {
    covers("panel:paged.character-styles");
    const h = await mountPanel(Both, {
      id: "paged.character-styles",
      scene,
    });
    const before = await h.get(range(h, 0, CARET), "appliedCharacterStyle");

    // The panel: the row holds the style for the next text.
    await h.caret(h.scene.storyId, CARET);
    let mark = h.mark();
    await h.click(
      h.root.querySelector(`[data-apply-item="${h.scene.emphasis}"]`)!,
    );
    expect(h.mutations(mark)).toEqual([]);
    const next = h.root.querySelector<HTMLElement>("[data-next-text]")!;
    expect(next.getAttribute("data-next-text")).toBe(h.scene.emphasis);
    expect(next.textContent).toContain(
      "Only characters typed from this point take Emphasis.",
    );
    // The bar shows the same held style.
    const bar = h.root.querySelector<HTMLSelectElement>(
      '[data-control-field="character-style"]',
    )!;
    expect(bar.value).toBe(h.scene.emphasis);
    const panelTrial = await typeAndRead(h);
    expect(panelTrial.style).toEqual({ type: "text", value: h.scene.emphasis });
    expect(panelTrial.before).toEqual(before);

    // The bar: the same choice, the same run.
    await h.caret(h.scene.storyId, CARET);
    mark = h.mark();
    await h.choose(
      h.root.querySelector<HTMLSelectElement>(
        '[data-control-field="character-style"]',
      )!,
      h.scene.emphasis,
    );
    expect(h.mutations(mark)).toEqual([]);
    expect(
      h.root.querySelector("[data-next-text]")?.getAttribute("data-next-text"),
    ).toBe(h.scene.emphasis);
    const barTrial = await typeAndRead(h);
    expect(barTrial).toEqual(panelTrial);
  });

  test("over a range, Clear style takes the character style off and nothing else", async () => {
    covers("panel:paged.character-styles");
    const h = await mountPanel(CharacterStylesPanel, {
      id: "paged.character-styles",
      scene,
    });
    await h.selectText(h.scene.storyId, 0, 5);
    await h.click(
      h.root.querySelector(`[data-apply-item="${h.scene.emphasis}"]`)!,
    );
    expect(await h.get(range(h, 0, 5), "appliedCharacterStyle")).toEqual({
      type: "text",
      value: h.scene.emphasis,
    });
    const mark = h.mark();
    await choosePanelMenu(h, '[data-cockpit-action="clear-character-style"]');
    expect(h.mutations(mark)).toEqual([
      {
        op: "set",
        args: {
          address: range(h, 0, 5),
          path: "appliedCharacterStyle",
          value: { type: "text", value: NO_CHARACTER_STYLE },
        },
      },
    ] as never);
    expect(await h.get(range(h, 0, 5), "appliedCharacterStyle")).toEqual({
      type: "text",
      value: NO_CHARACTER_STYLE,
    });
  });
});
