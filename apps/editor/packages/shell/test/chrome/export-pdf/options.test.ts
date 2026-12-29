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

import { PDF_PROFILES } from "@paged-media/helpers";
import {
  formStandardLabel,
  loadPdfForm,
  PDF_FORM_DEFAULTS,
  storePdfForm,
  withField,
} from "../../../src/chrome/export-pdf/options";
import {
  loadPdfPresets,
  presetChoices,
  storePdfPresets,
  withPreset,
  withSavedPreset,
} from "../../../src/chrome/export-pdf/presets";
import { settingsOf } from "../../../src/chrome/export-pdf/run";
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

describe("a field changed by hand", () => {
  test("a resolution of one's own drops the preset's thresholds", () => {
    const coated = withPreset(PDF_FORM_DEFAULTS, profile("print-coated"), NONE);
    expect(coated.more.downsampleAbovePpi).toBe(450);
    const own = withField(coated, "downsample", "150");
    expect(own.more.downsampleAbovePpi).toBeUndefined();
    expect(own.more.monoDownsamplePpi).toBeUndefined();
    // What says nothing about resolution stays.
    expect(own.more.jpegQuality).toBe(95);
  });

  test("a standard without transparency is flattened as the engine's profile for it does", () => {
    const x1a = withField(PDF_FORM_DEFAULTS, "standard", "pdfx1a");
    expect(x1a.more).toEqual({ flattener: "vector", flattenerPreset: "high" });
    expect(withField(x1a, "standard", "pdfx4").more).toEqual({});
  });

  test("another standard drops the preset's PDF version", () => {
    const press = withPreset(PDF_FORM_DEFAULTS, profile("press"), NONE);
    expect(formStandardLabel(press)).toBe("PDF 1.4");
    expect(formStandardLabel(withField(press, "standard", "pdfx4"))).toBe(
      "PDF/X-4",
    );
  });
});

/** What the engine's profile `name` sets. */
const profile = (name: string) =>
  presetChoices((k) => k, []).find((p) => p.id === `builtin:${name}`)!.options;
/** A document without an output intent, an engine without a profile. */
const NONE = { print: { intentActive: false }, profiles: [] };

