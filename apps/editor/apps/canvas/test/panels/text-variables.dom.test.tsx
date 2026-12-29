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

// Text Variables over the real engine (the brief's 17.17): Insert places a
// variable at the caret; Definitions edits the shared definition as a
// draft, every use listed with what it will print before one batch is
// written. Every page a use prints on is listed with the text it prints
// there (engine ADR 1394): a running header on a master reads each page's
// own heading.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { buildFixtureIdml, covers, textFrame } from "@paged-media/test-kit";
import {
  type CanvasClient,
  type Mutation,
  type TextFieldOccurrence,
} from "@paged-media/client";
import type { ComponentType } from "react";

import { CoreCommandDialog } from "../../src/commands/core-command-dialog";
import { TextVariablesPanel } from "../../src/panels/type/text-variables-panel";
import {
  apply,
  richScene,
  type RichScene,
  type SceneBuilder,
} from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { coreCommandForm } from "./support/styles";

afterEach(unmountAll);

const ID = "paged.text-variables";
const TV = "textVariable:dTextVariablenClient";
const VAR_ID = "dTextVariablenClient";

type H = PanelHarness<RichScene>;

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
const field = (h: PanelHarness<unknown>, k: string) =>
  q(h, `[data-variable-field="${k}"]`) as HTMLInputElement;

async function until(
  h: PanelHarness<unknown>,
  ok: () => boolean,
  what: string,
): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (ok()) return;
    await h.settle();
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`waited for ${what}`);
}

const ready = (h: PanelHarness<unknown>) =>
  until(
    h,
    () => q(h, '[data-text-variables-panel="ready"]') !== null,
    "the variables",
  );

async function uses(h: H): Promise<TextFieldOccurrence[]> {
  const reply = await h.client.lookup({ kind: "textFields" });
  return (reply.answer as TextFieldOccurrence[]).filter(
    (o) => o.kind === "variable",
  );
}

/** The rich scene with the Client variable used twice in its text. */
const usedScene: SceneBuilder<RichScene> = async (ctx) => {
  const rich = await richScene(ctx);
  for (const offset of [0, 5])
    await apply(ctx.client, {
      op: "insertField",
      args: {
        storyId: rich.storyId,
        offset,
        field: { textVariable: { variableId: VAR_ID } },
      },
    } as Mutation);
  return rich;
};

