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
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

// The target-typed commands (Direct Layout MN-3): what each needs of its
// target and the reason it gives when the target is missing, what its
// payload means, and what its writes are, against a recording client.
// The engine's answers are the headless suite's
// (tests/headless/commands-targets.test.ts).

import { describe, expect, test } from "bun:test";

import {
  createCommandRegistry,
  createFeatureStore,
  type CommandContribution,
} from "@paged-media/shell";
import type { Role } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import {
  PAGE_COMMAND_IDS,
  PICTURE_COMMAND_IDS,
  TABLE_COMMAND_IDS,
  TEXT_COMMAND_IDS,
  applyCellStyle,
  applyTextStyle,
  buildTargetCommands,
  cellOfPayload,
  cellStyleChoices,
  clearLocalOverrides,
  distributeColumns,
  fitRowToContent,
  liveTableCell,
  localOverridePaths,
  pageOfPayload,
  styleChoices,
  tableCellLabel,
  tableLineMutation,
  templateAuthorFeature,
  type TargetCommandDeps,
} from "../../../src/commands/target-commands";

const ALL_IDS = [
  ...Object.values(TEXT_COMMAND_IDS),
  ...Object.values(PICTURE_COMMAND_IDS),
  ...Object.values(TABLE_COMMAND_IDS),
  ...Object.values(PAGE_COMMAND_IDS),
];

const deps = (over: Partial<TargetCommandDeps> = {}): TargetCommandDeps => ({
  report: () => {},
  clear: () => {},
  role: () => "author",
  addressOf: (id) => `${id.kind}:${String(id.id)}`,
  ...over,
});

const byId = (list: CommandContribution[]) =>
  new Map(list.map((c) => [c.id, c]));

/** An editor handle with a document, a registry that offers every panel,
 *  and the slices given. */
function state(slices: Record<string, unknown> = {}) {
  return {
    document: { handle: { pageCount: 2 } },
    editContext: null,
    contentSelection: { contentSelection: null },
    selection: {
      elementSelection: [],
      elementGeometry: [],
      pathEditMode: false,
    },
    registries: {
      commands: { applicability: () => ({ state: "here" as const }) },
    },
    ...slices,
  };
}

const verdict = (c: CommandContribution | undefined, s: unknown) =>
  (
    c!.applicability as (s: unknown) => {
      state: string;
      reason?: string;
    }
  )(s);

const caret = (start: number, end = start, cell?: unknown) => ({
  contentSelection: {
    contentSelection: { storyId: "s1", start, end, ...(cell ? { cell } : {}) },
  },
});

describe("the table of target commands", () => {
  test("every id is registered once, with a title and an applicability", () => {
    const list = buildTargetCommands(deps());
    expect(list.map((c) => c.id).sort()).toEqual([...ALL_IDS].sort());
    for (const c of list) {
      expect({ id: c.id, title: c.title.length > 0 }).toEqual({
        id: c.id,
        title: true,
      });
      expect({ id: c.id, applicability: typeof c.applicability }).toEqual({
        id: c.id,
        applicability: "function",
      });
    }
  });

  test("without a document every command says why, none runs", () => {
    const list = buildTargetCommands(deps());
    for (const c of list) {
      const v = verdict(c, state({ document: { handle: null } }));
      expect({ id: c.id, state: v.state }).toEqual({
        id: c.id,
        state: "disabled",
      });
      expect(v.reason?.length ?? 0).toBeGreaterThan(0);
    }
  });
});

