/*
 * This file is part of paged (https://paged.media).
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

// `paged template` (plan task F6): fill and check templates on a server with
// the same engine messages the browser's form sends.

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, expect, it } from "bun:test";

import { createHeadlessHost } from "@paged-media/plugin-sdk";

import { minimalIdml } from "../../../platform/extensions/packages/plugin-sdk/test/fixtures/minimal-idml";
import { captureNative } from "../src/native";
import {
  cli,
  describeNative,
  engineOptions,
  NOTES,
  silent,
  tempDir,
} from "./helpers";

let tmp: ReturnType<typeof tempDir>;
let templatePath = "";

/** A card: `headline` (text, at most 20 characters, "Old title") and
 *  `badge` (visibility). */
async function writeTemplate(dir: string): Promise<string> {
  const h = await createHeadlessHost({
    console: silent,
    ...(await engineOptions()),
  });
  try {
    const send = (kind: string, payload: unknown) =>
      h.host.editor.client.send({ kind, payload } as never) as Promise<{
        kind: string;
        payload: { createdId?: unknown };
      }>;
    const [pageId] = await h.load(minimalIdml());
    await send("setSessionPolicy", { policy: { role: "author" } });
    const mutate = (m: unknown) => send("mutate", m);
    const text = await mutate({
      op: "insertTextFrame",
      args: { pageId, bounds: [10, 10, 60, 200] },
    });
    const badge = await mutate({
      op: "insertFrame",
      args: { pageId, bounds: [80, 10, 100, 30] },
    });
    const policy = (name: string, kind: string, constraints = {}) =>
      JSON.stringify({ v: 1, data: { field: { name, kind, constraints } } });
    await mutate({
      op: "setPluginMetadata",
      args: {
        elementId: text.payload.createdId,
        key: "x-paged:template",
        value: policy("headline", "text", { maxLength: 20 }),
      },
    });
    await mutate({
      op: "setPluginMetadata",
      args: {
        elementId: badge.payload.createdId,
        key: "x-paged:template",
        value: policy("badge", "visibility"),
      },
    });
    const rows = (await h.host.editor.client.collection(
      "templateFields" as never,
    )) as {
      field: { name: string };
      storyId?: string;
    }[];
    const story = rows.find((r) => r.field.name === "headline")!.storyId!;
    await mutate({
      op: "insertText",
      args: { storyId: story, offset: 0, text: "Old title" },
    });
    const { bytes } = await h.exportDocument("paged");
    const path = join(dir, "card.paged");
    writeFileSync(path, bytes);
    return path;
  } finally {
    h.dispose();
  }
}

beforeAll(async () => {
  tmp = tempDir();
  templatePath = await writeTemplate(tmp.dir);
});
afterAll(() => tmp.done());

describeNative("paged template", () => {
  it("lists the fields with their values", async () => {
    const r = await cli(["template", "fields", templatePath, NOTES]);
    expect(r.code).toBe(0);
    const byName = Object.fromEntries(
      (r.json.fields as { field: { name: string }; value: unknown }[]).map(
        (f) => [f.field.name, f.value],
      ),
    );
    expect(byName).toEqual({
      headline: { kind: "text", text: "Old title" },
      badge: { kind: "visible", visible: true },
    });
  });

  it("fills the template as a filler and writes the result", async () => {
    const out = join(tmp.dir, "filled.paged");
    const r = await cli([
      "template",
      "fill",
      templatePath,
      "--values",
      JSON.stringify({ headline: "Ada Example", badge: false }),
      "-o",
      out,
      NOTES,
    ]);
    expect(r.code).toBe(0);
    const got = await cli(["template", "fields", out, NOTES]);
    const byName = Object.fromEntries(
      (got.json.fields as { field: { name: string }; value: unknown }[]).map(
        (f) => [f.field.name, f.value],
      ),
    );
    expect(byName).toEqual({
      headline: { kind: "text", text: "Ada Example" },
      badge: { kind: "visible", visible: false },
    });
  });

  it("writes a PDF straight from the filled template", async () => {
    const out = join(tmp.dir, "filled.pdf");
    const r = await cli([
      "template",
      "fill",
      templatePath,
      "--values",
      JSON.stringify({ headline: "Print me" }),
      "-o",
      out,
      NOTES,
    ]);
    expect(r.code).toBe(0);
    expect(r.json.format).toBe("pdf");
    expect(r.json.bytes).toBeGreaterThan(500);
  });

  it("refuses values that do not fit, and writes nothing", async () => {
    const r = await cli([
      "template",
      "fill",
      templatePath,
      "--values",
      JSON.stringify({
        headline: "A headline much longer than twenty characters",
      }),
      "-o",
      join(tmp.dir, "never.paged"),
      NOTES,
    ]);
    expect(r.code).toBe(1);
    expect(r.out + r.err).toContain("longer than the field allows");
  });

  it("checks a submission: its fields only, or a change the template did not allow", async () => {
    const filled = join(tmp.dir, "submitted.paged");
    expect(
      (
        await cli([
          "template",
          "fill",
          templatePath,
          "--values",
          '{"headline":"Ada"}',
          "-o",
          filled,
          NOTES,
        ])
      ).code,
    ).toBe(0);
    const ok = await cli(["template", "check", templatePath, filled, NOTES]);
    expect(ok.code).toBe(0);
    expect(ok.json.ok).toBe(true);

    // Tamper: an editor moves the badge in the submission.
    const tampered = join(tmp.dir, "tampered.paged");
    const moved = await cli([
      "set",
      filled,
      "rectangle:u2",
      "frameBounds",
      "[90, 10, 110, 30]",
      "-o",
      tampered,
      NOTES,
    ]);
    expect(moved.code).toBe(0);
    const bad = await cli(["template", "check", templatePath, tampered, NOTES]);
    expect(bad.code).toBe(1);
    expect(bad.json.ok).toBe(false);
    // What the native program finds, and no module object beside it.
    const native = await cli([
      "template",
      "check",
      templatePath,
      tampered,
      "--json",
    ]);
    expect(native.code).toBe(1);
    const { ok: same, pagesThatDiffer, documentDiffers } = native.json;
    expect(bad.json).toMatchObject({
      ok: same,
      pagesThatDiffer,
      documentDiffers,
      differences: [],
    });
  });
});

