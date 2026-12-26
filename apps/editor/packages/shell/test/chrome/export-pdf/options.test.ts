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

// The Export PDF dialog's stored options and presets
// (chrome/export-pdf/options.ts, presets.ts): read field by field over the
// defaults (ADR 247), written back as the form, presets named and capped.

import { describe, expect, test } from "bun:test";

import {
  loadPdfForm,
  PDF_FORM_DEFAULTS,
  storePdfForm,
} from "../../../src/chrome/export-pdf/options";
import {
  loadPdfPresets,
  presetChoices,
  storePdfPresets,
  withPreset,
  withSavedPreset,
} from "../../../src/chrome/export-pdf/presets";
import {
  createEditorScope,
  type EditorScope,
} from "../../../src/state/editor-scope";
import {
  memoryStorage,
  setEditorStorage,
  type StorageAdapter,
} from "../../../src/state/storage";

const OPTIONS = "paged.exportPdf.options.v1";
const PRESETS = "paged.exportPdf.presets.v1";

/** An editor keeping its settings in `storage`. */
function editorOver(storage: StorageAdapter): EditorScope {
  const scope = createEditorScope();
  setEditorStorage(scope, storage);
  return scope;
}

/** An editor whose storage holds `values`, as JSON. */
function storageWith(values: Record<string, unknown>): EditorScope {
  const s = memoryStorage();
  for (const [k, v] of Object.entries(values)) s.setItem(k, JSON.stringify(v));
  return editorOver(s);
}

const throwing = editorOver({
  getItem: () => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("quota");
  },
  removeItem: () => {},
});

describe("the stored form", () => {
  test("nothing stored reads as the defaults", () => {
    expect(loadPdfForm(editorOver(memoryStorage()))).toEqual(PDF_FORM_DEFAULTS);
  });

  test("a storage that refuses reads as the defaults", () => {
    expect(loadPdfForm(throwing)).toBe(PDF_FORM_DEFAULTS);
  });

  test("a value the dialog does not offer reads as the default, the rest stays", () => {
    const form = loadPdfForm(
      storageWith({
        [OPTIONS]: { standard: "bogus", downsample: "150", cropMarks: true },
      }),
    );
    expect(form.standard).toBe(PDF_FORM_DEFAULTS.standard);
    expect(form.downsample).toBe("150");
    expect(form.cropMarks).toBe(true);
  });

  test("a form stored before the page scope existed reads allPages: false as a range", () => {
    expect(
      loadPdfForm(storageWith({ [OPTIONS]: { allPages: false } })).pageScope,
    ).toBe("range");
    expect(
      loadPdfForm(
        storageWith({ [OPTIONS]: { allPages: false, pageScope: "current" } }),
      ).pageScope,
    ).toBe("current");
  });

  test("a stored form reads back as it was written", () => {
    const s = editorOver(memoryStorage());
    const form = {
      ...PDF_FORM_DEFAULTS,
      standard: "pdf17" as const,
      bleedPt: "9",
    };
    storePdfForm(s, form);
    expect(loadPdfForm(s)).toEqual(form);
  });

  test("a write the storage refuses is dropped", () => {
    expect(() => storePdfForm(throwing, PDF_FORM_DEFAULTS)).not.toThrow();
  });
});

