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

// Type ▸ Character formatting and Type ▸ Clear local overrides (the Direct
// Layout brief's 08.05) over the real engine: a selection whose words differ
// in emphasis reads mixed in the toggle's row (the tri-state check), and
// Clear local overrides takes the text's own values off, so the paragraph
// style's leading comes back.

import { afterEach, describe, expect, test } from "bun:test";
import type { Mutation } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import {
  buildTargetCommands,
  TARGET_MENU_ITEMS,
  TEXT_COMMAND_IDS,
} from "../../src/commands/target-commands";
import { buildTextFormatCommands } from "../../src/commands/text-format-commands";
import {
  TEXT_FORMAT_MENU_ITEMS,
  TextFormatState,
  textVerbChecked,
} from "../../src/commands/text-format-state";
import {
  apply,
  textScene,
  type SceneBuilder,
  type TextScene,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const STYLE = "ParagraphStyle/Feature title";

/** "Hello world" in Feature title (leading 112 pt) with its own leading of
 *  106 pt; "Hello" italic, "world" not. */
const scene: SceneBuilder<TextScene> = async (ctx) => {
  const text = await textScene(ctx);
  const m = (mutation: unknown) => apply(ctx.client, mutation as Mutation);
  await m({
    op: "createParagraphStyle",
    args: { selfId: STYLE, name: "Feature title" },
  });
  await m({
    op: "set",
    args: {
      address: `style:paragraph/${STYLE}`,
      path: "characterLeading",
      value: { type: "length", value: 112 },
    },
  });
  await m({
    op: "applyStyle",
    args: {
      storyId: text.storyId,
      start: 0,
      end: 0,
      style: STYLE,
      scope: "paragraph",
    },
  });
  await m({
    op: "set",
    args: {
      address: `storyRange:${text.storyId}@0..11`,
      path: "characterLeading",
      value: { type: "length", value: 106 },
    },
  });
  await m({
    op: "set",
    args: {
      address: `storyRange:${text.storyId}@0..5`,
      path: "characterFontStyle",
      value: { type: "text", value: "Italic" },
    },
  });
  return text;
};

type H = PanelHarness<TextScene>;

const headline = (h: H) => `storyRange:${h.scene.storyId}@0..11`;
const ITALIC = "Type/Character formatting/Italic";
const CLEAR = "Type/Clear local overrides";

/** The state settles after the caret rests (text-format-state.tsx). */
async function italicReads(h: H, want: boolean | "mixed"): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (textVerbChecked(h.paged, "italic") === want) return;
    await h.act(() => new Promise((r) => setTimeout(r, 20)));
  }
  throw new Error(
    `italic reads ${String(textVerbChecked(h.paged, "italic"))}, not ${String(want)}`,
  );
}

describe("Type ▸ Character formatting and Clear local overrides", () => {
  test("DL-08.05 — two words with different emphasis and a leading override: Italic reads mixed; Clear local overrides brings back the style's 112 pt leading", async () => {
    covers(
      "command:paged.text.italic",
      "command:paged.text.clearLocalOverrides",
      "menu:Type/Character formatting/Italic",
      "menu:Type/Clear local overrides",
    );
    const reports: string[] = [];
    const h = await mountPanel(TextFormatState, {
      scene,
      registries: (r) => {
        for (const c of buildTextFormatCommands(
          {
            // The mount's client, read when a verb runs.
            client: {
              send: (...a) => h.client.send(...a),
              mutate: (...a) => h.client.mutate(...a),
            },
            getSelection: () => h.paged.contentSelection.contentSelection,
          },
          (m) => void reports.push(m),
          () => {},
        ))
          r.commands.register(c);
        for (const c of buildTargetCommands({
          report: (_s, m) => void reports.push(m),
          clear: () => {},
          role: () => "author",
          addressOf: (id) => `${id.kind}:${String(id.id)}`,
        }))
          r.commands.register(c);
        for (const row of [...TEXT_FORMAT_MENU_ITEMS, ...TARGET_MENU_ITEMS])
          r.menus.register(row);
      },
    });
    expect(await h.get(headline(h), "characterLeading")).toEqual({
      type: "length",
      value: 106,
    });

    // "Hello world" selected: one italic word, one roman.
    await h.selectText(h.scene.storyId, 0, 11);
    await italicReads(h, "mixed");
    const rows = h.registries.menus.list();
    const italic = rows.find((m) => m.path === ITALIC)!;
    const checked =
      typeof italic.checked === "function"
        ? italic.checked(h.paged)
        : italic.checked;
    expect(checked).toBe("mixed");

    // Type ▸ Clear local overrides: one write, one undo step.
    const clear = rows.find((m) => m.path === CLEAR)!;
    expect(clear.command).toBe(TEXT_COMMAND_IDS.clearLocalOverrides);
    expect(h.registries.commands.applicability!(clear.command).state).toBe(
      "here",
    );
    const from = h.mark();
    await h.act(() => h.registries.commands.invoke(clear.command));
    await h.settle();
    expect(reports).toEqual([]);
    expect(h.mutations(from)).toHaveLength(1);
    expect(await h.get(headline(h), "characterLeading")).toEqual({
      type: "length",
      value: 112,
    });
    // The emphasis was the text's own too: it reads off now.
    await italicReads(h, false);

    // Undo: the overrides are back.
    await h.act(() => h.client.undo());
    expect(await h.get(headline(h), "characterLeading")).toEqual({
      type: "length",
      value: 106,
    });
  });

  test("with the caret out of the text, the row says where to click", async () => {
    covers(
      "command:paged.text.clearLocalOverrides",
      "menu:Type/Clear local overrides",
    );
    const h = await mountPanel(TextFormatState, {
      scene,
      registries: (r) => {
        for (const c of buildTargetCommands({
          report: () => {},
          clear: () => {},
          role: () => "author",
          addressOf: (id) => `${id.kind}:${String(id.id)}`,
        }))
          r.commands.register(c);
        for (const row of TARGET_MENU_ITEMS) r.menus.register(row);
      },
    });
    const verdict = h.registries.commands.applicability!(
      TEXT_COMMAND_IDS.clearLocalOverrides,
    );
    expect(verdict.state).toBe("disabled");
    expect(verdict.reason).toBe("Put the caret in text or select text first.");
  });
});