describeNative("paged-node template with a plug-in's field", () => {
  const INK = `--plugins=${join(import.meta.dirname, "fixtures", "ink-plugin.ts")}`;
  let card = "";

  /** The card with one more frame, its fill the plug-in's field `ink`. */
  beforeAll(async () => {
    card = join(tmp.dir, "ink.paged");
    const field = {
      name: "ink",
      kind: "module",
      module: {
        kind: "acme.ink.fill",
        grants: ["appearance.fill"],
        def: { swatches: ["Color/Black", "Color/Paper"] },
      },
    };
    const label = JSON.stringify({ v: 1, data: { field } });
    const script = join(tmp.dir, "ink.js");
    writeFileSync(
      script,
      `const [page] = JSON.parse(paged.pages());
       const box = String(paged.insertFrame(page.selfId, [120, 10, 150, 60]));
       paged.set(box, "frameFillColor", "Color/Paper");
       paged.setPluginMetadata(box, "x-paged:template", ${JSON.stringify(label)});`,
    );
    const said = await captureNative(
      ["script", templatePath, script, "--role=author", "-o", card],
      tmp.dir,
    );
    expect(said.code, said.stderr).toBe(0);
  });

  const values = (rows: { field: { name: string }; value: unknown }[]) =>
    Object.fromEntries(rows.map((r) => [r.field.name, r.value]));
  const fill = (given: unknown, out: string, ...more: string[]) =>
    cli([
      "template",
      "fill",
      card,
      `--values=${JSON.stringify(given)}`,
      "-o",
      out,
      ...more,
    ]);

  it("lists its kind and its value beside the program's own", async () => {
    const kinds = await cli(["template", "kinds", INK]);
    const ids = (kinds.json.kinds as { kind: string }[]).map((k) => k.kind);
    expect(ids).toContain("acme.ink.fill");
    expect(ids).toContain("media.paged.sheet.cell");
    const loaded = await cli(["template", "fields", card, INK]);
    expect(values(loaded.json.fields)).toMatchObject({
      headline: { kind: "text", text: "Old title" },
      ink: { kind: "module", value: "Color/Paper" },
    });
    const alone = await cli(["template", "fields", card, "--json"]);
    expect(values(alone.json.fields)["ink"]).toBeNull();
  });

  it("fills it with the program's own, and checks both", async () => {
    const out = join(tmp.dir, "inked.paged");
    const given = { ink: "Color/Black", headline: "Ada", badge: false };
    const r = await fill(given, out, INK);
    expect(r.code, r.err).toBe(0);
    const expected = {
      headline: { kind: "text", text: "Ada" },
      badge: { kind: "visible", visible: false },
      ink: { kind: "module", value: "Color/Black" },
    };
    expect(values(r.json.fields)).toEqual(expected);
    const got = await cli(["template", "fields", out, INK]);
    expect(values(got.json.fields)).toEqual(expected);
    const ok = await cli(["template", "check", card, out, INK]);
    expect(ok.code, ok.out).toBe(0);
    // Without the plug-in the fill is a change nobody can explain.
    const unknown = await cli(["template", "check", card, out, "--json"]);
    expect(unknown.code).toBe(1);
  });

  it("refuses what the plug-in refuses, and writes nothing", async () => {
    const out = join(tmp.dir, "never-inked.paged");
    const r = await fill({ ink: "Color/Red", headline: "Ada" }, out, INK);
    expect(r.code).toBe(1);
    expect(r.out + r.err).toContain("Color/Red is not allowed");
    expect(existsSync(out)).toBe(false);
    const alone = await fill({ ink: "Color/Black" }, out);
    expect(alone.code).toBe(1);
    expect(existsSync(out)).toBe(false);
  });
});