describe("Text Variables (paged.text-variables)", () => {
  test("a document without variables: says so; New… offered, Delete not", async () => {
    covers("panel:paged.text-variables");
    const h = await mountPanel(TextVariablesPanel, {
      id: ID,
      document: "blank",
    });
    await ready(h);
    expect(q(h, "[data-options-empty]")!.textContent).toBe(
      "This document has no text variables.",
    );
    expect(action(h, "text-variable-new").disabled).toBe(false);
    expect(action(h, "text-variable-delete").disabled).toBe(true);
  });

  test("a list that cannot be read is no empty list: the panel says so and offers Retry", async () => {
    covers("panel:paged.text-variables");
    const h = await mountPanel(TextVariablesPanel, {
      id: ID,
      scene: richScene,
    });
    await ready(h);
    const client = h.client as { send: CanvasClient["send"] };
    const real = client.send.bind(h.client);
    let failing = true;
    client.send = ((msg: { kind: string }) =>
      failing && msg.kind === "requestQuery"
        ? Promise.reject(new Error("the engine is not answering"))
        : real(msg as never)) as CanvasClient["send"];
    // Any change to the document makes the panel read its list again.
    await h.mutate({
      op: "insertTextFrame",
      args: { pageId: h.handle!.pageIds[0], bounds: [300, 300, 380, 380] },
    } as never);
    await until(
      h,
      () => q(h, '[data-text-variables-panel="failed"]') !== null,
      "the failure",
    );
    expect(q(h, "[data-options-empty]")).toBeNull();
    expect(q(h, "[data-panel-load-failed]")!.textContent).toContain(
      "The text variables could not be read.",
    );
    failing = false;
    await h.click(q(h, "[data-panel-retry]")!);
    await ready(h);
    expect(q(h, `[data-variable-row="${VAR_ID}"]`)).not.toBeNull();
  });

  test("Insert: the variable by name and value; placed at the caret, then its use is listed by page", async () => {
    covers("panel:paged.text-variables");
    const h = await mountPanel(TextVariablesPanel, {
      id: ID,
      scene: richScene,
    });
    await ready(h);
    const row = q(h, `[data-variable-row="${VAR_ID}"]`)!;
    expect(row.textContent).toBe("ClientACME");
    await h.click(row);
    expect(q(h, `[data-variable-uses="${VAR_ID}"]`)!.textContent).toContain(
      "Not used in the text yet.",
    );
    expect(action(h, "variable-insert").disabled).toBe(true);
    await h.caret(h.scene.storyId, 0);
    await until(h, () => !action(h, "variable-insert").disabled, "the caret");
    const from = h.mark();
    await h.click(action(h, "variable-insert"));
    expect(h.mutations(from)).toEqual([
      {
        op: "insertField",
        args: {
          storyId: h.scene.storyId,
          offset: 0,
          field: { textVariable: { variableId: VAR_ID } },
        },
      },
    ] as never);
    expect((await uses(h)).map((o) => o.source)).toEqual([VAR_ID]);
    await until(
      h,
      () => q(h, "[data-variable-use]") !== null,
      "the use listed",
    );
  });

  test("Definitions: the draft writes nothing until Apply; Apply is one write; one Undo restores the definition", async () => {
    covers("panel:paged.text-variables");
    const h = await mountPanel(TextVariablesPanel, {
      id: ID,
      scene: richScene,
    });
    await ready(h);
    await h.click(q(h, '[data-variables-tab="definitions"]')!);
    expect(field(h, "name").value).toBe("Client");
    expect(field(h, "contents").value).toBe("ACME");
    expect(q(h, "[data-variable-type]")!.textContent).toBe("CustomTextType");
    const from = h.mark();
    await h.user.clear(field(h, "contents"));
    await h.user.type(field(h, "contents"), "Globex");
    await h.settle();
    expect(h.mutations(from)).toEqual([]);
    // The draft is previewed (no use in the text yet).
    expect(q(h, '[data-variable-preview="ready"]')!.textContent).toContain(
      "Preview of all 0 uses",
    );
    await h.click(action(h, "variable-apply"));
    expect(h.mutations(from)).toEqual([
      {
        op: "set",
        args: {
          address: TV,
          path: "textVariableContents",
          value: { type: "text", value: "Globex" },
        },
      },
    ] as never);
    expect(await h.get(TV, "textVariableContents")).toEqual({
      type: "text",
      value: "Globex",
    });
    await h.act(() => h.client.undo());
    expect(await h.get(TV, "textVariableContents")).toEqual({
      type: "text",
      value: "ACME",
    });
  });

  test("Rename and new text: every use listed with what it will print before Apply; one batch; one Undo returns the definition and the uses", async () => {
    covers("panel:paged.text-variables");
    const h = await mountPanel(TextVariablesPanel, {
      id: ID,
      scene: usedScene,
    });
    await ready(h);
    const before = await uses(h);
    expect(before.map((o) => o.value)).toEqual(["ACME", "ACME"]);
    await h.click(q(h, '[data-variables-tab="definitions"]')!);
    const from = h.mark();
    await h.user.clear(field(h, "name"));
    await h.user.type(field(h, "name"), "Customer");
    await h.user.clear(field(h, "contents"));
    await h.user.type(field(h, "contents"), "Globex");
    await h.settle();
    expect(q(h, '[data-variable-preview="ready"]')!.textContent).toContain(
      "Preview of all 2 uses",
    );
    const shown = [
      ...h.root.querySelectorAll<HTMLElement>("[data-variable-preview-use]"),
    ].map((e) => e.textContent);
    expect(shown).toHaveLength(2);
    for (const line of shown) expect(line).toContain("Globex");
    expect(h.mutations(from)).toEqual([]);

    await h.click(action(h, "variable-apply"));
    expect(h.mutations(from)).toEqual([
      {
        op: "batch",
        args: {
          label: "Apply to all uses",
          ops: [
            {
              op: "set",
              args: {
                address: TV,
                path: "textVariableName",
                value: { type: "text", value: "Customer" },
              },
            },
            {
              op: "set",
              args: {
                address: TV,
                path: "textVariableContents",
                value: { type: "text", value: "Globex" },
              },
            },
          ],
        },
      },
    ] as never);
    expect(await h.get(TV, "textVariableContents")).toEqual({
      type: "text",
      value: "Globex",
    });
    // Both uses still link to the variable.
    expect((await uses(h)).map((o) => o.source)).toEqual([VAR_ID, VAR_ID]);

    // One Undo: the definition and the two uses as they were.
    await h.act(() => h.client.undo());
    expect(await h.get(TV, "textVariableName")).toEqual({
      type: "text",
      value: "Client",
    });
    expect(await h.get(TV, "textVariableContents")).toEqual({
      type: "text",
      value: "ACME",
    });
    const restored = await uses(h);
    expect(restored.map((o) => [o.source, o.value])).toEqual(
      before.map((o) => [o.source, o.value]),
    );
  });

  test("New… opens the typed form prefilled; running it creates the variable", async () => {
    covers(
      "panel:paged.text-variables",
      "command:paged.core.createTextVariable",
    );
    const h = await mountPanel(withDialog(TextVariablesPanel), {
      id: ID,
      scene: richScene,
    });
    await ready(h);
    await h.click(action(h, "text-variable-new"));
    const form = await coreCommandForm(h);
    expect(form.dataset.coreCommandDialog).toBe("createTextVariable");
    expect(
      form.querySelector<HTMLInputElement>('[data-core-command-arg="name"]')!
        .value,
    ).toBe("New variable");
    const from = h.mark();
    await h.click(form.querySelector("[data-core-command-run]")!);
    expect(h.mutations(from).map((m) => (m as { op: string }).op)).toEqual([
      "createTextVariable",
    ]);
    await until(
      h,
      () => h.root.querySelectorAll("[data-variable-row]").length === 2,
      "the new variable",
    );
  });

  test("Delete removes the picked variable; the panel says there are none", async () => {
    covers(
      "panel:paged.text-variables",
      "command:paged.core.deleteTextVariable",
    );
    const h = await mountPanel(TextVariablesPanel, {
      id: ID,
      scene: richScene,
    });
    await ready(h);
    const from = h.mark();
    await h.click(action(h, "text-variable-delete"));
    expect(h.mutations(from).map((m) => (m as { op: string }).op)).toEqual([
      "deleteTextVariable",
    ]);
    await until(
      h,
      () => q(h, "[data-options-empty]") !== null,
      "the empty state",
    );
    expect(q(h, "[data-options-empty]")!.textContent).toBe(
      "This document has no text variables.",
    );
  });
});

