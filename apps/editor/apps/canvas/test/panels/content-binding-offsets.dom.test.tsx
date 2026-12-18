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

// A content-scope binding addresses the text the selection covers, past
// the first paragraph break too. The selection counts content offsets (a
// paragraph break takes one, UTF-8 bytes); a story range counts the
// story's characters with no separator (engine ADR 1390). Both shell
// hooks a panel reads through, `useBindings` (the catalog leaves, the
// control bar's cluster) and `useObjectProperty` (the schema fields of
// the Paragraph and Character panels, Properties and the bar), read and
// write the paragraph the caret is in. Over the real engine.

import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation, Value } from "@paged-media/client";
import {
  stepsFromObjectWrite,
  toPagedScript,
  useBindings,
  useObjectProperty,
  type PagedAction,
} from "@paged-media/shell";

import { ParagraphPanel } from "../../src/panels/type/paragraph-panel";
import {
  apply,
  TEXT,
  tableScene,
  textScene,
  type SceneBuilder,
  type TableScene,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

interface Scene {
  storyId: string;
}

/** Four paragraphs, the third short, a non-ASCII letter in the first:
 *  "Hellö world" / "Second paragraph" / "Third" / "Fourth paragraph".
 *  Story characters: 0–11, 11–27, 27–32, 32–48. Content offsets (bytes,
 *  one per break): 0–12, 13–29, 30–35, 36–52. */
const fourParagraphs: SceneBuilder<Scene> = async (ctx) => {
  const scene = await textScene(ctx);
  const { client } = ctx;
  await apply(client, {
    op: "insertText",
    args: {
      storyId: scene.storyId,
      offset: TEXT.length,
      text: "\nThird\nFourth paragraph",
    },
  } as Mutation);
  // "Hello" becomes "Hellö": one character, two bytes.
  await apply(client, {
    op: "deleteRange",
    args: { storyId: scene.storyId, start: 4, end: 5 },
  } as Mutation);
  await apply(client, {
    op: "insertText",
    args: { storyId: scene.storyId, offset: 4, text: "ö" },
  } as Mutation);
  return { storyId: scene.storyId };
};

/** Content offsets of the caret in "Thi|rd", of the range "Third" and of
 *  the caret at the end of "Second paragraph" (story character 27, where
 *  "Third" starts too). */
const IN_THIRD = 33;
const THIRD = [30, 35] as const;
const END_OF_SECOND = 29;
/** Story characters of a caret in each paragraph. */
const CHAR_IN = { first: 2, second: 14, third: 29, fourth: 40 } as const;

const JUSTIFY = "paragraphJustification";
const justify = (v: string): Value => ({ type: "text", value: v }) as Value;

type H = PanelHarness<Scene>;

const at = (h: H, char: number) =>
  `storyRange:${h.scene.storyId}@${char}..${char}`;

const engineValue = async (h: H, address: string, path: string) =>
  ((await h.get(address, path)) as { value: unknown } | null)?.value;

/** Both hooks over the same path, their reads and writes on the DOM. */
let latest: {
  bindings: ReturnType<typeof useBindings>[string] | null;
  object: ReturnType<typeof useObjectProperty> | null;
} = { bindings: null, object: null };

function probe(path: string) {
  const BINDINGS = {
    value: { kind: "selectionProperty", scope: "content", path },
  } as const;
  return function Probe() {
    const bindings = useBindings(BINDINGS as never).value!;
    const object = useObjectProperty({ path, scope: "content" });
    latest = { bindings, object };
    const read = (v: unknown) =>
      v && typeof v === "object" && "value" in v
        ? String((v as { value: unknown }).value)
        : String(v ?? "");
    return (
      <div>
        <span data-probe="bindings">{read(bindings.value)}</span>
        <span data-probe="object">
          {object.state.state === "value" ? read(object.state.value) : ""}
        </span>
      </div>
    );
  };
}

const shown = (h: H, which: "bindings" | "object") =>
  h.root.querySelector(`[data-probe="${which}"]`)?.textContent ?? "";

const mount = (path: string) =>
  mountPanel(probe(path), {
    id: "test.content-binding",
    scene: fourParagraphs,
  });

describe("content-scope bindings count story characters", () => {
  test("a caret in the third paragraph reads that paragraph's alignment", async () => {
    const h = await mount(JUSTIFY);
    await h.mutate({
      op: "set",
      args: {
        address: at(h, CHAR_IN.fourth),
        path: JUSTIFY,
        value: justify("RightAlign"),
      },
    } as never);
    await h.mutate({
      op: "set",
      args: {
        address: at(h, CHAR_IN.third),
        path: JUSTIFY,
        value: justify("CenterAlign"),
      },
    } as never);
    await h.caret(h.scene.storyId, IN_THIRD);
    expect(shown(h, "bindings")).toBe("CenterAlign");
    expect(shown(h, "object")).toBe("CenterAlign");
  });

  test("useBindings writes the third paragraph's alignment and reads it back", async () => {
    const h = await mount(JUSTIFY);
    await h.caret(h.scene.storyId, IN_THIRD);
    await h.act(() => latest.bindings!.onCommit!(justify("CenterAlign")));
    expect(await engineValue(h, at(h, CHAR_IN.third), JUSTIFY)).toBe(
      "CenterAlign",
    );
    for (const other of [CHAR_IN.first, CHAR_IN.second, CHAR_IN.fourth])
      expect(await engineValue(h, at(h, other), JUSTIFY)).not.toBe(
        "CenterAlign",
      );
    expect(shown(h, "bindings")).toBe("CenterAlign");
  });

  test("useObjectProperty writes the third paragraph's alignment and reads it back", async () => {
    const h = await mount(JUSTIFY);
    await h.caret(h.scene.storyId, IN_THIRD);
    await h.act(() => latest.object!.commit!("RightAlign"));
    expect(await engineValue(h, at(h, CHAR_IN.third), JUSTIFY)).toBe(
      "RightAlign",
    );
    for (const other of [CHAR_IN.first, CHAR_IN.second, CHAR_IN.fourth])
      expect(await engineValue(h, at(h, other), JUSTIFY)).not.toBe(
        "RightAlign",
      );
    expect(shown(h, "object")).toBe("RightAlign");
  });

  test("a caret at the end of the second paragraph writes the second, not the third", async () => {
    const h = await mount(JUSTIFY);
    await h.caret(h.scene.storyId, END_OF_SECOND);
    await h.act(() => latest.bindings!.onCommit!(justify("CenterAlign")));
    expect(await engineValue(h, at(h, CHAR_IN.second), JUSTIFY)).toBe(
      "CenterAlign",
    );
    expect(await engineValue(h, at(h, CHAR_IN.third), JUSTIFY)).not.toBe(
      "CenterAlign",
    );
    expect(shown(h, "bindings")).toBe("CenterAlign");
  });

  test("useObjectProperty: a caret at the end of the second paragraph writes the second, not the third", async () => {
    const h = await mount(JUSTIFY);
    await h.caret(h.scene.storyId, END_OF_SECOND);
    await h.act(() => latest.object!.commit!("CenterAlign"));
    expect(await engineValue(h, at(h, CHAR_IN.second), JUSTIFY)).toBe(
      "CenterAlign",
    );
    expect(await engineValue(h, at(h, CHAR_IN.third), JUSTIFY)).not.toBe(
      "CenterAlign",
    );
    expect(shown(h, "object")).toBe("CenterAlign");
  });

  test("a range in the third paragraph sizes exactly its characters", async () => {
    const h = await mount("characterFontSize");
    await h.selectText(h.scene.storyId, THIRD[0], THIRD[1]);
    await h.act(() =>
      latest.bindings!.onCommit!({ type: "length", value: 30 } as Value),
    );
    const size = (start: number, end: number) =>
      engineValue(
        h,
        `storyRange:${h.scene.storyId}@${start}..${end}`,
        "characterFontSize",
      );
    expect(await size(27, 32)).toBe(30);
    expect(await size(26, 27)).not.toBe(30);
    expect(await size(32, 33)).not.toBe(30);
    expect(shown(h, "bindings")).toBe("30");
  });
});

/** An action recorded over the text selection, as its `paged.*` script,
 *  run in the engine's script runtime with the selection where it is. */
async function runAsScript(h: H, path: string, value: unknown) {
  const text = "storyRange:recorded@0..1";
  const steps = stepsFromObjectWrite(
    [{ address: text, path, value }],
    () => "Set",
    { selection: { elements: [], text }, context: null },
  );
  const action: PagedAction = {
    id: "act_offsets",
    name: "Offsets",
    createdAt: 0,
    steps,
    uncaptured: { gestures: 0, directEdits: 0 },
    includeDocumentBound: false,
  };
  const source = toPagedScript(action, (c) => c);
  const reply = (await h.client.send({
    kind: "executeScript",
    payload: { source },
  } as never)) as { kind: string; payload: { error: string | null } };
  await h.settle();
  expect(reply.payload.error).toBeNull();
}

describe("an action's paged.* script (editor ADR 1240)", () => {
  test("its text selection is the caret's paragraph in story characters", async () => {
    const h = await mount(JUSTIFY);
    await h.caret(h.scene.storyId, IN_THIRD);
    await runAsScript(h, JUSTIFY, "CenterAlign");
    expect(await engineValue(h, at(h, CHAR_IN.third), JUSTIFY)).toBe(
      "CenterAlign",
    );
    expect(await engineValue(h, at(h, CHAR_IN.fourth), JUSTIFY)).not.toBe(
      "CenterAlign",
    );
  });

  test("a caret at the end of the second paragraph names the second", async () => {
    const h = await mount(JUSTIFY);
    await h.caret(h.scene.storyId, END_OF_SECOND);
    await runAsScript(h, JUSTIFY, "CenterAlign");
    expect(await engineValue(h, at(h, CHAR_IN.second), JUSTIFY)).toBe(
      "CenterAlign",
    );
    expect(await engineValue(h, at(h, CHAR_IN.third), JUSTIFY)).not.toBe(
      "CenterAlign",
    );
  });

  test("a range in the third paragraph sizes exactly its characters", async () => {
    const h = await mount("characterFontSize");
    await h.selectText(h.scene.storyId, THIRD[0], THIRD[1]);
    await runAsScript(h, "characterFontSize", 30);
    const size = (start: number, end: number) =>
      engineValue(
        h,
        `storyRange:${h.scene.storyId}@${start}..${end}`,
        "characterFontSize",
      );
    expect(await size(27, 32)).toBe(30);
    expect(await size(26, 27)).not.toBe(30);
    expect(await size(32, 33)).not.toBe(30);
  });
});

/** A 2 × 2 table whose cell (0, 1) holds "Cell text". */
const cellText: SceneBuilder<TableScene> = async (ctx) => {
  const scene = await tableScene(ctx);
  await apply(ctx.client, {
    op: "insertText",
    args: {
      storyId: scene.tableStoryId,
      offset: 0,
      text: "Cell text",
      cell: { tableId: scene.tableId, row: 0, col: 1 },
    },
  } as Mutation);
  return scene;
};

describe("a selection inside a table cell", () => {
  test("useObjectProperty sizes the cell's own selected characters", async () => {
    const h = (await mountPanel(probe("characterFontSize"), {
      id: "test.content-binding",
      scene: cellText,
    })) as unknown as PanelHarness<TableScene>;
    const { tableStoryId: story, tableId } = h.scene;
    const cell = { tableId, row: 0, col: 1 };
    // "Cell" selected in the cell.
    await h.act(() =>
      h.paged.contentSelection.setContentSelection({
        storyId: story,
        start: 0,
        end: 4,
        affinity: false,
        cell,
      }),
    );
    await h.settle();
    expect(latest.object!.commit).toBeDefined();
    await h.act(() => latest.object!.commit!(30));
    const size = (start: number, end: number) =>
      engineValue(
        h as never,
        `storyRange:${story}@${tableId}/0,1@${start}..${end}`,
        "characterFontSize",
      );
    expect(await size(0, 4)).toBe(30);
    expect(await size(4, 9)).not.toBe(30);
    expect(shown(h as never, "object")).toBe("30");
  });
});

describe("the Paragraph panel", () => {
  test("Align with the caret in the third paragraph aligns the third paragraph", async () => {
    const h = await mountPanel(ParagraphPanel, {
      id: "paged.paragraph",
      scene: fourParagraphs,
    });
    await h.caret(h.scene.storyId, IN_THIRD);
    await h.press(JUSTIFY, "CenterAlign");
    expect(await engineValue(h, at(h, CHAR_IN.third), JUSTIFY)).toBe(
      "CenterAlign",
    );
    expect(await engineValue(h, at(h, CHAR_IN.fourth), JUSTIFY)).not.toBe(
      "CenterAlign",
    );
    expect(
      h
        .field(JUSTIFY)
        .querySelector('[data-active="true"]')
        ?.getAttribute("data-option-value"),
    ).toBe("CenterAlign");
  });
});
