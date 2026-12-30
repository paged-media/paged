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

// paged.doc's Properties panel in the editor (Direct Layout 26.02): the run
// editor belongs to one paragraph, and a run's edit and its undo touch
// that paragraph only, through the editor's bundle loader, object registry
// and schema renderer.

import { existsSync, readFileSync } from "node:fs";

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";

import type { ImporterContribution } from "@paged-media/plugin-api";
import { docBundle } from "@paged-media/doc";

import { unmountAll } from "./harness";
import {
  headlessDocument,
  mountModulePanel,
  replaceZipPart,
  repoPath,
  wasmFromDisk,
  type ModulePanelHarness,
} from "./support/module-panel";

const DOC_WASM = repoPath(
  "modules/doc/packages/doc-bundle/bin/docx_js_bg.wasm",
);
const FIXTURE = repoPath(
  "modules/doc/packages/doc-bundle/test/fixtures/direct-format.docx",
);
const built = existsSync(DOC_WASM) || process.env.CI === "true";
const P = "plugin:media.paged.doc";
const PANEL = "media.paged.doc.panel.properties";
const BIND = {
  block: "doc.properties.block",
  run: "doc.properties.run",
  runs: "doc.properties.runs",
};

let restore: () => void = () => {};
beforeAll(() => {
  restore = wasmFromDisk();
});
afterAll(() => restore());
afterEach(unmountAll);

type H = ModulePanelHarness<undefined>;

/** Twenty paragraphs; 17 and 18 open with the same words, 18 in three
 *  runs (the second bold), 17 in two (the first italic). */
function paperStudy(): Uint8Array {
  const run = (text: string, rPr = "") =>
    `<w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
  const p = (...runs: string[]) => `<w:p>${runs.join("")}</w:p>`;
  const body: string[] = [];
  for (let i = 1; i <= 20; i++) {
    if (i === 17)
      body.push(
        p(run("Fold the sheet ", "<w:i/>"), run("along the long edge.")),
      );
    else if (i === 18)
      body.push(
        p(
          run("Fold the sheet "),
          run("twice", "<w:b/>"),
          run(" before trimming."),
        ),
      );
    else body.push(p(run(`Paragraph ${i} of the paper study.`)));
  }
  return replaceZipPart(
    new Uint8Array(readFileSync(FIXTURE)),
    "word/document.xml",
    (xml) =>
      xml.replace(
        /<w:body>[\s\S]*?(<w:sectPr)/,
        (_m, sect: string) => `<w:body>${body.join("")}${sect}`,
      ),
  );
}

const document = () =>
  headlessDocument(docBundle, async (h) => {
    const importer = h.contributions.find(
      (c) => c.kind === "importer" && c.id === "media.paged.doc.importer.docx",
    )!.value as ImporterContribution;
    await importer.import({
      name: "Paper study.docx",
      bytes: paperStudy(),
      mimeType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
  });

describe.skipIf(!built)("paged.doc's Properties panel in the editor", () => {
  test("DL-26.02 — run 2 of paragraph 18 is edited and undone; paragraph 17, opening with the same words, keeps its text and formatting throughout", async () => {
    const h: H = await mountModulePanel(docBundle, PANEL, {
      document: await document(),
    });
    const objects = h.bundleHost.objects;
    const [doc] = await objects.query(`${P}/docxDocument`);
    expect(doc).toBeDefined();
    const frame = doc!.slice(doc!.lastIndexOf("/") + 1);
    const stories = await objects.get(doc!, "stories");
    const story = String((stories as { value: string[] }).value[0]!).replace(
      /^story:/,
      "",
    );
    const paragraphs = async () =>
      (await h.bundleHost.document.storyContent(story))?.paragraphs ?? [];
    const p17 = async () => JSON.stringify((await paragraphs())[16]);
    const before17 = await p17();
    expect(before17).toContain("Fold the sheet ");
    const before18 = JSON.stringify((await paragraphs())[17]);

    // The Word frame selected, paragraph 17's second run in the editor.
    await h.select([{ kind: "textFrame", id: frame }]);
    await h.settle();
    const block = (n: number) => `${P}/block/${frame}/b${n - 1}`;
    const runOf = (n: number, r: number) =>
      `${P}/run/${frame}/b${n - 1}/r${r - 1}`;
    await h.act(() => h.bundleHost.bindings.publish(BIND.block, block(17)));
    await h.settle();
    await h.act(() => h.bundleHost.bindings.publish(BIND.run, runOf(17, 2)));
    await h.settle();

    // Paragraph 18: the run editor is cleared at once — no run of 17 is
    // left to write into while 18's runs are read.
    let stale: unknown = "unread";
    const seen = h.bundleHost.bindings.onDidChange((name) => {
      if (name === BIND.block) stale = h.bundleHost.bindings.get(BIND.run);
    });
    await h.act(() => h.bundleHost.bindings.publish(BIND.block, block(18)));
    seen.dispose();
    expect(stale === undefined || String(stale).includes("/b17/")).toBe(true);
    await h.settle();

    // Run 2 of paragraph 18, chosen in the Run list.
    // The list reads the paragraph's runs from the module: wait for them.
    const run18 = () =>
      h.root
        .querySelector(`[data-list-row="${runOf(18, 2)}"]`)
        ?.querySelector<HTMLElement>("[data-list-row-select]");
    for (let i = 0; i < 50 && !run18(); i++) await h.settle();
    const runRow = run18();
    expect(runRow).toBeDefined();
    await h.click(runRow!);
    await h.settle();
    expect(h.bundleHost.bindings.get(BIND.run)).toBe(runOf(18, 2));
    const field = h.root.querySelector<HTMLInputElement>(
      '[data-plugin-property-field="text"] input, [data-plugin-property-field="text"] textarea',
    )!;
    expect(field.value).toBe("twice");

    // The edit: paragraph 18 changes, 17 does not.
    // The module writes it, between requests of its own: wait for the text.
    const text18 = async () =>
      (await paragraphs())[17]!.runs.map((r) => r.text).join("");
    await h.typeInto(field, "three times");
    for (let i = 0; i < 50 && (await text18()).includes("twice"); i++)
      await h.settle();
    expect(await text18()).toBe("Fold the sheet three times before trimming.");
    expect(await p17()).toBe(before17);

    // The undo: 18 as it was, 17 still as it was.
    await h.act(() => h.bundleHost.document.undo());
    for (let i = 0; i < 50 && !(await text18()).includes("twice"); i++)
      await h.settle();
    expect(JSON.stringify((await paragraphs())[17])).toBe(before18);
    expect(await p17()).toBe(before17);
  });
});
