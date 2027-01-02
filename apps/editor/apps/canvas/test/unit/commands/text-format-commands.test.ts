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

import { createEditorScope, routeAddress } from "@paged-media/shell";
import { describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import {
  TEXT_FORMAT_VERBS,
  applyTextVerb,
  buildTextFormatCommands,
} from "../../../src/commands/text-format-commands";
import {
  TEXT_FORMAT_MENU_ITEMS,
  TEXT_FORMAT_STATE,
  textVerbChecked,
} from "../../../src/commands/text-format-state";

/** A fake client over one story, "Hello world" and "Second line". */
function fake(
  sel: { storyId: string; start: number; end?: number; cell?: unknown } | null,
  values: Record<string, unknown> = {},
  mutateReply: unknown = { kind: "mutationApplied", payload: {} },
  paragraphs: string[][] = [["Hello ", "world"], ["Second line"]],
) {
  const sent: Array<{ kind: string; payload: Record<string, unknown> }> = [];
  const mutations: Array<{ op: string; args: Record<string, unknown> }> = [];
  const deps = {
    getSelection: () => sel,
    client: {
      send: async (m: { kind: string; payload: Record<string, unknown> }) => {
        sent.push(m);
        if (m.kind === "requestWordBounds") {
          // The engine's answer: the word or the run between two that the
          // offset is in.
          const at = Number(m.payload.offset);
          const text = paragraphs.map((runs) => runs.join("")).join("\n");
          const run = [...text.matchAll(/\p{L}+|\P{L}+/gu)].find(
            (r) => at < r.index + r[0].length,
          );
          return {
            kind: "wordBoundsResult",
            payload: {
              bounds: run
                ? {
                    start: run.index,
                    end: run.index + run[0].length,
                    word: /\p{L}/u.test(run[0]),
                  }
                : null,
            },
          };
        }
        if (m.kind === "requestStoryContent")
          return {
            kind: "storyContentResult",
            payload: {
              content: {
                paragraphs: paragraphs.map((runs) => ({
                  runs: runs.map((text) => ({ text })),
                })),
              },
            },
          };
        if (m.payload.path === "cellText")
          return {
            kind: "propertyValue",
            payload: {
              value: {
                type: "text",
                value: paragraphs.map((runs) => runs.join("")).join("\n"),
              },
              error: null,
            },
          };
        return {
          kind: "propertyValue",
          payload: {
            value: { value: values[String(m.payload.path)] ?? null },
            error: null,
          },
        };
      },
      mutate: async (m: { op: string; args: Record<string, unknown> }) => {
        mutations.push(m);
        return mutateReply;
      },
    },
  } as never;
  return { deps, sent, mutations };
}

/** What a verb wrote, and on which selection. */
const written = (m: { op: string; args: Record<string, unknown> }) => {
  const { writes, ...on } = m.args;
  expect(m.op).toBe("formatText");
  return { on, writes: writes as Array<Record<string, unknown>> };
};

describe("the host text-format verbs", () => {
  test("bold over a range reads the story range and writes the selection", async () => {
    const { deps, sent, mutations } = fake(
      { storyId: "u1", start: 0, end: 5 },
      { characterFontStyle: "Regular" },
    );
    expect(await applyTextVerb(deps, "bold")).toBeNull();
    const get = sent.find((s) => s.kind === "requestGet")!;
    expect(get.payload.address).toBe("storyRange:u1@0..5");
    expect(mutations.map(written)).toEqual([
      {
        on: { storyId: "u1", start: 0, end: 5 },
        writes: [
          {
            path: "characterFontStyle",
            value: { type: "text", value: "Bold" },
          },
        ],
      },
    ]);
  });

  test("a caret in a word is sent as it is: the engine finds the word", async () => {
    const { deps, sent, mutations } = fake(
      { storyId: "u1", start: 8 },
      { characterFontStyle: "Regular" },
    );
    await applyTextVerb(deps, "italic");
    expect(written(mutations[0]!).on).toEqual({
      storyId: "u1",
      start: 8,
      end: 8,
    });
    // The caret's read names its paragraph.
    const get = sent.find((s) => s.kind === "requestGet")!;
    expect(get.payload.address).toBe("storyRange:u1@8..8#0");
  });

  test("line spacing says it goes on whole paragraphs", async () => {
    const { deps, mutations } = fake(
      { storyId: "u1", start: 3, end: 14 },
      { characterFontSize: 10 },
    );
    await applyTextVerb(deps, "alignCenter");
    await applyTextVerb(deps, "lineSpacing2");
    expect(
      mutations.map((m) =>
        written(m).writes.map((w) => [w.path, w.extent ?? null]),
      ),
    ).toEqual([
      [["paragraphJustification", null]],
      [["characterLeading", "paragraphs"]],
    ]);
  });

  test("a verb in a later paragraph counts what is before it", async () => {
    // The caret in "Schluß", behind two breaks and letters of two bytes.
    const { deps, sent, mutations } = fake(
      { storyId: "u1", start: 12 },
      { characterFontStyle: "Regular", characterFontSize: 10 },
      undefined,
      [["für"], ["Süd"], ["Schluß"]],
    );
    await applyTextVerb(deps, "bold");
    const get = sent.find((s) => s.kind === "requestGet")!;
    expect(get.payload.address).toBe("storyRange:u1@8..8#2");
    expect(written(mutations[0]!).on).toEqual({
      storyId: "u1",
      start: 12,
      end: 12,
    });
  });

  test("no selection writes nothing", async () => {
    const { deps, mutations } = fake(null, { characterFontStyle: "Regular" });
    await applyTextVerb(deps, "bold");
    expect(mutations).toEqual([]);
  });

  test("a selection in a table cell formats the cell's own text", async () => {
    const cell = { tableId: "t1", row: 0, col: 1 };
    const { deps, sent, mutations } = fake(
      { storyId: "u1", start: 0, end: 5, cell },
      { characterFontStyle: "Regular" },
    );
    expect(await applyTextVerb(deps, "bold")).toBeNull();
    expect(sent.map((s) => s.kind)).not.toContain("requestStoryContent");
    expect(written(mutations[0]!).on).toEqual({
      storyId: "u1",
      start: 0,
      end: 5,
      cell,
    });
  });

  test("between words, and at a word's edge, the format is held for what is typed next", async () => {
    for (const start of [2, 4]) {
      const { deps, mutations } = fake(
        { storyId: "u1", start },
        { characterUnderline: false },
        undefined,
        [["a  b"]],
      );
      const held: unknown[] = [];
      const holding = {
        ...(deps as object),
        hold: (style: unknown) => held.push(style),
      } as never;
      expect(await applyTextVerb(holding, "underline")).toBeNull();
      expect(mutations).toEqual([]);
      expect(held).toEqual([
        {
          storyId: "u1",
          offset: start,
          formats: [
            {
              path: "characterUnderline",
              value: { type: "bool", value: true },
            },
          ],
        },
      ]);
      // Without a caret to hold it, the reason is given.
      expect(await applyTextVerb(deps, "underline")).toContain("between");
    }
  });

  test("the engine's refusal comes back in words", async () => {
    const { deps } = fake(
      { storyId: "u1", start: 0, end: 5 },
      { characterFontStyle: "Regular" },
      { kind: "mutationFailed", payload: { error: "nope" } },
    );
    expect(await applyTextVerb(deps, "bold")).toContain("ope");
  });

  test("one command and one Type > Format entry per verb", async () => {
    const { deps, mutations } = fake(
      { storyId: "u1", start: 0, end: 5 },
      { characterFontStyle: "Regular" },
    );
    let cleared = 0;
    const commands = buildTextFormatCommands(
      deps,
      () => {},
      () => cleared++,
    );
    expect(commands.map((c) => c.id)).toEqual(
      TEXT_FORMAT_VERBS.map((v) => `paged.text.${v}`),
    );
    await commands[0]!.handler(undefined as never);
    expect(cleared).toBe(1);
    expect(mutations).toHaveLength(1);
    expect(TEXT_FORMAT_MENU_ITEMS.map((m) => m.command)).toEqual(
      commands.map((c) => c.id),
    );
    expect(
      TEXT_FORMAT_MENU_ITEMS.every(
        (m) =>
          routeAddress(m).startsWith("Type/Character formatting/") ||
          routeAddress(m).startsWith("Type/Paragraph formatting/"),
      ),
    ).toBe(true);
  });

  test("a toggle's row shows the selection's state: on, off or mixed (chapter 33's tri-state checks)", () => {
    const scope = createEditorScope();
    const paged = { scope };
    const row = (verb: string) =>
      TEXT_FORMAT_MENU_ITEMS.find((m) => m.command === `paged.text.${verb}`)!;
    // A step verb is no toggle: no check.
    expect(row("growFont").checked).toBeUndefined();
    const checked = row("bold").checked as (state: unknown) => unknown;
    expect(checked(paged)).toBe(false);
    scope.get(TEXT_FORMAT_STATE).set(
      new Map<string, unknown>([
        ["characterFontStyle", "Bold"],
        ["characterUnderline", "mixed"],
        ["paragraphJustification", "CenterAlign"],
      ]) as never,
    );
    expect(checked(paged)).toBe(true);
    expect(textVerbChecked(paged, "italic")).toBe(false);
    expect(textVerbChecked(paged, "underline")).toBe("mixed");
    expect(textVerbChecked(paged, "alignCenter")).toBe(true);
    expect(textVerbChecked(paged, "alignLeft")).toBe(false);
    // Another editor's selection is its own.
    expect(textVerbChecked({ scope: createEditorScope() }, "bold")).toBe(false);
  });

  test("every command writes its verb's property over the selection", async () => {
    covers(
      "command:paged.text.bold",
      "command:paged.text.italic",
      "command:paged.text.underline",
      "command:paged.text.strikethrough",
      "command:paged.text.subscript",
      "command:paged.text.superscript",
      "command:paged.text.allCaps",
      "command:paged.text.smallCaps",
      "command:paged.text.growFont",
      "command:paged.text.shrinkFont",
      "command:paged.text.alignLeft",
      "command:paged.text.alignCenter",
      "command:paged.text.alignRight",
      "command:paged.text.justify",
      "command:paged.text.increaseIndent",
      "command:paged.text.decreaseIndent",
      "command:paged.text.bullets",
      "command:paged.text.numbering",
      "command:paged.text.lineSpacing1",
      "command:paged.text.lineSpacing15",
      "command:paged.text.lineSpacing2",
      "command:paged.text.increaseLeading",
      "command:paged.text.decreaseLeading",
      "command:paged.text.increaseTracking",
      "command:paged.text.decreaseTracking",
    );
    // What each command writes, from a plain 10 pt left-aligned paragraph.
    const expected: Record<string, [string, unknown]> = {
      bold: ["characterFontStyle", { type: "text", value: "Bold" }],
      italic: ["characterFontStyle", { type: "text", value: "Italic" }],
      underline: ["characterUnderline", { type: "bool", value: true }],
      strikethrough: ["characterStrikethru", { type: "bool", value: true }],
      subscript: ["characterPosition", { type: "text", value: "Subscript" }],
      superscript: [
        "characterPosition",
        { type: "text", value: "Superscript" },
      ],
      allCaps: ["characterCase", { type: "text", value: "AllCaps" }],
      smallCaps: ["characterCase", { type: "text", value: "SmallCaps" }],
      growFont: ["characterFontSize", { type: "length", value: 10.5 }],
      shrinkFont: ["characterFontSize", { type: "length", value: 9 }],
      alignLeft: [
        "paragraphJustification",
        { type: "text", value: "LeftAlign" },
      ],
      alignCenter: [
        "paragraphJustification",
        { type: "text", value: "CenterAlign" },
      ],
      alignRight: [
        "paragraphJustification",
        { type: "text", value: "RightAlign" },
      ],
      justify: [
        "paragraphJustification",
        { type: "text", value: "LeftJustified" },
      ],
      increaseIndent: ["paragraphLeftIndent", { type: "length", value: 36 }],
      decreaseIndent: ["paragraphLeftIndent", { type: "length", value: 0 }],
      bullets: ["paragraphListType", { type: "text", value: "BulletList" }],
      numbering: ["paragraphListType", { type: "text", value: "NumberedList" }],
      lineSpacing1: ["characterLeading", { type: "length", value: 12 }],
      lineSpacing15: ["characterLeading", { type: "length", value: 18 }],
      lineSpacing2: ["characterLeading", { type: "length", value: 24 }],
      // F-34: Auto leading reads as 120 % of the 10 pt size, ±2 pt.
      increaseLeading: ["characterLeading", { type: "length", value: 14 }],
      decreaseLeading: ["characterLeading", { type: "length", value: 10 }],
      // F-34: tracking from 0 by InDesign's 20/1000 em.
      increaseTracking: ["characterTracking", { type: "length", value: 20 }],
      decreaseTracking: ["characterTracking", { type: "length", value: -20 }],
    };
    // A list sets its text in from the bullet.
    const listIndents: [string, unknown][] = [
      ["paragraphLeftIndent", { type: "length", value: 18 }],
      ["paragraphFirstLineIndent", { type: "length", value: -18 }],
    ];
    const more: Record<string, [string, unknown][]> = {
      bullets: listIndents,
      numbering: listIndents,
    };
    for (const verb of TEXT_FORMAT_VERBS) {
      const { deps, mutations } = fake(
        { storyId: "u1", start: 0, end: 5 },
        {
          characterFontStyle: "Regular",
          characterUnderline: false,
          characterStrikethru: false,
          characterPosition: "Normal",
          characterCase: "Normal",
          characterFontSize: 10,
          paragraphJustification: "LeftAlign",
          paragraphLeftIndent: 0,
        },
      );
      const reported: string[] = [];
      const command = buildTextFormatCommands(
        deps,
        (m) => reported.push(m),
        () => {},
      ).find((c) => c.id === `paged.text.${verb}`)!;
      await command.handler(undefined as never);
      expect({ verb, reported }).toEqual({ verb, reported: [] });
      expect({
        verb,
        writes: mutations.flatMap((m) =>
          written(m).writes.map((w) => [w.path, w.value]),
        ),
      }).toEqual({ verb, writes: [expected[verb]!, ...(more[verb] ?? [])] });
    }
  });
});