/** A document tagged the way an InDesign template is (engine ADR 1002): a
 *  text frame's story tagged `Letter`, "Ada" in it tagged `Name` (labelled),
 *  and a graphic frame tagged `Photo`, saved as IDML. */
async function writeTagged(dir: string): Promise<string> {
  const h = await createHeadlessHost({
    console: silent,
    ...(await engineOptions()),
  });
  try {
    const send = (kind: string, payload: unknown) =>
      h.host.editor.client.send({ kind, payload } as never) as Promise<{
        kind: string;
        payload: { createdId?: { id: string } };
      }>;
    const [pageId] = await h.load(minimalIdml());
    await send("setSessionPolicy", { policy: { role: "author" } });
    const mutate = (m: unknown) => send("mutate", m);
    const text = await mutate({
      op: "insertTextFrame",
      args: { pageId, bounds: [10, 10, 60, 200] },
    });
    const photo = await mutate({
      op: "insertFrame",
      args: { pageId, bounds: [80, 10, 140, 120] },
    });
    const stories = (await h.host.editor.client.collection(
      "stories" as never,
    )) as { selfId: string }[];
    const storyId = stories[stories.length - 1]!.selfId;
    await mutate({
      op: "insertText",
      args: { storyId, offset: 0, text: "Dear Ada, welcome." },
    });
    await mutate({
      op: "tagItem",
      args: { item: text.payload.createdId!.id, tag: "Letter" },
    });
    await mutate({
      op: "tagRange",
      args: { storyId, start: 5, end: 8, tag: "Name", selfId: "dxName" },
    });
    await mutate({
      op: "setXmlAttribute",
      args: { element: "dxName", name: "label", value: "First name" },
    });
    await mutate({
      op: "tagItem",
      args: { item: photo.payload.createdId!.id, tag: "Photo" },
    });
    const { bytes } = await h.exportDocument("idml");
    const path = join(dir, "tagged.idml");
    writeFileSync(path, bytes);
    return path;
  } finally {
    h.dispose();
  }
}

describeNative("paged template ingest", () => {
  it("opens a tagged document as a template and writes it", async () => {
    const tagged = await writeTagged(tmp.dir);
    const out = join(tmp.dir, "ingested.paged");
    const r = await cli([
      "template",
      "ingest",
      tagged,
      "-o",
      out,
      "--json",
      NOTES,
    ]);
    expect(r.code, r.err).toBe(0);
    const rows = r.json.fields as {
      field: { name: string; kind: string; label?: string };
      value: unknown;
    }[];
    expect(rows.map((f) => [f.field.name, f.field.kind])).toEqual([
      ["Name", "textRun"],
      ["Photo", "image"],
    ]);
    expect(rows[0]!.field.label).toBe("First name");
    expect(rows[0]!.value).toEqual({ kind: "text", text: "Ada" });
    expect(r.json.skipped).toEqual([
      expect.objectContaining({
        tag: "Letter",
        reason: "its tagged ranges are the fields",
      }),
    ]);
    // The written template fills like any other.
    const filled = join(tmp.dir, "ingested-filled.paged");
    const fill = await cli([
      "template",
      "fill",
      out,
      "--values",
      JSON.stringify({ Name: "Grace" }),
      "-o",
      filled,
      NOTES,
    ]);
    expect(fill.code).toBe(0);
    const got = await cli(["template", "fields", filled, NOTES]);
    const name = (
      got.json.fields as { field: { name: string }; value: unknown }[]
    ).find((f) => f.field.name === "Name");
    expect(name?.value).toEqual({ kind: "text", text: "Grace" });
  });

  it("refuses a document with nothing tagged", async () => {
    const r = await cli([
      "template",
      "ingest",
      templatePath,
      "-o",
      join(tmp.dir, "never.paged"),
      NOTES,
    ]);
    expect(r.code).toBe(1);
    expect(r.out + r.err).toContain("nothing in the document is a field");
  });
});

