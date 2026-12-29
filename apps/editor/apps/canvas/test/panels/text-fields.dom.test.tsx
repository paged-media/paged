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

// Text Fields over the real engine (the brief's 17.15): the occurrences the
// engine reads (protocol 92's `textFields` lookup), one edited alone by
// Apply here and held by its place among its source's occurrences, so an
// edit stays on it when text before it moves.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import type { Mutation, TextFieldOccurrence } from "@paged-media/client";
import type { ComponentType } from "react";

import { CoreCommandDialog } from "../../src/commands/core-command-dialog";
import { TextFieldsPanel } from "../../src/panels/type/text-fields-panel";
import {
  apply,
  textScene,
  type SceneBuilder,
  type TextScene,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { fieldScene } from "./support/options";
import { coreCommandForm } from "./support/styles";

afterEach(unmountAll);

const ID = "paged.text-fields";

const withDialog = (Panel: ComponentType) =>
  function PanelAndDialog() {
    return (
      <>
        <Panel />
        <CoreCommandDialog />
      </>
    );
  };

const q = (h: PanelHarness<unknown>, selector: string) =>
  h.root.querySelector<HTMLElement>(selector);
const action = (h: PanelHarness<unknown>, id: string) =>
  h.root.querySelector<HTMLButtonElement>(`[data-cockpit-action="${id}"]`)!;

async function until(
  h: PanelHarness<unknown>,
  ok: () => boolean,
  what: string,
): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (ok()) return;
    await h.settle();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waited for ${what}`);
}

async function fields(
  h: PanelHarness<unknown>,
): Promise<TextFieldOccurrence[]> {
  const reply = await h.client.lookup({ kind: "textFields" });
  return reply.answer as TextFieldOccurrence[];
}

/** Two prices of one source, each at the end of its paragraph. */
const PARAGRAPHS = ["Cotton paper: ", "Linen paper: "];
const price = (contentOffset: number, storyId: string): Mutation =>
  ({
    op: "insertField",
    args: {
      storyId,
      offset: 0,
      contentOffset,
      field: {
        placeholder: {
          plugin: "media.paged.data",
          key: "price",
          value: "€0.42",
        },
      },
    },
  }) as Mutation;

const bytes = (s: string) => new TextEncoder().encode(s).length;

const pricesScene: SceneBuilder<TextScene> = async (ctx) => {
  const text = await textScene(ctx);
  // The text scene's story, holding the two paragraphs alone.
  await apply(ctx.client, {
    op: "deleteRange",
    args: { storyId: text.storyId, start: 0, end: bytes(text.text) },
  } as Mutation);
  await apply(ctx.client, {
    op: "insertText",
    args: { storyId: text.storyId, offset: 0, text: PARAGRAPHS.join("\n") },
  } as Mutation);
  // The second price first, so the first does not move it.
  await apply(ctx.client, price(bytes(PARAGRAPHS.join("\n")), text.storyId));
  await apply(ctx.client, price(bytes(PARAGRAPHS[0]!), text.storyId));
  return text;
};

describe("Text Fields (paged.text-fields)", () => {
  test("no field and no caret: says so; Insert… is not offered", async () => {
    covers("panel:paged.text-fields");
    const h = await mountPanel(TextFieldsPanel, { id: ID, document: "blank" });
    await until(
      h,
      () => q(h, '[data-text-fields-panel="ready"]') !== null,
      "the read",
    );
    expect(q(h, "[data-options-empty]")!.textContent).toBe(
      "No text fields in this document.",
    );
    expect(action(h, "field-insert").disabled).toBe(true);
  });

  test("Insert… is offered at a plain caret, not over a selection", async () => {
    covers("panel:paged.text-fields");
    const h = await mountPanel(TextFieldsPanel, { id: ID, scene: fieldScene });
    await until(
      h,
      () => q(h, '[data-text-fields-panel="ready"]') !== null,
      "the read",
    );
    await h.caret(h.scene.storyId, 9);
    await until(h, () => q(h, "[data-field-at-caret]") !== null, "the caret");
    expect(action(h, "field-insert").disabled).toBe(false);
    await h.selectText(h.scene.storyId, 7, 9);
    await until(h, () => action(h, "field-insert").disabled, "the selection");
  });

  test("Insert… opens the typed form at the caret with a paged.data placeholder", async () => {
    covers("panel:paged.text-fields", "command:paged.core.insertField");
    const h = await mountPanel(withDialog(TextFieldsPanel), {
      id: ID,
      scene: fieldScene,
    });
    await h.caret(h.scene.storyId, 9);
    await until(h, () => q(h, "[data-field-at-caret]") !== null, "the caret");
    await h.click(action(h, "field-insert"));
    const form = await coreCommandForm(h);
    expect(form.dataset.coreCommandDialog).toBe("insertField");
    const arg = (name: string) =>
      form.querySelector<HTMLInputElement>(
        `[data-core-command-arg="${name}"]`,
      )!;
    expect(arg("field").value).toContain("media.paged.data");
    expect(arg("storyId").value).toBe(`story:${h.scene.storyId}`);
  });

  test("DL-17.15 — the second Price set to €0.45 here keeps it when a paragraph is inserted before both prices; the first still reads €0.42", async () => {
    covers("panel:paged.text-fields");
    const h = await mountPanel(TextFieldsPanel, { id: ID, scene: pricesScene });
    const { storyId } = h.scene;
    const [first, second] = await fields(h);
    expect([first!.value, second!.value]).toEqual(["€0.42", "€0.42"]);

    // The caret on the second price: the panel names it.
    const secondAt =
      bytes(PARAGRAPHS[0]! + "€0.42") + 1 + bytes(PARAGRAPHS[1]!) + bytes("€");
    await h.caret(storyId, secondAt);
    await until(
      h,
      () => q(h, "[data-field-current]") !== null,
      "the field at the caret",
    );
    expect(q(h, "[data-field-name]")!.textContent).toBe("price · Placeholder");
    expect(q(h, "[data-field-ordinal]")!.textContent).toBe(
      "Occurrence 2 of 2 in this story",
    );
    expect(q(h, "[data-field-others]")!.textContent).toBe("€0.42");

    // €0.45 for this occurrence: previewed in its paragraph, then applied
    // to it alone.
    const input = q(h, "[data-field-value]") as HTMLInputElement;
    await h.user.clear(input);
    await h.user.type(input, "€0.45");
    await h.settle();
    expect(q(h, "[data-field-preview]")!.textContent).toBe(
      "Linen paper: €0.45",
    );
    expect(q(h, "[data-field-keep]")!.textContent).toBe(
      "The other occurrence keeps its value.",
    );
    const from = h.mark();
    await h.click(action(h, "field-apply-here"));
    expect(h.mutations(from)).toEqual([
      {
        op: "setFieldValue",
        args: { storyId, offset: second!.offset, value: "€0.45" },
      },
    ] as never);

    // A paragraph before both prices: the text reflows and the offsets
    // move.
    await h.mutate({
      op: "insertText",
      args: { storyId, offset: 0, text: "Paper stock\n" },
    } as Mutation);
    await h.settle();
    const after = await fields(h);
    expect(after.map((o) => o.value)).toEqual(["€0.42", "€0.45"]);
    expect(after[1]!.offset).toBe(second!.offset + "Paper stock".length);
    // The panel is still on the second occurrence, at its new place.
    await until(
      h,
      () =>
        q(h, "[data-field-current]")?.getAttribute("data-field-current") ===
        after[1]!.id,
      "the moved occurrence",
    );
    expect(q(h, "[data-field-ordinal]")!.textContent).toBe(
      "Occurrence 2 of 2 in this story",
    );
    expect((q(h, "[data-field-value]") as HTMLInputElement).value).toBe(
      "€0.45",
    );
  });

  test("Source: one value for every occurrence, with how many it changes; one batch", async () => {
    covers("panel:paged.text-fields");
    const h = await mountPanel(TextFieldsPanel, { id: ID, scene: pricesScene });
    const { storyId } = h.scene;
    await until(
      h,
      () => q(h, '[data-text-fields-panel="ready"]') !== null,
      "the read",
    );
    // Picked from the list: the first price.
    const [first, second] = await fields(h);
    await h.click(q(h, `[data-field-row="${first!.id}"]`)!);
    await h.click(q(h, '[data-field-tab="source"]')!);
    expect(q(h, "[data-field-source-count]")!.textContent).toBe(
      "2 occurrences in the document",
    );
    const input = q(h, "[data-field-source-value]") as HTMLInputElement;
    await h.user.type(input, "€0.50");
    await h.settle();
    expect(
      q(h, "[data-field-would-change]")!.getAttribute(
        "data-field-would-change",
      ),
    ).toBe("2");
    const from = h.mark();
    await h.click(action(h, "field-set-all"));
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          label: "Set all",
          ops: [
            {
              op: "setFieldValue",
              args: { storyId, offset: second!.offset, value: "€0.50" },
            },
            {
              op: "setFieldValue",
              args: { storyId, offset: first!.offset, value: "€0.50" },
            },
          ],
        },
      },
    ] as never);
    expect((await fields(h)).map((o) => o.value)).toEqual(["€0.50", "€0.50"]);
  });
});