describe("the text target", () => {
  const cmds = byId(buildTargetCommands(deps()));

  test("each text command needs body text and says so", () => {
    covers(
      "command:paged.text.clearLocalOverrides",
      "command:paged.text.explainFormatting",
      "command:paged.text.whyThisBreak",
      "command:paged.comments.commentOnText",
      "command:paged.text.applyStyle",
    );
    for (const id of [
      TEXT_COMMAND_IDS.clearLocalOverrides,
      TEXT_COMMAND_IDS.explainFormatting,
      TEXT_COMMAND_IDS.whyThisBreak,
      TEXT_COMMAND_IDS.commentOnText,
      TEXT_COMMAND_IDS.applyStyle,
    ]) {
      expect({ id, v: verdict(cmds.get(id), state()) }).toEqual({
        id,
        v: {
          state: "disabled",
          reason: "Put the caret in text or select text first.",
        },
      });
      expect({
        id,
        v: verdict(
          cmds.get(id),
          state(caret(0, 0, { tableId: "t", row: 0, col: 0 })),
        ).reason,
      }).toEqual({
        id,
        v: "Not for text in a table cell: put the caret in body text.",
      });
      expect({
        id,
        v: verdict(cmds.get(id), state(caret(0, 3))).state,
      }).toEqual({ id, v: "here" });
    }
    // A comment needs a range, not a caret.
    expect(
      verdict(cmds.get(TEXT_COMMAND_IDS.commentOnText), state(caret(2))),
    ).toEqual({ state: "disabled", reason: "Select the text first." });
  });

  test("a panel the editor does not offer makes the command that opens it absent", () => {
    const s = state({
      ...caret(0, 3),
      registries: {
        commands: {
          applicability: (id: string) =>
            id === "paged.panel.show.paged.xray"
              ? { state: "absent" as const, reason: "off" }
              : { state: "here" as const },
        },
      },
    });
    expect(verdict(cmds.get(TEXT_COMMAND_IDS.explainFormatting), s).state).toBe(
      "absent",
    );
    expect(verdict(cmds.get(TEXT_COMMAND_IDS.whyThisBreak), s).state).toBe(
      "here",
    );
  });

  test("Apply style declares its payload: kind and style id", () => {
    const c = cmds.get(TEXT_COMMAND_IDS.applyStyle)!;
    expect(c.args).toMatchObject({
      kind: "struct",
      fields: {
        kind: { kind: "enum", members: ["paragraph", "character"] },
        styleId: { kind: "text" },
      },
    });
  });

  test("Make text editable: a filler or a viewer is not offered it at all", () => {
    covers("command:paged.template.makeTextEditable");
    for (const [role, expected] of [
      ["author", "here"],
      ["editor", "here"],
      ["filler", "absent"],
      ["viewer", "absent"],
    ] as const) {
      const c = byId(buildTargetCommands(deps({ role: () => role }))).get(
        TEXT_COMMAND_IDS.makeTextEditable,
      );
      expect({ role, state: verdict(c, state(caret(0, 3))).state }).toEqual({
        role,
        state: expected,
      });
    }
    // One selected text frame is a target too; a rectangle is not.
    const c = cmds.get(TEXT_COMMAND_IDS.makeTextEditable);
    const frame = (kind: string) =>
      state({
        selection: {
          elementSelection: [{ kind, id: "u1" }],
          elementGeometry: [],
        },
      });
    expect(verdict(c, frame("textFrame")).state).toBe("here");
    expect(verdict(c, frame("rectangle")).state).toBe("disabled");
  });

  test("the role rule hides the command in the registry and follows the role", () => {
    let role: Role = "filler";
    const listeners = new Set<() => void>();
    const roleStore = {
      get: () => role,
      subscribe: (fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
    const features = createFeatureStore();
    const registry = createCommandRegistry(() => state(caret(0, 3)), features);
    for (const c of buildTargetCommands(deps({ role: () => role })))
      registry.register(c);
    const release = templateAuthorFeature(features, roleStore);
    expect(registry.offered?.(TEXT_COMMAND_IDS.makeTextEditable)).toBe(false);
    expect(registry.offered?.(TEXT_COMMAND_IDS.clearLocalOverrides)).toBe(true);
    role = "author";
    for (const fn of listeners) fn();
    expect(registry.offered?.(TEXT_COMMAND_IDS.makeTextEditable)).toBe(true);
    // A host's own rule on the id stays the host's.
    features.set(`command:${TEXT_COMMAND_IDS.makeTextEditable}`, false);
    release();
    expect(registry.offered?.(TEXT_COMMAND_IDS.makeTextEditable)).toBe(false);
  });

  test("the local overrides are the facts set on the text itself, each path once", () => {
    const fact = (path: string | undefined, kind: string) => ({
      property: path ?? "x",
      path,
      source: { kind },
    });
    expect(
      localOverridePaths({
        facts: [
          fact("characterFontStyle", "character"),
          fact("characterFontSize", "style"),
          fact("paragraphJustification", "paragraph"),
          fact(undefined, "character"),
          fact("characterFillColor", "default"),
        ] as never,
        runs: [
          {
            properties: [
              fact("characterFontStyle", "character"),
              fact("characterTracking", "item"),
            ] as never,
          },
        ],
      }),
    ).toEqual([
      "characterFontStyle",
      "paragraphJustification",
      "characterTracking",
    ]);
  });
});

/** A recording client: story content, collections, provenance and values
 *  scripted; every mutation kept. */
function fakeClient(script: {
  paragraphs?: readonly string[];
  collections?: Record<string, Array<{ selfId: string; name?: string }>>;
  facts?: ReadonlyArray<{ path: string; source: { kind: string } }>;
  current?: boolean;
  values?: Record<string, number>;
  refuse?: string;
}) {
  const mutations: Array<{ op: string; args: Record<string, unknown> }> = [];
  const client = {
    async send(m: { kind: string; payload: Record<string, unknown> }) {
      if (m.kind === "requestStoryContent")
        return script.paragraphs
          ? {
              kind: "storyContentResult",
              payload: {
                content: {
                  paragraphs: script.paragraphs.map((text) => ({
                    runs: [{ text }],
                  })),
                },
              },
            }
          : { kind: "storyContentResult", payload: { content: null } };
      if (m.kind === "requestGet") {
        const v = script.values?.[String(m.payload.path)];
        return {
          kind: "propertyValue",
          payload:
            v === undefined
              ? { value: null, error: "no such value" }
              : { value: { value: v }, error: null },
        };
      }
      return { kind: "unknown", payload: {} };
    },
    async mutate(m: { op: string; args: Record<string, unknown> }) {
      mutations.push(m);
      return script.refuse
        ? {
            kind: "mutationFailed",
            payload: {
              error: {
                kind: "notImplemented",
                details: { what: script.refuse },
              },
            },
          }
        : { kind: "mutationApplied", payload: {} };
    },
    async collection(name: string) {
      return script.collections?.[name] ?? [];
    },
    async provenance() {
      return {
        items: [
          {
            found: true,
            facts: (script.facts ?? []).map((f) => ({
              property: f.path,
              ...f,
            })),
            runs: [],
          },
        ],
      };
    },
    isCurrent: () => script.current ?? true,
  };
  return { client: client as never, mutations };
}

const reports = () => {
  const said: Array<[string, string]> = [];
  return {
    said,
    report: (severity: string, message: string) => {
      said.push([severity, message]);
    },
  };
};

describe("Clear local overrides", () => {
  const sel = { storyId: "s1", start: 0, end: 5 } as never;

  test("one batch of clears over the range, one undo step", async () => {
    covers("command:paged.text.clearLocalOverrides");
    const { client, mutations } = fakeClient({
      paragraphs: ["Hello world"],
      facts: [
        { path: "characterFontStyle", source: { kind: "character" } },
        { path: "characterFontSize", source: { kind: "character" } },
      ],
    });
    const r = reports();
    expect(await clearLocalOverrides(client, sel, r.report)).toBe(true);
    expect(mutations).toHaveLength(1);
    expect(mutations[0]!.op).toBe("batch");
    const ops = (
      mutations[0]!.args as {
        ops: Array<{ op: string; args: { path: string } }>;
      }
    ).ops;
    expect(ops.map((o) => [o.op, o.args.path])).toEqual([
      ["clearProperty", "characterFontStyle"],
      ["clearProperty", "characterFontSize"],
    ]);
    expect(r.said).toEqual([]);
  });

  test("nothing to clear, a changed document, an unreadable story: said, nothing written", async () => {
    for (const [script, severity] of [
      [{ paragraphs: ["Hello"], facts: [] }, "info"],
      [
        {
          paragraphs: ["Hello"],
          facts: [
            { path: "characterFontStyle", source: { kind: "character" } },
          ],
          current: false,
        },
        "error",
      ],
      [{}, "error"],
    ] as const) {
      const { client, mutations } = fakeClient(script);
      const r = reports();
      expect(await clearLocalOverrides(client, sel, r.report)).toBe(false);
      expect(mutations).toEqual([]);
      expect(r.said.map(([s]) => s)).toEqual([severity]);
    }
  });
});

describe("Apply style", () => {
  const collections = {
    paragraphStyles: [{ selfId: "ParagraphStyle/Heading", name: "Heading" }],
    characterStyles: [
      { selfId: "CharacterStyle/$ID/[No character style]", name: "$ID/[None]" },
      { selfId: "CharacterStyle/Em", name: "Em" },
    ],
  };

  test("the choices are the document's styles, each with its payload", async () => {
    covers("command:paged.text.applyStyle");
    const { client } = fakeClient({ collections });
    expect(await styleChoices(client, "character")).toEqual([
      {
        styleId: "CharacterStyle/$ID/[No character style]",
        name: "[None]",
        payload: {
          kind: "character",
          styleId: "CharacterStyle/$ID/[No character style]",
        },
      },
      {
        styleId: "CharacterStyle/Em",
        name: "Em",
        payload: { kind: "character", styleId: "CharacterStyle/Em" },
      },
    ]);
  });

  test("a paragraph style covers the touched paragraphs; a character style the range", async () => {
    const { client, mutations } = fakeClient({
      collections,
      paragraphs: ["Hello", "world"],
    });
    const r = reports();
    // A caret in the second paragraph ("Hello" + break = 6 bytes).
    await applyTextStyle(
      client,
      { storyId: "s1", start: 8, end: 8 } as never,
      "paragraph",
      "ParagraphStyle/Heading",
      r.report,
    );
    await applyTextStyle(
      client,
      { storyId: "s1", start: 1, end: 3 } as never,
      "character",
      "CharacterStyle/Em",
      r.report,
    );
    expect(mutations.map((m) => m.args)).toEqual([
      {
        storyId: "s1",
        style: "ParagraphStyle/Heading",
        scope: "paragraph",
        start: 6,
        end: 11,
      },
      {
        storyId: "s1",
        style: "CharacterStyle/Em",
        scope: "character",
        start: 1,
        end: 3,
      },
    ]);
    expect(r.said).toEqual([]);
  });

  test("an unknown style, or a character style on a caret, is refused in words", async () => {
    const { client, mutations } = fakeClient({
      collections,
      paragraphs: ["Hello"],
    });
    const r = reports();
    await applyTextStyle(
      client,
      { storyId: "s1", start: 0, end: 2 } as never,
      "paragraph",
      "ParagraphStyle/None",
      r.report,
    );
    await applyTextStyle(
      client,
      { storyId: "s1", start: 2, end: 2 } as never,
      "character",
      "CharacterStyle/Em",
      r.report,
    );
    expect(mutations).toEqual([]);
    expect(r.said).toEqual([
      ["error", "This document has no style ParagraphStyle/None."],
      ["error", "Select the text first."],
    ]);
  });
});

describe("the picture target", () => {
  const cmds = byId(buildTargetCommands(deps()));
  const picture = (ids: string[], withImage: string[] = ids, extra = {}) =>
    state({
      selection: {
        elementSelection: ids.map((id) => ({ kind: "rectangle", id })),
        elementGeometry: ids.map((id) => ({
          id: { kind: "rectangle", id },
          hasImage: withImage.includes(id),
        })),
        pathEditMode: false,
      },
      ...extra,
    });

  test("Fit and Fill take every selected picture; the one-picture commands want exactly one", () => {
    covers(
      "command:paged.picture.fitImage",
      "command:paged.picture.fillFrame",
      "command:paged.picture.crop",
      "command:paged.picture.replace",
      "command:paged.picture.explain",
      "command:paged.links.showInLinks",
    );
    for (const id of [
      PICTURE_COMMAND_IDS.fitImage,
      PICTURE_COMMAND_IDS.fillFrame,
    ]) {
      expect(verdict(cmds.get(id), picture(["a", "b"])).state).toBe("here");
      expect(verdict(cmds.get(id), picture(["a"], [])).reason).toBe(
        "Select a frame with a picture first.",
      );
    }
    for (const id of [
      PICTURE_COMMAND_IDS.crop,
      PICTURE_COMMAND_IDS.replace,
      PICTURE_COMMAND_IDS.explain,
      PICTURE_COMMAND_IDS.showInLinks,
    ]) {
      expect({ id, v: verdict(cmds.get(id), picture(["a"])).state }).toEqual({
        id,
        v: "here",
      });
      expect({
        id,
        v: verdict(cmds.get(id), picture(["a", "b"])).reason,
      }).toEqual({
        id,
        v: "Select one frame with a picture.",
      });
    }
    // Text being edited: not the frame's picture.
    expect(
      verdict(
        cmds.get(PICTURE_COMMAND_IDS.fitImage),
        picture(["a"], ["a"], caret(0)),
      ).state,
    ).toBe("disabled");
  });

  test("Edit frame path wants one path-editable element; Explain selection any selection", () => {
    covers(
      "command:paged.object.editFramePath",
      "command:paged.object.explainSelection",
    );
    const path = cmds.get(PICTURE_COMMAND_IDS.editFramePath);
    expect(verdict(path, picture(["a"], [])).state).toBe("here");
    expect(verdict(path, picture(["a", "b"], [])).reason).toBe(
      "Select one frame, shape or line to edit its path.",
    );
    const explain = cmds.get(PICTURE_COMMAND_IDS.explainSelection);
    expect(verdict(explain, picture(["a", "b"], [])).state).toBe("here");
    expect(verdict(explain, state()).state).toBe("disabled");
  });

  test("Edit image wants one picture and the module that edits pictures", () => {
    covers("command:paged.picture.editImage");
    const edit = cmds.get(PICTURE_COMMAND_IDS.editImage);
    const editors = (list: unknown[]) => ({
      commands: { applicability: () => ({ state: "here" as const }) },
      editContexts: { list: () => list },
    });
    const imageEditor = { type: "rasterImage", editsPlacedImages: true };
    expect(
      verdict(
        edit,
        picture(["a"], ["a"], { registries: editors([imageEditor]) }),
      ).state,
    ).toBe("here");
    expect(
      verdict(edit, picture(["a"], ["a"], { registries: editors([]) })).reason,
    ).toBe("Edit image needs the Image module.");
    expect(verdict(edit, picture(["a", "b"])).reason).toBe(
      "Select one frame with a picture.",
    );
  });

  test("Remove picture empties every selected picture frame in one write and keeps the frames; an empty frame or text being edited is not its target", async () => {
    covers("command:paged.picture.remove");
    const remove = cmds.get(PICTURE_COMMAND_IDS.remove);
    expect(verdict(remove, picture(["a", "b"])).state).toBe("here");
    expect(verdict(remove, picture(["a"], [])).reason).toBe(
      "Select a frame with a picture first.",
    );
    expect(verdict(remove, picture(["a"], ["a"], caret(0))).state).toBe(
      "disabled",
    );

    const written: unknown[] = [];
    const said: unknown[] = [];
    const client = {
      mutate: async (m: unknown) => {
        written.push(m);
        return written.length === 1
          ? { kind: "mutationApplied", payload: {} }
          : {
              kind: "mutationFailed",
              payload: {
                error: {
                  kind: "locked",
                  details: { node: "rectangle:a", action: "edit" },
                },
              },
            };
      },
    };
    const live = byId(
      buildTargetCommands(deps({ report: (...a) => said.push(a) })),
    );
    // Two pictures: one batch, one undo step.
    await live
      .get(PICTURE_COMMAND_IDS.remove)!
      .handler({ ...picture(["a", "b"]), client });
    // One picture, refused: the engine's words, reported.
    await live
      .get(PICTURE_COMMAND_IDS.remove)!
      .handler({ ...picture(["a"]), client });
    expect(written).toEqual([
      {
        op: "batch",
        args: {
          ops: [
            { op: "removePicture", args: { elementId: "rectangle:a" } },
            { op: "removePicture", args: { elementId: "rectangle:b" } },
          ],
        },
      },
      { op: "removePicture", args: { elementId: "rectangle:a" } },
    ]);
    expect(said).toHaveLength(1);
    expect((said[0] as unknown[])[0]).toBe("error");
  });
});

describe("the table cell target", () => {
  const cell = { storyId: "s1", tableId: "t1", row: 2, col: 1 };

  test("a cell is named by its row number and column letters", () => {
    expect(tableCellLabel({ row: 0, col: 1 })).toEqual({
      row: 1,
      column: "B",
      cell: "B1",
    });
    expect(tableCellLabel({ row: 9, col: 26 })).toEqual({
      row: 10,
      column: "AA",
      cell: "AA10",
    });
  });

  test("the payload names a cell; else the caret's cell; else the table selection's", () => {
    expect(cellOfPayload(cell)).toEqual(cell);
    expect(cellOfPayload({ ...cell, row: 1.5 })).toBeNull();
    expect(cellOfPayload(undefined)).toBeNull();
    expect(
      liveTableCell(state(caret(0, 0, { tableId: "t1", row: 3, col: 4 })), {}),
    ).toEqual({ storyId: "s1", tableId: "t1", row: 3, col: 4 });
    expect(liveTableCell(state(), { tableCell: () => cell })).toEqual(cell);
    expect(liveTableCell(state(), {})).toBeNull();
  });

  test("every cell command needs a cell and says so; a cell makes each apply", () => {
    covers(
      "command:paged.table.editCellText",
      "command:paged.table.cellOptions",
      "command:paged.table.formatting",
      "command:paged.table.insertRowAbove",
      "command:paged.table.insertRowBelow",
      "command:paged.table.insertColumnLeft",
      "command:paged.table.insertColumnRight",
      "command:paged.table.deleteRow",
      "command:paged.table.deleteColumn",
      "command:paged.table.fitRowToContent",
      "command:paged.table.distributeColumns",
      "command:paged.table.selectCell",
      "command:paged.table.applyCellStyle",
    );
    const none = byId(buildTargetCommands(deps()));
    const some = byId(buildTargetCommands(deps({ tableCell: () => cell })));
    for (const id of Object.values(TABLE_COMMAND_IDS)) {
      expect({ id, v: verdict(none.get(id), state()) }).toEqual({
        id,
        v: {
          state: "disabled",
          reason: "Put the caret in a table cell first.",
        },
      });
      expect({ id, v: verdict(some.get(id), state()).state }).toEqual({
        id,
        v: "here",
      });
    }
  });

  test("the row and column ops insert above, below, left and right of the cell", async () => {
    const written: unknown[] = [];
    const client = {
      mutate: async (m: unknown) => {
        written.push(m);
        return { kind: "mutationApplied", payload: {} };
      },
      send: async () => ({ kind: "unknown", payload: {} }),
    };
    const editor = { ...state(), client };
    const cmds = byId(buildTargetCommands(deps({ tableCell: () => cell })));
    for (const id of [
      TABLE_COMMAND_IDS.insertRowAbove,
      TABLE_COMMAND_IDS.insertRowBelow,
      TABLE_COMMAND_IDS.insertColumnLeft,
      TABLE_COMMAND_IDS.insertColumnRight,
      TABLE_COMMAND_IDS.deleteRow,
      TABLE_COMMAND_IDS.deleteColumn,
    ])
      await cmds.get(id)!.handler(editor);
    expect(written).toEqual([
      tableLineMutation(cell, "insertTableRow", 2),
      tableLineMutation(cell, "insertTableRow", 3),
      tableLineMutation(cell, "insertTableColumn", 1),
      tableLineMutation(cell, "insertTableColumn", 2),
      tableLineMutation(cell, "deleteTableRow", 2),
      tableLineMutation(cell, "deleteTableColumn", 1),
    ]);
  });

  test("Distribute columns writes every column at the mean width, one batch", async () => {
    const { client, mutations } = fakeClient({
      values: {
        tableColumnCount: 3,
        "columns[0].width": 40,
        "columns[1].width": 80,
        "columns[2].width": 60,
      },
    });
    expect(await distributeColumns(client, cell)).toBeNull();
    expect(mutations).toHaveLength(1);
    const ops = (
      mutations[0]!.args as {
        ops: Array<{ args: { col: number; width: number } }>;
      }
    ).ops;
    expect(ops.map((o) => [o.args.col, o.args.width])).toEqual([
      [0, 60],
      [1, 60],
      [2, 60],
    ]);
    const unreadable = fakeClient({ values: { tableColumnCount: 2 } });
    expect(await distributeColumns(unreadable.client, cell)).toBe(
      "The table's column widths cannot be read.",
    );
    expect(unreadable.mutations).toEqual([]);
  });

  test("Select row, column and table make the cell selection a range by the table's size and write nothing; an unread size is said", async () => {
    covers(
      "command:paged.table.selectRow",
      "command:paged.table.selectColumn",
      "command:paged.table.selectTable",
    );
    const { client, mutations } = fakeClient({
      values: { tableRowCount: 4, tableColumnCount: 3 },
    });
    const picked: unknown[] = [];
    const said: unknown[] = [];
    let caretLeft = 0;
    const cmds = byId(
      buildTargetCommands(
        deps({
          tableCell: () => cell,
          selectTableCell: (anchor, focus) => picked.push([anchor, focus]),
          report: (...a) => said.push(a),
        }),
      ),
    );
    const editor = {
      ...state(),
      client,
      contentSelection: {
        contentSelection: null,
        setContentSelection: () => {
          caretLeft += 1;
        },
      },
    };
    for (const id of [
      TABLE_COMMAND_IDS.selectRow,
      TABLE_COMMAND_IDS.selectColumn,
      TABLE_COMMAND_IDS.selectTable,
    ])
      await cmds.get(id)!.handler(editor);
    expect(picked).toEqual([
      [
        { ...cell, row: 2, col: 0 },
        { row: 2, col: 2 },
      ],
      [
        { ...cell, row: 0, col: 1 },
        { row: 3, col: 1 },
      ],
      [
        { ...cell, row: 0, col: 0 },
        { row: 3, col: 2 },
      ],
    ]);
    expect({ caretLeft, mutations, said }).toEqual({
      caretLeft: 3,
      mutations: [],
      said: [],
    });
    // The table's size unread: nothing is selected, and the reason said.
    const unread = fakeClient({});
    await cmds
      .get(TABLE_COMMAND_IDS.selectRow)!
      .handler({ ...editor, client: unread.client });
    expect(picked).toHaveLength(3);
    expect(said).toEqual([
      ["error", "The table's rows and columns cannot be read."],
    ]);
  });

  test("Fit row to content clears the row's height and lets it grow; Apply cell style sets the cell's style", async () => {
    const { client, mutations } = fakeClient({});
    await fitRowToContent(client, cell);
    await applyCellStyle(client, cell, "CellStyle/Total");
    expect(mutations).toEqual([
      {
        op: "setRowHeight",
        args: {
          storyId: "s1",
          tableId: "t1",
          row: 2,
          height: null,
          autoGrow: true,
        },
      },
      {
        op: "setElementProperty",
        args: {
          elementId: {
            kind: "tableCell",
            id: { story_id: "s1", table_id: "t1", row: 2, col: 1 },
          },
          path: "appliedCellStyle",
          value: { type: "text", value: "CellStyle/Total" },
        },
      },
    ]);
    const refused = fakeClient({ refuse: "no such cell" });
    expect(await fitRowToContent(refused.client, cell)).toBe("no such cell");
  });

  test("the cell style choices carry their payload", async () => {
    covers("command:paged.table.applyCellStyle");
    const { client } = fakeClient({
      collections: {
        cellStyles: [
          { selfId: "CellStyle/$ID/[None]", name: "$ID/[None]" },
          { selfId: "CellStyle/Total", name: "Total" },
        ],
      },
    });
    expect(await cellStyleChoices(client)).toEqual([
      {
        styleId: "CellStyle/$ID/[None]",
        name: "[None]",
        payload: { styleId: "CellStyle/$ID/[None]" },
      },
      {
        styleId: "CellStyle/Total",
        name: "Total",
        payload: { styleId: "CellStyle/Total" },
      },
    ]);
  });
});

describe("the page target", () => {
  const cmds = byId(buildTargetCommands(deps()));

  test("the payload names the page; else the current page", () => {
    covers(
      "command:paged.page.applyMaster",
      "command:paged.page.addPageAfter",
      "command:paged.comments.commentOnPage",
      "command:paged.documentMap.headings",
      "command:paged.documentMap.objects",
    );
    expect(pageOfPayload({ pageId: "p2" })).toBe("p2");
    expect(pageOfPayload({ pageId: "" })).toBeNull();
    expect(pageOfPayload(undefined)).toBeNull();
    for (const id of Object.values(PAGE_COMMAND_IDS)) {
      expect({ id, v: verdict(cmds.get(id), state()).state }).toEqual({
        id,
        v: "here",
      });
    }
  });
});
