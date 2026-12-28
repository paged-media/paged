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

// ADR 323 — the Word properties panel declares property rows (fields, not
// widgets); every row is a row of its kind's schema and the address forms
// are well-formed (plugin-sdk validatePanelSchema).

import { describe, expect, it } from "bun:test";

import { propertyRowsOf, validatePanelSchema } from "@paged-media/plugin-sdk";

import manifest from "../manifest.json" with { type: "json" };
import { PANEL_FIELDS, schemaOf } from "../src/object-model";
import { styleDisplayName } from "../src/panels/outline-model";
import {
  BIND,
  docPropertiesPanel,
  PROPERTIES_PANEL_ID,
  publishPropertyLists,
  runOfBlock,
} from "../src/panels/properties-panel";

const kindOf = (q: string) =>
  q.slice(q.lastIndexOf("/") + 1) as Parameters<typeof schemaOf>[0];

describe("Word properties panel (property rows)", () => {
  it("validates against the manifest schemas", () => {
    expect(
      validatePanelSchema(docPropertiesPanel(), {
        pluginId: manifest.id,
        schemaOf: (k) =>
          k.startsWith(`plugin:${manifest.id}/`)
            ? schemaOf(kindOf(k))
            : undefined,
      }),
    ).toEqual([]);
  });
  it("covers every declared PANEL_FIELDS entry, each through a property row", () => {
    const rows = propertyRowsOf(docPropertiesPanel()).map(
      (r) => `${kindOf(r.field.kind!)}.${r.field.path}`,
    );
    expect(rows.sort()).toEqual(
      PANEL_FIELDS.map((f) => `${f.kind}.${f.path}`).sort(),
    );
  });
  it("is declared in the manifest", () => {
    expect(manifest.contributes.panels).toContain(PROPERTIES_PANEL_ID);
  });
  it("names a paragraph style as a person reads it", () => {
    const styles = [
      { id: "ParagraphStyle/docx-Default", name: "docx defaults" },
      { id: "ParagraphStyle/docx-Heading1", name: "heading 1" },
      {
        id: "ParagraphStyle/docx-auto-p3",
        name: "docx direct format 3",
        basedOn: "ParagraphStyle/docx-Heading1",
      },
    ];
    expect(styles.map((s) => styleDisplayName(s.id, styles))).toEqual([
      "Document defaults",
      "heading 1",
      "heading 1",
    ]);
    expect(styleDisplayName("ParagraphStyle/gone", styles)).toBe("");
  });
  it("a run belongs to its block's id and nothing else (Direct Layout 26.02)", () => {
    const P = "plugin:media.paged.doc";
    expect(runOfBlock(`${P}/run/f/b17/r1`, `${P}/block/f/b17`)).toBe(true);
    expect(runOfBlock(`${P}/run/f/b17/r1`, `${P}/block/f/b1`)).toBe(false);
    expect(runOfBlock(`${P}/run/f/b1/r1`, `${P}/block/f/b17`)).toBe(false);
    expect(runOfBlock(`${P}/run/f/b1/r1`, undefined)).toBe(false);
  });
  it("clears the run editor the moment its paragraph changes", () => {
    const values = new Map<string, unknown>();
    const listeners: Array<(name: string) => void> = [];
    const none = { dispose() {} };
    const host = {
      bindings: {
        publish(n: string, v: unknown) {
          values.set(n, v);
          for (const l of [...listeners]) l(n);
        },
        get: (n: string) => values.get(n),
        delete(n: string) {
          values.delete(n);
          for (const l of [...listeners]) l(n);
        },
        onDidChange(l: (name: string) => void) {
          listeners.push(l);
          return none;
        },
      },
      document: { onDidOpen: () => none },
      selection: { get: () => [], onDidChange: () => none },
      objects: {
        query: async () => [],
        get: async () => ({ kind: "absent" }),
        onDidChange: () => none,
      },
    };
    const P = "plugin:media.paged.doc";
    const d = publishPropertyLists(host as never);
    values.set(BIND.block, `${P}/block/f/b16`);
    values.set(BIND.run, `${P}/run/f/b16/r1`);
    host.bindings.publish(BIND.block, `${P}/block/f/b17`);
    // At once, before the new block's runs are read.
    expect(values.has(BIND.run)).toBe(false);
    expect(values.get(BIND.runs)).toEqual([]);
    // A run of the same block stays.
    values.set(BIND.run, `${P}/run/f/b17/r1`);
    host.bindings.publish(BIND.block, `${P}/block/f/b17`);
    expect(values.get(BIND.run)).toBe(`${P}/run/f/b17/r1`);
    d.dispose();
  });
});