describe("the presets", () => {
  test("the built-in ones come first, then the user's as user:<name>", () => {
    const choices = presetChoices(
      (k) => k,
      [{ name: "Mine", fields: { downsample: "300" } }],
    );
    expect(choices.map((p) => p.id)).toEqual([
      "builtin:press",
      "builtin:coated",
      "builtin:print",
      "builtin:screen",
      "user:Mine",
    ]);
    expect(choices[4]).toEqual({
      id: "user:Mine",
      name: "Mine",
      fields: { downsample: "300" },
    });
  });

  test("a stored entry without a name is dropped, a name is trimmed", () => {
    const presets = loadPdfPresets(
      storageWith({
        [PRESETS]: [
          { fields: {} },
          { name: "   ", fields: {} },
          { name: " Proof ", fields: { standard: "pdf17" } },
        ],
      }),
    );
    expect(presets.map((p) => p.name)).toEqual(["Proof"]);
    expect(presets[0]!.fields.standard).toBe("pdf17");
  });

  test("a preset keeps only what a preset sets, each field shape-checked", () => {
    const [preset] = loadPdfPresets(
      storageWith({
        [PRESETS]: [
          {
            name: "Odd",
            fields: { standard: "bogus", pageScope: "range", cropMarks: true },
          },
        ],
      }),
    );
    expect(preset!.fields.standard).toBe(PDF_FORM_DEFAULTS.standard);
    expect(preset!.fields.cropMarks).toBe(true);
    // The pages and the profile belong to the document at hand.
    expect("pageScope" in preset!.fields).toBe(false);
    expect("pageFrom" in preset!.fields).toBe(false);
    expect("pageTo" in preset!.fields).toBe(false);
    expect("outputIntentProfile" in preset!.fields).toBe(false);
  });

  test("no list stored, or a storage that refuses, reads as none", () => {
    expect(loadPdfPresets(storageWith({ [PRESETS]: { name: "x" } }))).toEqual(
      [],
    );
    expect(loadPdfPresets(throwing)).toEqual([]);
  });

  test("saving replaces a namesake and keeps the newest twenty", () => {
    const form = { ...PDF_FORM_DEFAULTS, downsample: "150" as const };
    let presets = withSavedPreset([], "A", PDF_FORM_DEFAULTS);
    presets = withSavedPreset(presets, "A", form);
    expect(presets).toHaveLength(1);
    expect(presets[0]!.fields.downsample).toBe("150");
    expect("pageScope" in presets[0]!.fields).toBe(false);
    for (let i = 0; i < 25; i++)
      presets = withSavedPreset(presets, `P${i}`, form);
    expect(presets).toHaveLength(20);
    expect(presets[0]!.name).toBe("P5");
    expect(presets[19]!.name).toBe("P24");
  });

  test("stored presets read back as saved", () => {
    const s = editorOver(memoryStorage());
    const presets = withSavedPreset([], "Web", PDF_FORM_DEFAULTS);
    storePdfPresets(s, presets);
    expect(loadPdfPresets(s)).toEqual(presets);
    expect(() => storePdfPresets(throwing, presets)).not.toThrow();
  });

  test("the press preset takes a registered profile as its output intent when the document has none", () => {
    const press = presetChoices((k) => k, []).find(
      (p) => p.id === "builtin:press",
    )!;
    const pdf17 = { ...PDF_FORM_DEFAULTS, standard: "pdf17" as const };
    const none = { intentActive: false };
    // A blank document, a profile the engine holds: PDF/X-4 has one.
    expect(
      withPreset(pdf17, press.fields, none, ["Press CMYK"]).outputIntentProfile,
    ).toBe("Press CMYK");
    // Of several, the one for coated paper; never whichever comes first.
    const among = (profiles: string[]) =>
      withPreset(pdf17, press.fields, none, profiles).outputIntentProfile;
    expect(among(["Newsprint", "PSO Coated v3"])).toBe("PSO Coated v3");
    expect(among(["Newsprint", "House press"])).toBe("");
    // One already chosen and registered stays.
    expect(
      withPreset(
        { ...pdf17, outputIntentProfile: "Coated" },
        press.fields,
        none,
        ["Press CMYK", "Coated"],
      ).outputIntentProfile,
    ).toBe("Coated");
    // The working space has a profile: it stays the output intent.
    expect(
      withPreset(pdf17, press.fields, { intentActive: true }, ["Press CMYK"])
        .outputIntentProfile,
    ).toBe("");
    // No profile anywhere: nothing to choose, the check says so.
    expect(withPreset(pdf17, press.fields, none, []).outputIntentProfile).toBe(
      "",
    );
    // A PDF 1.7 preset needs none.
    const screen = presetChoices((k) => k, []).find(
      (p) => p.id === "builtin:screen",
    )!;
    expect(
      withPreset(pdf17, screen.fields, none, ["Press CMYK"])
        .outputIntentProfile,
    ).toBe("");
  });
});