describe("the presets", () => {
  test("the engine's profiles come first, each in words, then the user's as user:<name>", () => {
    const choices = presetChoices(
      (k) => k,
      [{ name: "Mine", options: { downsamplePpi: 300 } }],
    );
    expect(choices.map((p) => p.id)).toEqual([
      ...PDF_PROFILES.map((p) => `builtin:${p.name}`),
      "user:Mine",
    ]);
    for (const { name } of PDF_PROFILES)
      expect(
        choices.find((p) => p.id === `builtin:${name}`)!.name,
        `the profile ${name} needs words (presets.ts, PROFILE_WORDS)`,
      ).not.toBe(name);
    expect(choices.at(-1)).toEqual({
      id: "user:Mine",
      name: "Mine",
      options: { downsamplePpi: 300 },
    });
  });

  test("a profile exports exactly what the engine's `--profile` sets", () => {
    for (const { name, options } of PDF_PROFILES) {
      const { outputIntentProfile, bleedOverridePt, ...set } = options;
      const form = withPreset(PDF_FORM_DEFAULTS, profile(name), {
        print: { intentActive: true },
        profiles: ["PSO Coated v3"],
      });
      const sent = settingsOf(form) as Record<string, unknown>;
      // What the form leaves off is null or false, the engine's default.
      const said = Object.fromEntries(
        Object.entries(sent).filter(
          ([key, value]) =>
            value !== null &&
            value !== false &&
            value !== "" &&
            !(key === "colorPolicy" && value === "preserveNumbers"),
        ),
      );
      // The dialog shows a bleed to 1/1000 pt.
      if (Array.isArray(bleedOverridePt)) {
        const bleed = said.bleedOverridePt as number[];
        expect(bleed[0]).toBeCloseTo(bleedOverridePt[0] as number, 3);
        delete said.bleedOverridePt;
      }
      expect(said, name).toEqual({
        ...set,
        ...(outputIntentProfile ? { outputIntentProfile } : {}),
      });
    }
  });

  test("a stored entry without a name is dropped, a name is trimmed", () => {
    const presets = loadPdfPresets(
      storageWith({
        [PRESETS]: [
          { options: {} },
          { name: "   ", options: {} },
          { name: " Proof ", options: { standard: "pdf17" } },
        ],
      }),
    );
    expect(presets).toEqual([
      { name: "Proof", options: { standard: "pdf17" } },
    ]);
  });

  test("a preset saved before it was a profile is read as what its fields set", () => {
    const [preset] = loadPdfPresets(
      storageWith({
        [PRESETS]: [
          {
            name: "Old",
            fields: {
              standard: "bogus",
              downsample: "300",
              cropMarks: true,
              useDocumentBleed: false,
              bleedPt: "9",
            },
          },
        ],
      }),
    );
    expect(preset!.options).toMatchObject({
      standard: PDF_FORM_DEFAULTS.standard,
      downsamplePpi: 300,
      cropMarks: true,
      bleedOverridePt: [9, 9, 9, 9],
    });
    // The pages belong to the document at hand.
    expect("pageFrom" in preset!.options).toBe(false);
  });

  test("no list stored, or a storage that refuses, reads as none", () => {
    expect(loadPdfPresets(storageWith({ [PRESETS]: { name: "x" } }))).toEqual(
      [],
    );
    expect(loadPdfPresets(throwing)).toEqual([]);
  });

  test("saving replaces a namesake and keeps the newest twenty", () => {
    let presets = withSavedPreset([], "A", { downsamplePpi: 300 });
    presets = withSavedPreset(presets, "A", { downsamplePpi: 150 });
    expect(presets).toEqual([{ name: "A", options: { downsamplePpi: 150 } }]);
    for (let i = 0; i < 25; i++)
      presets = withSavedPreset(presets, `P${i}`, {});
    expect(presets).toHaveLength(20);
    expect(presets[0]!.name).toBe("P5");
    expect(presets[19]!.name).toBe("P24");
  });

  test("stored presets read back as saved", () => {
    const s = editorOver(memoryStorage());
    const presets = withSavedPreset([], "Web", profile("screen"));
    storePdfPresets(s, presets);
    expect(loadPdfPresets(s)).toEqual(presets);
    expect(() => storePdfPresets(throwing, presets)).not.toThrow();
  });

  test("a print preset takes a registered profile as its output intent when the document has none", () => {
    const pdf17 = { ...PDF_FORM_DEFAULTS, standard: "pdf17" as const };
    const intent = (
      name: string,
      profiles: string[],
      form = pdf17,
      intentActive = false,
    ) =>
      withPreset(form, profile(name), { print: { intentActive }, profiles })
        .outputIntentProfile;
    // A blank document, a profile the engine holds: PDF/X-4 has one.
    expect(intent("print", ["Press CMYK"])).toBe("Press CMYK");
    // Of several, the one for coated paper; never whichever comes first.
    expect(intent("print", ["Newsprint", "PSO Coated v3"])).toBe(
      "PSO Coated v3",
    );
    expect(intent("print", ["Newsprint", "House press"])).toBe("");
    // One already chosen and registered stays.
    const chosen = { ...pdf17, outputIntentProfile: "Coated" };
    expect(intent("print", ["Press CMYK", "Coated"], chosen)).toBe("Coated");
    // The document has its own: it stays the output intent.
    expect(intent("print", ["Press CMYK"], chosen, true)).toBe("");
    // No profile anywhere: nothing to choose, the check says so.
    expect(intent("print", [])).toBe("");
    // A PDF 1.7 preset needs none.
    expect(intent("screen", ["Press CMYK"])).toBe("");
  });

  test("a preset that names its output intent gets it, however its file spells it", () => {
    const colour = (profiles: string[]) => ({
      print: { intentActive: true },
      profiles,
    });
    const coated = (profiles: string[]) =>
      withPreset(PDF_FORM_DEFAULTS, profile("print-coated"), colour(profiles))
        .outputIntentProfile;
    expect(coated(["Newsprint", "PSOcoated_v3.icc"])).toBe("PSOcoated_v3.icc");
    // Not loaded: still named, so the check can say it is missing.
    expect(coated(["Newsprint"])).toBe("PSO Coated v3");
  });
});
