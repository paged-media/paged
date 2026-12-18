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

// What a page-image export draws (the brief's 21.08: "Choose the source
// first when two exporters share an extension"): whole pages, or one page
// object alone — its own pixels, without the frame's page, the caption or
// any other page object. The choice is the editor's (per editor, kept while
// it runs), so Outputs, the Export settings and the run read one source.

import { useEffect, useState, useSyncExternalStore } from "react";

import type { CanvasClient, ElementId } from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import { regionAround } from "@paged-media/plugin-sdk";
import {
  createValueStore,
  scoped,
  useCanvasClient,
  useScoped,
  type EditorScope,
} from "@paged-media/shell";
import { artboardFileName } from "@paged-media/tools";

import { downloadBytes } from "../../../document/shell-file-saver";
import {
  encodePageImage,
  type ImageExportResult,
  type ImageSettings,
} from "../export-targets";

/** A page object as a source: the item, the page it is on, and the page
 *  region it covers (pt). */
export interface ObjectSource {
  kind: "object";
  item: ElementId;
  /** Its own name, else null (the surfaces name it by its kind). */
  name: string | null;
  pageId: string;
  region: { x: number; y: number; width: number; height: number };
}

export type ImageSource = { kind: "page" } | ObjectSource;

/** The chosen source, and the object last chosen (offered again after
 *  the page was, so the two can be compared). */
export interface ImageSourceState {
  kind: "page" | "object";
  object: ObjectSource | null;
}

const SOURCE = scoped("exportImageSource", () =>
  createValueStore<ImageSourceState>({ kind: "page", object: null }),
);

const sourceOf = (state: ImageSourceState): ImageSource =>
  state.kind === "object" && state.object ? state.object : { kind: "page" };

export function setImageSource(scope: EditorScope, source: ImageSource) {
  const store = scope.get(SOURCE);
  store.set(
    source.kind === "object"
      ? { kind: "object", object: source }
      : { kind: "page", object: store.get().object },
  );
}

export function readImageSource(scope: EditorScope): ImageSource {
  return sourceOf(scope.get(SOURCE).get());
}

/** The chosen source and the object last chosen. */
export function useImageSourceState(): ImageSourceState {
  const store = useScoped(SOURCE);
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** The chosen source. */
export function useImageSource(): ImageSource {
  return sourceOf(useImageSourceState());
}

/** `item` as a source: its page and the region it covers; null when it is
 *  on no page. */
export async function objectSource(
  client: Pick<CanvasClient, "elementGeometry">,
  item: ElementId,
  name: string | null,
): Promise<ObjectSource | null> {
  const [g] = await client.elementGeometry([item]);
  if (!g?.pageId) return null;
  const region = regionAround(
    [
      {
        bounds: g.bounds as [number, number, number, number],
        itemTransform: g.itemTransform ?? null,
      },
    ],
    0,
  );
  return { kind: "object", item, name, pageId: String(g.pageId), region };
}

/** Pixels of `widthPt` × `heightPt` at `dpi`. */
export function pixelsAt(
  widthPt: number,
  heightPt: number,
  dpi: number,
): { widthPx: number; heightPx: number } {
  return {
    widthPx: Math.max(1, Math.round((widthPt * dpi) / 72)),
    heightPx: Math.max(1, Math.round((heightPt * dpi) / 72)),
  };
}

/** Draw `source` (a page by its id, or the object alone) as a PNG
 *  `widthPx` wide. */
export async function drawSource(
  client: Pick<CanvasClient, "requestSnapshot">,
  source: ImageSource,
  pageId: string,
  widthPx: number,
  dpi: number,
): Promise<Uint8Array> {
  const snap =
    source.kind === "page"
      ? await client.requestSnapshot(pageId, widthPx, dpi)
      : await client.requestSnapshot(source.pageId, widthPx, dpi, {
          only: [source.item],
          clip: source.region,
          background: "transparent",
        });
  return Uint8Array.from(snap.pngBytes);
}

/** A small picture of `source`, drawn again when the document changes:
 *  a data URL, null while it is drawn, or why it could not be. */
export function useSourcePreview(
  source: ImageSource,
  pageId: string | null,
): { url: string | null; error: string | null } {
  const client = useCanvasClient();
  const [read, setRead] = useState<{
    url: string | null;
    error: string | null;
  }>({ url: null, error: null });
  const key = JSON.stringify([source, pageId]);
  useEffect(() => {
    const [src, page] = JSON.parse(key) as [ImageSource, string | null];
    if (!page && src.kind === "page") return;
    let cancelled = false;
    const draw = () => {
      drawSource(client, src, page ?? "", 160, 72).then(
        (png) => {
          if (cancelled) return;
          let binary = "";
          for (const b of png) binary += String.fromCharCode(b);
          setRead({
            url: `data:image/png;base64,${btoa(binary)}`,
            error: null,
          });
        },
        (e: unknown) => {
          if (!cancelled)
            setRead({
              url: null,
              error: e instanceof Error ? e.message : String(e),
            });
        },
      );
    };
    draw();
    const off = onDocumentChange(client, draw);
    return () => {
      cancelled = true;
      off();
    };
  }, [client, key]);
  return read;
}

/** Write `source` (one object) as one file at `settings`: its own pixels at
 *  the resolution, named after the object (else `<base>-object`). */
export async function runObjectImage(
  client: Pick<CanvasClient, "requestSnapshot">,
  source: ObjectSource,
  settings: Pick<ImageSettings, "dpi" | "format" | "quality">,
  baseName: string | undefined,
  triggerDownload: (bytes: Uint8Array, filename: string) => void = (
    bytes,
    filename,
  ) =>
    downloadBytes(
      bytes,
      filename,
      filename.endsWith(".jpg") ? "image/jpeg" : "image/png",
    ),
): Promise<ImageExportResult> {
  const { widthPx } = pixelsAt(
    source.region.width,
    source.region.height,
    settings.dpi,
  );
  const png = await drawSource(
    client,
    source,
    source.pageId,
    widthPx,
    settings.dpi,
  );
  const encoded = await encodePageImage(png, settings.format, settings.quality);
  const isJpeg = settings.format === "jpeg" && encoded !== null;
  const base = (baseName || "document").replace(/\.idml$/i, "");
  triggerDownload(
    encoded ?? png,
    artboardFileName(
      source.name ?? `${base}-object`,
      isJpeg ? "jpg" : "png",
      new Set(),
    ),
  );
  return { files: 1 };
}