// Issue 04: a running header on the master, "Section heading", the first
// Feature title on each page; the opening on page 1 and the feature on page
// 7 carry one each, so pages 1 to 6 print "Fieldwork" and 7 to 24 "The shape
// of paper".
const SECTION = "dTextVariablenSection";
const SECTION_TV = `textVariable:${SECTION}`;
/** The running head's own text; the variable follows it. */
const HEADER = "Issue 04 · ";
const ISSUE_PAGES = Array.from({ length: 24 }, (_, i) => `p${i + 1}`);
const set = (text: string, style?: string) => ({
  text,
  ...(style ? { style } : {}),
  characterAttrs: `AppliedFont="Inter" FontStyle="Regular" PointSize="12"`,
});
const sectionIdml = () =>
  buildFixtureIdml({
    name: "Issue 04",
    pages: ISSUE_PAGES.map((id) => ({
      id,
      items:
        id === "p1"
          ? [textFrame("tfOpen", [72, 72, 300, 540], "uOpen")]
          : id === "p7"
            ? [textFrame("tfFeature", [72, 72, 300, 540], "uFeature")]
            : [],
    })),
    masterItems: [textFrame("tfHeader", [24, 72, 60, 540], "uHeader")],
    documentItems: [
      `<TextVariable Self="${SECTION}" Name="Section heading" VariableType="MatchParagraphStyleType">` +
        `<MatchParagraphStylePreference AppliedParagraphStyle="ParagraphStyle/Feature title" SearchStrategy="FirstOnPage" ChangeCase="None" DeleteEndPunctuation="false" TextBefore="" TextAfter=""/>` +
        `</TextVariable>`,
    ],
    styles: {
      paragraph: [
        `<ParagraphStyle Self="ParagraphStyle/Feature title" Name="Feature title"/>`,
      ],
    },
    stories: [
      { id: "uHeader", paragraphs: [set(HEADER)] },
      {
        id: "uOpen",
        paragraphs: [
          set("Fieldwork", "ParagraphStyle/Feature title"),
          set("Notes from the bench."),
        ],
      },
      {
        id: "uFeature",
        paragraphs: [
          set("The shape of paper", "ParagraphStyle/Feature title"),
          set("A crease remembers the hand."),
        ],
      },
    ],
  });

