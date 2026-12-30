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

// The recipe store's READ over a fake host whose parts and document label
// are plain maps, so the cases a real engine cannot stage cheaply are
// exact: an InDesign save (every part gone, the label kept), an undone first
// write, a part the label no longer names.

import { describe, expect, it } from "bun:test";

import type { PluginMetadataEnvelope } from "@paged-media/plugin-api";

import {
  readRecipe,
  readRecipeBytes,
  recipeOriginPath,
  recipePartPath,
  stampBase,
  writeRecipeInPlace,
  type RecipeHost,
  type RecipeLabelEntry,
} from "../src/recipe-store";

const enc = (s: string) => new TextEncoder().encode(s);
const library = (...repeats: string[]) => JSON.stringify({ v: 1, repeats });
const PART = "repeat.json";

function fakeHost() {
  const parts = new Map<string, Uint8Array>();
  let label: PluginMetadataEnvelope | null = null;
  let labelReads = 0;
  const host: RecipeHost = {
    supports: () => true,
    log: { debug() {}, info() {}, warn() {}, error() {} } as never,
    parts: {
      read: async (p: string) => parts.get(p) ?? null,
      write: async (p: string, b: Uint8Array) => void parts.set(p, b),
      list: async () => [...parts.keys()],
      delete: async (p: string) => void parts.delete(p),
    } as never,
    document: {
      getDocumentMetadata: async () => {
        labelReads++;
        return label;
      },
    },
  };
  /** The state the label names, and the parts the engine leaves with it. */
  const commit = (h: string, text: string, inline = true) => {
    const entry: RecipeLabelEntry = { h, ...(inline ? { inline: text } : {}) };
    label = { v: 1, data: { recipes: { repeat: entry } } };
    if (!inline) parts.set(recipePartPath("repeat", h), enc(text));
    parts.set(PART, stampBase(enc(text), h));
  };
  const read = async () => {
    const bytes = await readRecipeBytes(host, PART);
    return bytes && JSON.parse(new TextDecoder().decode(bytes));
  };
  return {
    host,
    parts,
    commit,
    read,
    setLabel: (l: PluginMetadataEnvelope | null) => (label = l),
    label: () => label,
    reads: () => labelReads,
  };
}

describe("recipe store — one read", () => {
  it("a document only an older version wrote reads its part and never asks the label", async () => {
    const f = fakeHost();
    f.parts.set(PART, enc(library("A")));
    expect(await f.read()).toEqual({ v: 1, repeats: ["A"] });
    expect(f.reads()).toBe(0);
  });

  it("follows the label through undo, back to the state before the first labelled write", async () => {
    const f = fakeHost();
    f.parts.set(recipeOriginPath("repeat"), enc(library("A")));
    f.commit("b", library("B"));
    const first = f.label();
    f.commit("c", library("C"), false);
    expect(await f.read()).toEqual({ v: 1, repeats: ["C"] });
    f.setLabel(first);
    expect(await f.read()).toEqual({ v: 1, repeats: ["B"] });
    f.setLabel(null);
    expect(await f.read()).toEqual({ v: 1, repeats: ["A"] });
  });

  it("ADR 559 — with every part dropped (an InDesign save) the library reads from the label", async () => {
    const f = fakeHost();
    f.commit("b", library("Ü"));
    f.parts.clear();
    expect(await f.read()).toEqual({ v: 1, repeats: ["Ü"] });
  });

  it("a library that was too large for the label and lost its part is gone", async () => {
    const f = fakeHost();
    f.commit("b", library("B"), false);
    f.parts.clear();
    expect(await readRecipe(f.host, PART)).toEqual({
      bytes: null,
      damage: "gone",
    });
  });

  it("a write in place is what reads next", async () => {
    const f = fakeHost();
    f.commit("b", library("B"));
    await writeRecipeInPlace(f.host, PART, enc(library("D")));
    expect(await f.read()).toEqual({ v: 1, repeats: ["D"] });
  });
});