/** Engine ADR 1017: `headline`, a text field allowing Bold and no breaks,
 *  and `layout`, an alternates field over the frames `left` and `right`. */
async function writeStyled(dir: string): Promise<string> {
  const h = await createHeadlessHost({
    console: silent,
    ...(await engineOptions()),
  });
  try {
    const send = (kind: string, payload: unknown) =>
      h.host.editor.client.send({ kind, payload } as never) as Promise<{
        kind: string;
        payload: { createdId?: unknown };
      }>;
    const [pageId] = await h.load(minimalIdml());
    await send("setSessionPolicy", { policy: { role: "author" } });
    const mutate = (m: unknown) => send("mutate", m);
    await mutate({
      op: "createCharacterStyle",
      args: { selfId: "CharacterStyle/Bold", name: "Bold" },
    });
    const text = await mutate({
      op: "insertTextFrame",
      args: { pageId, bounds: [10, 10, 60, 200] },
    });
    await mutate({
      op: "setPluginMetadata",
      args: {
        elementId: text.payload.createdId,
        key: "x-paged:template",
        value: JSON.stringify({
          v: 1,
          data: {
            field: {
              name: "headline",
              kind: "text",
              constraints: { allowedStyles: ["Bold"], breaks: "none" },
            },
          },
        }),
      },
    });
    for (const [i, name] of ["left", "right"].entries()) {
      const f = await mutate({
        op: "insertFrame",
        args: { pageId, bounds: [80, 10 + i * 60, 120, 60 + i * 60] },
      });
      const prop = (path: string, value: unknown) =>
        mutate({
          op: "setElementProperty",
          args: { elementId: f.payload.createdId, path, value },
        });
      await prop("itemName", { type: "text", value: name });
      if (i > 0) await prop("elementVisible", { type: "bool", value: false });
    }
    await mutate({
      op: "setDocumentMetadata",
      args: {
        key: "x-paged:template",
        value: JSON.stringify({
          v: 1,
          data: {
            alternates: {
              layout: {
                name: "layout",
                kind: "alternates",
                members: ["left", "right"],
              },
            },
          },
        }),
      },
    });
    const { bytes } = await h.exportDocument("paged");
    const path = join(dir, "styled.paged");
    writeFileSync(path, bytes);
    return path;
  } finally {
    h.dispose();
  }
}

describeNative(
  "paged template: styled values and alternates (engine ADR 1017)",
  () => {
    it("describes, fills and checks them", async () => {
      const styled = await writeStyled(tmp.dir);
      const listed = await cli(["template", "fields", styled, NOTES]);
      expect(listed.code).toBe(0);
      const defs = Object.fromEntries(
        (
          listed.json.fields as {
            field: { name: string; constraints?: unknown; members?: string[] };
          }[]
        ).map((f) => [f.field.name, f.field]),
      );
      expect(defs["headline"]?.constraints).toEqual({
        allowedStyles: ["Bold"],
        breaks: "none",
      });
      expect(defs["layout"]?.members).toEqual(["left", "right"]);

      const out = join(tmp.dir, "styled-filled.paged");
      const r = await cli([
        "template",
        "fill",
        styled,
        "--values",
        JSON.stringify({
          headline: [{ text: "Ada " }, { text: "Lovelace", style: "Bold" }],
          layout: "right",
        }),
        "-o",
        out,
        NOTES,
      ]);
      expect(r.code, r.out + r.err).toBe(0);
      const values = Object.fromEntries(
        (r.json.fields as { field: { name: string }; value: unknown }[]).map(
          (f) => [f.field.name, f.value],
        ),
      );
      expect(values).toEqual({
        headline: {
          kind: "runs",
          runs: [{ text: "Ada " }, { text: "Lovelace", style: "Bold" }],
        },
        layout: { kind: "alternate", member: "right" },
      });
      const ok = await cli(["template", "check", styled, out, NOTES]);
      expect(ok.code, ok.out + ok.err).toBe(0);

      for (const [values, problem] of [
        [
          { headline: [{ text: "x", style: "Italic" }] },
          "the field does not allow this character style",
        ],
        [{ headline: "two\nlines" }, "the field takes no paragraph breaks"],
        [{ layout: "middle" }, "no alternate has this name"],
      ] as const) {
        const bad = await cli([
          "template",
          "fill",
          styled,
          "--values",
          JSON.stringify(values),
          "-o",
          join(tmp.dir, "never-styled.paged"),
          NOTES,
        ]);
        expect(bad.code).toBe(1);
        expect(bad.out + bad.err).toContain(problem);
      }
    });
  },
);
