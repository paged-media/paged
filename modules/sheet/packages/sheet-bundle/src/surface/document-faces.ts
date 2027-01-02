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

// The faces, default text and swatch colours a grid shows its cells in, as
// the page does.

import { useEffect, useState } from "react";

import { themeSwatchId, type GridScene } from "../../../sheet-host-model/src";
import { type FrameSurfaceSession, useSessionView } from "./surface-link";

/** The size the engine composes text no style sizes at (InDesign's). */
export const DOCUMENT_DEFAULT_SIZE_PT = 12;

/** The faces a session asked for (family|style → loaded), so each face is
 *  requested once per session. */
const requestedFaces = new WeakMap<FrameSurfaceSession, Map<string, boolean>>();

/** The CSS face descriptors of a cell style. */
function faceOfStyle(st: { bold?: boolean; italic?: boolean }): {
  style: string;
  weight: string;
  name: string;
} {
  const bold = !!st.bold;
  const italic = !!st.italic;
  return {
    style: italic ? "italic" : "normal",
    weight: bold ? "700" : "400",
    name:
      bold && italic
        ? "Bold Italic"
        : bold
          ? "Bold"
          : italic
            ? "Italic"
            : "Regular",
  };
}

/** The swatch a style's fill is read from: its document swatch, else the
 *  swatch that follows its theme slot (engine ADR 1056) — which the page
 *  lowering minted, so a theme change recolours the grid as the table. */
function fillSwatchOf(st: GridScene["styles"][number]): string | null {
  if (st.fillSwatch) return st.fillSwatch;
  return st.fillTheme && st.fillRgb
    ? themeSwatchId("cellFill", st.fillTheme)
    : null;
}

/** [`fillSwatchOf`] for the text colour. */
function textSwatchOf(st: GridScene["styles"][number]): string | null {
  if (st.textSwatch) return st.textSwatch;
  return st.textTheme && st.textRgb
    ? themeSwatchId("cellText", st.textTheme)
    : null;
}

/** The document swatch ids a scene's styles reference. */
function swatchIdsOf(scene: GridScene): string[] {
  const ids = new Set<string>();
  for (const st of scene.styles) {
    const fill = fillSwatchOf(st);
    if (fill) ids.add(fill);
    const text = textSwatchOf(st);
    if (text) ids.add(text);
    for (const line of Object.values(st.borderLines ?? {}))
      if (line?.swatch) ids.add(line.swatch);
  }
  return [...ids].sort();
}

/** `scene` with every referenced document swatch drawn in the colour the
 *  document shows it in now (P7): a swatch edited in the document recolours
 *  the grid, as it recolours the placed table. */
export function withSwatchColors(
  scene: GridScene,
  colors: ReadonlyMap<string, string>,
): GridScene {
  if (colors.size === 0) return scene;
  const pick = (
    id: string | null | undefined,
    rgb: string | null | undefined,
  ) => (id ? colors.get(id) : undefined) ?? rgb ?? null;
  return {
    ...scene,
    styles: scene.styles.map((st) => {
      const fill = fillSwatchOf(st);
      const text = textSwatchOf(st);
      if (!fill && !text && !st.borderLines) return st;
      const lines = st.borderLines
        ? Object.fromEntries(
            Object.entries(st.borderLines).map(([edge, line]) => [
              edge,
              line?.swatch
                ? { ...line, rgb: pick(line.swatch, line.rgb) }
                : line,
            ]),
          )
        : undefined;
      return {
        ...st,
        fillRgb: fill ? pick(fill, st.fillRgb) : st.fillRgb,
        textRgb: text ? pick(text, st.textRgb) : st.textRgb,
        ...(lines ? { borderLines: lines } : {}),
      };
    }),
  };
}

/** The document's current colours for the swatches `scene` references,
 *  re-read when the document's styles may have changed. */
export function useSwatchColors(
  session: FrameSurfaceSession,
  scene: GridScene | null,
): ReadonlyMap<string, string> {
  const revision = useSessionView(session, () =>
    session.documentStyleRevision(),
  );
  const [colors, setColors] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  );
  const key = scene ? swatchIdsOf(scene).join("\u0000") : "";
  useEffect(() => {
    if (!key) return;
    let live = true;
    void session.documentSwatchColors(key.split("\u0000")).then((next) => {
      if (live) setColors(next);
    });
    return () => {
      live = false;
    };
  }, [session, key, revision]);
  return colors;
}

/** The document's default text face per session (asked once). */
const textDefaults = new WeakMap<
  FrameSurfaceSession,
  Promise<{
    family: string;
    style: string | null;
    sizePt: number | null;
  } | null>
>();

/** The face and size the page gives text that names none (the document's
 *  basic paragraph style), or null until known / when unreadable. */
export function useDocumentTextDefault(
  session: FrameSurfaceSession,
): { family: string; style: string | null; sizePt: number | null } | null {
  const [value, setValue] = useState<{
    family: string;
    style: string | null;
    sizePt: number | null;
  } | null>(null);
  useEffect(() => {
    let live = true;
    let pending = textDefaults.get(session);
    if (!pending) {
      pending = session.documentTextDefault().catch(() => null);
      textDefaults.set(session, pending);
    }
    void pending.then((d) => {
      if (live) setValue(d);
    });
    return () => {
      live = false;
    };
  }, [session]);
  return value;
}

/** Load the document's faces for the families `scene` names into the
 *  page's font set; answers a counter that moves whenever one arrived, so
 *  the grid repaints in it. */
export function useDocumentFaces(
  session: FrameSurfaceSession,
  scene: GridScene | null,
  defaultFamily: string | null,
): number {
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    if (!scene || typeof document === "undefined" || !("fonts" in document))
      return;
    if (typeof FontFace === "undefined") return;
    let asked = requestedFaces.get(session);
    if (!asked) {
      asked = new Map();
      requestedFaces.set(session, asked);
    }
    let live = true;
    const wanted = [
      ...scene.styles,
      ...(defaultFamily
        ? [{ fontName: defaultFamily, bold: false, italic: false }]
        : []),
    ];
    for (const st of wanted) {
      const family = st.fontName ?? defaultFamily;
      if (!family) continue;
      const face = faceOfStyle(st);
      const key = `${family}|${face.name}`;
      if (asked.has(key)) continue;
      asked.set(key, false);
      const memo = asked;
      void session
        .documentFontFace(family, face.name)
        .then(async (got) => {
          if (!got) return;
          const ff = new FontFace(family, new Uint8Array(got.bytes), {
            style: face.style,
            weight: face.weight,
          });
          await ff.load();
          document.fonts.add(ff);
          memo.set(key, true);
          if (live) setLoaded((n) => n + 1);
        })
        .catch(() => {
          // A face the browser cannot load keeps the fallback family.
        });
    }
    return () => {
      live = false;
    };
  }, [session, scene, defaultFamily]);
  return loaded;
}