/** The issue opened as the editor opens a file, with its default face
 *  (Inter), and the header variable placed after the master's running
 *  head. */
const sectionScene: SceneBuilder<undefined> = async ({ client }) => {
  await client.loadDocument(
    sectionIdml(),
    new Uint8Array(
      readFileSync(join(import.meta.dir, "../../public/fonts/Inter.ttf")),
    ),
  );
  await apply(client, {
    op: "insertField",
    args: {
      storyId: "uHeader",
      offset: [...HEADER].length,
      field: { textVariable: { variableId: SECTION } },
    },
  } as Mutation);
  return undefined;
};

/** What each use of the header prints, page by page. */
async function printedHeader(h: PanelHarness<unknown>) {
  const reply = await h.client.lookup({ kind: "textFields" });
  return (reply.answer as TextFieldOccurrence[])
    .filter((o) => o.kind === "variable" && o.source === SECTION)
    .map((o) => ({ id: o.id, source: o.source, printed: o.printed }));
}

describe("Text Variables: a running header", () => {
  test("DL-17.17 — Rename Section heading in the shared editor: all 24 uses preview with both header values before applying; one Undo leaves the original definition and the occurrence links intact", async () => {
    covers("panel:paged.text-variables");
    const h = await mountPanel(TextVariablesPanel, {
      id: ID,
      document: sectionIdml(),
      scene: sectionScene,
    });
    await ready(h);
    const before = await printedHeader(h);
    // One use, on the master, printing on all 24 pages with its page's
    // heading.
    expect(before).toHaveLength(1);
    expect(before[0]!.printed.map((p) => p.pageId)).toEqual(ISSUE_PAGES);
    const valueOn = (page: string) =>
      before[0]!.printed.find((p) => p.pageId === page)!.value;
    expect(valueOn("p6")).toBe("Fieldwork");
    expect(valueOn("p7")).toBe("The shape of paper");

    // Insert shows what it prints, page by page.
    await h.click(q(h, `[data-variable-row="${SECTION}"]`)!);
    await until(
      h,
      () => q(h, "[data-variable-use-pages]") !== null,
      "the uses",
    );
    expect(
      q(h, "[data-variable-use-pages]")!.getAttribute(
        "data-variable-use-pages",
      ),
    ).toBe("24");
    expect(q(h, '[data-variable-use-page="p1"]')!.textContent).toBe(
      "Page p1 · Fieldwork",
    );
    expect(q(h, "[data-variable-per-page]")).toBeNull();

    // Rename in the shared editor: every use previewed, nothing written.
    await h.click(q(h, '[data-variables-tab="definitions"]')!);
    expect(field(h, "name").value).toBe("Section heading");
    const from = h.mark();
    await h.user.clear(field(h, "name"));
    await h.user.type(field(h, "name"), "Feature heading");
    await h.settle();
    const preview = q(h, '[data-variable-preview="ready"]')!;
    expect(preview.textContent).toContain("Preview of all 24 uses");
    const lines = [
      ...preview.querySelectorAll<HTMLElement>("[data-variable-preview-page]"),
    ];
    expect(
      lines.map((l) => l.getAttribute("data-variable-preview-page")),
    ).toEqual(ISSUE_PAGES);
    const line = (page: string) =>
      lines.find((l) => l.getAttribute("data-variable-preview-page") === page)!
        .textContent;
    // Both header values, before anything is applied.
    expect(line("p6")).toBe("Page p6 · Fieldwork");
    expect(line("p7")).toBe("Page p7 · The shape of paper");
    expect(h.mutations(from)).toEqual([]);

    await h.click(action(h, "variable-apply"));
    expect(h.mutations(from)).toEqual([
      {
        op: "set",
        args: {
          address: SECTION_TV,
          path: "textVariableName",
          value: { type: "text", value: "Feature heading" },
        },
      },
    ] as never);
    expect(await h.get(SECTION_TV, "textVariableName")).toEqual({
      type: "text",
      value: "Feature heading",
    });
    expect(await printedHeader(h)).toEqual(before);

    // One Undo: the original definition, and the use still linked to it,
    // printing what it printed.
    await h.act(() => h.client.undo());
    expect(await h.get(SECTION_TV, "textVariableName")).toEqual({
      type: "text",
      value: "Section heading",
    });
    expect(await h.get(SECTION_TV, "textVariableType")).toEqual({
      type: "text",
      value: "MatchParagraphStyleType",
    });
    expect(await printedHeader(h)).toEqual(before);
  });
});
