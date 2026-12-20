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

// A style's name in its own face (the brief's Styles list): what a list
// needs to set a name as its style sets text. The face's bytes come from
// the engine's font registry and are registered in the page under a name of
// their own, so a document's font is never the interface's anywhere else.
// Without the face (a missing font, a page without FontFace) a name stays in
// the interface's.

import { useEffect, useState } from "react";

import { scoped, useCanvasClient, useEditorScope } from "@paged-media/shell";
import { onDocumentChange, type CanvasClient } from "@paged-media/client";

/** How a style's name is set: the page's name for the face (null: the
 *  interface's, with the style's slant), its weight and the size in px. */
export interface StyleLook {
  readonly face: string | null;
  readonly size: number;
  readonly italic: boolean;
  readonly weight: number;
}

/** The weight a font style's name says ("SemiBold Italic": 600). */
export function weightOf(cut: string | null): number {
  const name = (cut ?? "").toLowerCase().replace(/[\s_-]/g, "");
  for (const [words, weight] of WEIGHTS) if (words.test(name)) return weight;
  return 400;
}

const WEIGHTS: readonly (readonly [RegExp, number])[] = [
  [/thin|hairline/, 100],
  [/(extra|ultra)light/, 200],
  [/light/, 300],
  [/medium/, 500],
  [/(semi|demi)bold|demi/, 600],
  [/(extra|ultra)bold/, 800],
  [/black|heavy/, 900],
  [/bold/, 700],
];

const PATHS = [
  "characterFontFamily",
  "characterFontStyle",
  "characterFontSize",
] as const;

/** The size of a name set at `points`: larger for a larger style, between
 *  the interface's text and what a row holds. */
export function nameSize(points: number | null): number {
  if (points === null || !(points > 0)) return 14;
  const steps = Math.log2(points / 8);
  return Math.min(23, Math.max(14, Math.round((14 + 2.4 * steps) * 2) / 2));
}

/** The faces the page has, by family and style (null: the engine has none). */
interface Faces {
  readonly known: Map<string, Promise<string | null>>;
  /** Ask again for the faces it did not have. */
  retry(): void;
  get(
    client: CanvasClient,
    family: string,
    style: string | null,
  ): Promise<string | null>;
}

const styleFaces = scoped<Faces>("app.styleFaces", () => {
  const known = new Map<string, Promise<string | null>>();
  const missing = new Set<string>();
  let made = 0;
  return {
    known,
    retry() {
      for (const key of missing) known.delete(key);
      missing.clear();
    },
    get(client, family, style) {
      const key = `${family}\u0000${style ?? ""}`;
      const held = known.get(key);
      if (held) return held;
      const name = `paged-style-name-${++made}`;
      const face = loadFace(client, family, style, name).then((ok) => {
        if (ok) return name;
        missing.add(key);
        return null;
      });
      known.set(key, face);
      return face;
    },
  };
});

async function loadFace(
  client: CanvasClient,
  family: string,
  style: string | null,
  name: string,
): Promise<boolean> {
  if (typeof FontFace === "undefined" || !document.fonts) return false;
  try {
    const reply = await client.send({
      kind: "requestFontFaceBytes",
      payload: { family, style },
    });
    if (reply.kind !== "fontFaceBytes" || !reply.payload.found) return false;
    // A variable font holds every weight; the name asks for its style's.
    const face = new FontFace(name, Uint8Array.from(reply.payload.bytes), {
      weight: "1 1000",
    });
    await face.load();
    document.fonts.add(face);
    return true;
  } catch {
    // No engine, or bytes the browser does not take as a font.
    return false;
  }
}

const textOf = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : null;

/** The looks of the styles at `addresses` (`style:paragraph/…`), as they
 *  become known; read again when the document changes. */
export function useStyleLooks(
  addresses: readonly string[],
): ReadonlyMap<string, StyleLook> {
  const client = useCanvasClient();
  const faces = useEditorScope().get(styleFaces);
  const [looks, setLooks] = useState<ReadonlyMap<string, StyleLook>>(new Map());
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const offFonts = client.subscribe((msg) => {
      if (msg.kind === "fontRegistered") faces.retry();
    });
    const offDocument = onDocumentChange(client, () => setTick((n) => n + 1));
    return () => {
      offFonts();
      offDocument();
    };
  }, [client, faces]);
  const asked = addresses.join("\n");
  useEffect(() => {
    if (asked === "") return;
    let over = false;
    const read = async () => {
      const report = await client.provenance({
        items: asked
          .split("\n")
          .map((address) => ({ address, paths: [...PATHS] })),
      });
      const next = new Map<string, StyleLook>();
      for (const item of report.items) {
        // What neither the style nor one it is based on sets is nobody's look.
        const of = (path: string) =>
          item.facts.find((f) => f.path === path && f.source.kind !== "default")
            ?.value;
        const family = textOf(of("characterFontFamily"));
        const points = of("characterFontSize");
        const cut = textOf(of("characterFontStyle"));
        const face = family ? await faces.get(client, family, cut) : null;
        if (over) return;
        next.set(item.address, {
          face,
          size: nameSize(typeof points === "number" ? points : null),
          italic: face === null && /italic|oblique/i.test(cut ?? ""),
          weight: weightOf(cut),
        });
      }
      if (!over) setLooks(next);
    };
    // A list without previews is a list: the names stay in the interface's.
    void read().catch(() => {});
    return () => {
      over = true;
    };
  }, [client, faces, asked, tick]);
  return looks;
}
