// The manifest's `contributes.objectModel` is the one declaration of the
// module's kinds and typed commands (sheet ADR 539): the bundle registers
// what it says (`src/declared.ts`), the native host reads the same file, and
// plugin-cli validates it. Held here: everything declared is registered, and
// nothing else is.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";

import type { ObjectModelContribution } from "@paged-media/plugin-api";

import { contributeObjectModel } from "../src/object-model";
import type { WorkbookSession } from "../src/session";
import { contributeLayoutCommands } from "../src/layout-commands";
import { contributeSheetTemplateFields } from "../src/template-fields";

import { fakeBundleHost } from "./fake-host";
const HERE = dirname(fileURLToPath(import.meta.url));
const PKG = join(HERE, "..");
const MANIFEST = join(PKG, "manifest.json");

/** The model the bundle registers, captured without an engine. */
function registeredModel(): ObjectModelContribution {
  // Every `contribute.objectModel` call, merged: the kinds and commands of
  // the object model, the layout commands and the template field kinds.
  const models: ObjectModelContribution[] = [];
  const host = fakeBundleHost({
    contribute: {
      objectModel(m: ObjectModelContribution) {
        models.push(m);
        return { dispose() {}, changed() {} };
      },
    },
    document: {
      onDidChange: () => ({ dispose() {} }),
      onDidOpen: () => ({ dispose() {} }),
    },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  });
  const session = {
    objectBridge: () => ({
      run: <T>(work: T) => work,
      keep() {},
      engine: () => null,
      epoch: () => 0,
      afterWrite() {},
      loadVersion: () => false,
      setName() {},
      hostFrames: () => [],
      discoverHostFrames: async () => [],
    }),
    onDidChange: () => ({ dispose() {} }),
  } as unknown as WorkbookSession;
  const model = contributeObjectModel(host, session);
  contributeLayoutCommands(host, session).dispose();
  contributeSheetTemplateFields(host, session, model).dispose();
  model.dispose();
  return {
    kinds: models.flatMap((m) => m.kinds),
    commands: models.flatMap((m) => m.commands ?? []),
    templateFields: models.flatMap((m) => m.templateFields ?? []),
  };
}

function declaration() {
  const m = registeredModel();
  return {
    kinds: m.kinds.map((k) => ({
      kind: k.kind,
      title: k.title,
      schema: `object-model/${k.kind}.schema.json`,
    })),
    commands: (m.commands ?? []).map((c) => ({
      id: c.id,
      title: c.title,
      args: c.args,
      ...(c.result ? { result: c.result } : {}),
    })),
    templateFields: (m.templateFields ?? []).map((f) => ({
      kind: f.kind,
      title: f.title,
    })),
  };
}

/** Commands on what the person has selected or looks at (sheet ADR 546). A
 *  script names what it means instead: each has the object's property or the
 *  typed command that does the same. */
const BY_HAND = [
  // The view: nothing of it is in the workbook.
  "zoomIn",
  "zoomOut",
  "zoom100",
  "insertChart",
  "insertPicture",
  "nextObject",
  "deleteObject",
  "objectToFront",
  "objectForward",
  "objectBackward",
  "objectToBack",
  "nextSheet",
  "previousSheet",
  // sheet: delete, `name`, `freeze`; moveSheet.
  "deleteSheet",
  "renameSheet",
  "toggleFreeze",
  "moveSheetLeft",
  "moveSheetRight",
  // cell and range: `bold`, `italic`, `underline`; mergeCells.
  "toggleBold",
  "toggleItalic",
  "toggleUnderline",
  "mergeSelection",
  "unmergeSelection",
  // setColumnWidth, setRowHeight; setPrintArea, clearPrintArea.
  "fitColumns",
  "fitRows",
  "printSelection",
  "printWholeSheet",
  "insertPageBreak",
  "removePageBreaks",
  "pageSetup",
  "exportPdf",
  // Every write calculates.
  "calculateNow",
].map((name) => `media.paged.sheet.command.${name}`);

describe("the manifest declares the object model the bundle registers [sheet.objects]", () => {
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8"));

  it("kinds and typed commands match", () => {
    const declared = manifest.contributes.objectModel;
    const registered = declaration();
    const byId = <T extends { id: string }>(of: T[]) =>
      [...of].sort((a, b) => a.id.localeCompare(b.id));
    expect({
      ...registered,
      commands: byId(registered.commands),
    }).toEqual({ ...declared, commands: byId(declared.commands) });
  });

  it("each typed command shares its id with the palette command it types (the untyped list shrinks)", () => {
    const untyped = (manifest.contributes.commands as string[]).filter(
      (id) =>
        !manifest.contributes.objectModel.commands.some(
          (c: { id: string }) => c.id === id,
        ) && !BY_HAND.includes(id),
    );
    // Shrink-only: 24 untyped at the object-model baseline (2026-10-06).
    expect(untyped.sort()).toEqual([
      "media.paged.sheet.command.copySelection",
      "media.paged.sheet.command.findNext",
      "media.paged.sheet.command.hideGridInFrame",
      "media.paged.sheet.command.openGrid",
      "media.paged.sheet.command.paginateToChain",
      "media.paged.sheet.command.pasteSelection",
      "media.paged.sheet.command.showGridInFrame",
      "media.paged.sheet.command.styleFromCell",
    ]);
  });
});
