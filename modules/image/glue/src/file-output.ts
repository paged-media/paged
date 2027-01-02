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

// What leaves the image editor as a file: the save-back, Export As, the PSD
// and TIFF exporters (image ADR 489). Every one of them describes the image
// as it is when it is asked for; bytes made earlier are handed out only
// while nothing they were made from has changed.

import type { BundleHost } from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import {
  EXPORT_FORMATS,
  exportSpec,
  isIdentity,
  type AdjustParams,
  type ExportNote,
  type ExportOptions,
  type ImageEngine,
  type PsdLayerInfo,
  type RasterFormat,
  type SaveBackFormat,
} from "./engine";
import type { Revisions } from "./revisions";
import type {
  ImageSession,
  ImageSessionState,
  SaveBackResult,
  SourceImage,
} from "./session";
import { wordsOf } from "./own-status";
import { S } from "./session-status";
import { PSD_MAX_SIDE } from "./source-format";

const PSD_TYPE = "image/vnd.adobe.photoshop";

/** The file the open image came from. */
export interface OpenedFile {
  /** The retained PSD parse, or null. */
  psd: number | null;
  format: SaveBackFormat | "psd" | null;
  bytes: Uint8Array | null;
  /** The layer stack was opened from the PSD's own layers, so the stack is
   *  their one owner; otherwise the retained records are edited. */
  psdInStack: boolean;
  /** The resolution the file declares. */
  ppi: number | null;
}

export interface FileOutputCtx {
  host: BundleHost;
  state: ImageSessionState;
  emit(): void;
  setStatus(s: string): void;
  engine(): ImageEngine | null;
  isOpen(src: SourceImage): boolean;
  file(): OpenedFile;
  revisions: Revisions;
  /** The panel's adjustments that are in no layer yet. */
  pending(): AdjustParams;
  /** Counts the selections made: an adjustment is masked by the live one. */
  selectionRevision(): number;
  profileBytes(): Uint8Array | null;
  /** The composite under way, if any. */
  folded(): Promise<unknown>;
  /** Save the open smart-object contents into their parents. */
  closeContents(): Promise<boolean>;
  /** Change the stack now, re-composite after; false when refused. */
  stackEdit(run: (engine: ImageEngine) => void, refused: string): boolean;
}

type Output = Pick<
  ImageSession,
  | "psdSetLayerOpacity"
  | "psdRenameLayer"
  | "psdRemoveLayer"
  | "psdExport"
  | "applyToFile"
  | "saveToFile"
  | "exportAs"
  | "psdExportBytes"
  | "flatPsdBytes"
  | "nameSource"
  | "layeredTiffExportBytes"
  | "rasterExportBytes"
>;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Strip the extension off a display name (a link URI or file name) so the
 *  save-back can stamp its own. */
const baseName = (name: string): string => {
  const leaf = name.split(/[\\/]/).pop() || "image";
  const dot = leaf.lastIndexOf(".");
  return dot > 0 ? leaf.slice(0, dot) : leaf;
};

const NOTE_TEXT: Record<ExportNote, (typeof S)[keyof typeof S]> = {
  "webp-lossless": S.exportNoteWebpLossless,
  "cmyk-profile": S.exportNoteCmykProfile,
  "cmyk-naive": S.exportNoteCmykNaive,
  widened: S.exportNoteWidened,
  narrowed: S.exportNoteNarrowed,
  "alpha-dropped": S.exportNoteAlphaDropped,
  "gray-untagged": S.exportNoteGrayUntagged,
  "gif-palette": S.exportNoteGifPalette,
  "jxl-lossless": S.exportNoteJxlLossless,
  "no-metadata": S.exportNoteNoMetadata,
};

const SAVE_BACK_NOTE: Record<SaveBackFormat, (typeof S)[keyof typeof S]> = {
  jpeg: S.jpegSaveBack,
  png: S.pngSaveBack,
  tiff: S.tiffSaveBack,
  webp: S.webpSaveBack,
};

export function createFileOutput(ctx: FileOutputCtx): {
  /** The session's own verbs. */
  verbs: Output;
  /** Re-read the PSD's layers into the state. */
  refreshPsdLayers(): void;
  /** Drop staged bytes that no longer describe the image. */
  dropStale(): void;
} {
  const { host, state, emit, setStatus } = ctx;

  const exportNoteText = (): string =>
    (ctx.engine()?.exportNotes() ?? []).map((n) => t(NOTE_TEXT[n])).join(" ");

  /** Encode the image with `options`, at the image's own depth: the
   *  adjusted one is made as an engine-held image first (ADR 492). */
  const encodeExport = async (
    src: SourceImage,
    options: ExportOptions,
  ): Promise<Uint8Array> => {
    const engine = ctx.engine();
    if (!engine) throw new Error("engine unavailable");
    const spec = exportSpec(options);
    const source = ctx.file().bytes ?? new Uint8Array(0);
    const profile = ctx.profileBytes() ?? new Uint8Array(0);
    const params = ctx.pending();
    if (isIdentity(params))
      return engine.exportImageHandle(src.handle, spec, source, profile);
    const { handle } = await engine.adjustHandle(src.handle, params);
    try {
      return engine.exportImageHandle(handle, spec, source, profile);
    } finally {
      engine.freeImage(handle);
    }
  };

  /** The save-back's options: the format at its default quality, the
   *  source's metadata kept, its RGB profile embedded, the image's
   *  resolution, and its depth where the format holds 16 bits. */
  const saveBackOptions = (format: RasterFormat): ExportOptions => ({
    format,
    quality: 90,
    ppi: state.ppi,
    keepMetadata: true,
    embedProfile: true,
    mode: "rgb",
    bits:
      (format === "png" || format === "tiff") && state.mode.bits > 8 ? 16 : 8,
    compression: "lzw",
    intent: "relativeColorimetric",
  });

  // ── staged bytes ──────────────────────────────────────────────────
  /** Everything the staged bytes were made from. */
  const contentKey = () =>
    JSON.stringify([
      state.source?.handle,
      ctx.revisions.document,
      ctx.selectionRevision(),
      ctx.pending(),
      state.ppi,
      state.exportProfile,
    ]);
  let stagedFor = "";
  const stage = (result: SaveBackResult, key = contentKey()) => {
    state.saveBack = result;
    stagedFor = key;
  };
  const dropStale = () => {
    if (state.saveBack && stagedFor !== contentKey()) state.saveBack = null;
  };

  // ── the PSD's layers ──────────────────────────────────────────────
  /** The rows the PSD section shows: the stack's own layers when it was
   *  opened from them, else the retained records. */
  const psdRows = (engine: ImageEngine, psd: number): PsdLayerInfo[] =>
    ctx.file().psdInStack
      ? state.layers.layers.map((l) => ({
          index: l.index,
          name: l.name,
          opacity: Math.round(l.opacity * 255),
          hidden: !l.visible,
          top: 0,
          left: 0,
          bottom: state.source?.height ?? 0,
          right: state.source?.width ?? 0,
        }))
      : engine.psdLayers(psd);

  const refreshPsdLayers = (): void => {
    const engine = ctx.engine();
    const { psd } = ctx.file();
    if (psd === null || !engine || !state.psd) return;
    try {
      state.psd = { ...state.psd, layers: psdRows(engine, psd) };
    } catch {
      // A failed refresh leaves the last-known list; edits still saved.
    }
  };

  /** One edit of a PSD layer, in the stack or in the retained record. */
  const editPsdLayer = (
    refused: (typeof S)[keyof typeof S],
    inStack: (engine: ImageEngine) => void,
    inRecord: (engine: ImageEngine, psd: number) => void,
  ): boolean => {
    const engine = ctx.engine();
    const { psd, psdInStack } = ctx.file();
    if (psd === null || !engine) return false;
    if (psdInStack) return ctx.stackEdit(inStack, refused);
    try {
      inRecord(engine, psd);
      refreshPsdLayers();
      emit();
      return true;
    } catch (err) {
      setStatus(t(refused, { error: errText(err) }));
      emit();
      return false;
    }
  };

  /** Write what lies beside the layers into `psd`. Unchanged values leave
   *  the file's bytes alone (the preservation rule). */
  const writeResources = (engine: ImageEngine, psd: number, isNew = false) => {
    engine.psdWriteGuides(psd);
    if (state.ppi !== null && (isNew || state.ppi !== ctx.file().ppi))
      engine.psdWritePpi(psd, state.ppi);
  };

  /** Write into a COPY of the retained PSD: the original stays what a
   *  later export starts from, whatever this one had to flatten. An image
   *  that came from no PSD is written into a new one (ADR 492). */
  const intoCopy = (
    engine: ImageEngine,
    psd: number | null,
    write: (copy: number) => string,
  ): { bytes: Uint8Array; shape: string } => {
    const copy =
      psd === null
        ? engine.psdNew(state.source?.width ?? 0, state.source?.height ?? 0)
        : engine.psdOpen(engine.psdSave(psd));
    try {
      const shape = write(copy);
      writeResources(engine, copy, psd === null);
      return { bytes: engine.psdSave(copy), shape };
    } finally {
      engine.psdClose(copy);
    }
  };

  /** A layered file's name: the PSD's own, or the image's with the
   *  extension its size calls for. */
  const psdName = (src: SourceImage): string =>
    state.psd?.name ??
    `${baseName(src.name)}${Math.max(src.width, src.height) > PSD_MAX_SIDE ? ".psb" : ".psd"}`;

  const out: Output = {
    psdSetLayerOpacity(index, opacity) {
      const value = Math.max(0, Math.min(255, Math.round(opacity)));
      return editPsdLayer(
        S.psdEditFailed,
        (e) => e.layerSetOpacity(index, value / 255),
        (e, psd) => e.psdSetLayerOpacity(psd, index, value),
      );
    },

    psdRenameLayer(index, name) {
      return editPsdLayer(
        S.psdRenameFailed,
        (e) => e.layerSetName(index, name),
        (e, psd) => e.psdSetLayerName(psd, index, name),
      );
    },

    psdRemoveLayer(index) {
      return editPsdLayer(
        S.psdRemoveFailed,
        (e) => e.layerRemove(index),
        (e, psd) => e.psdRemoveLayer(psd, index),
      );
    },

    psdExport() {
      const engine = ctx.engine();
      const { psd } = ctx.file();
      if (psd === null || !engine || !state.psd) return null;
      try {
        writeResources(engine, psd);
        return { bytes: engine.psdSave(psd), fileName: state.psd.name };
      } catch (err) {
        setStatus(t(S.psdSaveFailed, { error: errText(err) }));
        emit();
        return null;
      }
    },

    async applyToFile() {
      const src = state.source;
      const engine = ctx.engine();
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return null;
      }
      if (!state.gpu && !isIdentity(ctx.pending())) {
        setStatus(t(S.webgpuUnavailableTheAdjustedSaveBack));
        return null;
      }
      const { format, psd } = ctx.file();
      if (format === "psd" && psd === null) {
        // A PSD whose structural parse failed (the raster lane still
        // decoded it) — say so instead of silently writing a PNG.
        setStatus(t(S.psdSaveBackUnavailableTheStructural));
        return null;
      }
      state.busy = true;
      setStatus(t(S.compositingTheFullResolutionResult));
      try {
        await ctx.folded();
        // An edit made while this is written makes it stale.
        const key = contentKey();
        const stem = baseName(src.name);
        let result: SaveBackResult;
        if (format === "psd") {
          // The SAME chain the canvas preview runs, at full resolution
          // and through the same selection mask — the file gets exactly
          // what the user saw.
          const rgba = await engine.adjust(src.handle, ctx.pending());
          if (!ctx.isOpen(src)) return null;
          const { bytes, shape } = intoCopy(engine, psd!, (copy) =>
            engine.psdApplyAdjusted(copy, src.width, src.height, rgba),
          );
          result = {
            bytes,
            fileName: `${stem}.psd`,
            mimeType: PSD_TYPE,
            note: t(S.psdSaveBack, { shape }),
          };
        } else {
          const fmt: SaveBackFormat = format ?? "png";
          // The source's EXIF, XMP and IPTC ride along, the pixels are
          // tagged sRGB, the resolution is written (ADR 468).
          const bytes = await encodeExport(src, saveBackOptions(fmt));
          if (!ctx.isOpen(src)) return null;
          result = {
            bytes,
            fileName: `${stem}${EXPORT_FORMATS[fmt].extension}`,
            mimeType: EXPORT_FORMATS[fmt].mimeType,
            note: t(SAVE_BACK_NOTE[fmt]),
          };
        }
        stage(result, key);
        setStatus(
          t(S.saveBackReady, {
            note: result.note,
            file: result.fileName,
            bytes: result.bytes.length,
          }) +
            " " +
            (host.supports("shell.saveFile@1")
              ? t(S.saveFromPanel)
              : t(S.noPanelSave)),
        );
        return result;
      } catch (err) {
        setStatus(t(S.saveBackFailed, { error: errText(err) }));
        return null;
      } finally {
        state.busy = false;
        emit();
      }
    },

    async saveToFile() {
      if (!host.supports("shell.saveFile@1")) {
        // Probed, not assumed. Without this the door's `false` would be
        // indistinguishable from a user cancel.
        setStatus(t(S.thisEditorVersionCannotSaveFiles));
        return false;
      }
      await ctx.folded();
      dropStale();
      const staged = state.saveBack ?? (await out.applyToFile());
      if (!staged) return false;
      const accepted = await host.shell.saveFile({
        suggestedName: staged.fileName,
        bytes: staged.bytes,
        mimeType: staged.mimeType,
      });
      setStatus(
        t(accepted ? S.savedHandedOver : S.saveDeclined, {
          file: staged.fileName,
        }),
      );
      return accepted;
    },

    async exportAs(options) {
      const engine = ctx.engine();
      const src = state.source;
      if (!src || !engine) {
        setStatus(t(S.nothingIngestedIngestAPlacedImage));
        return null;
      }
      if (!state.gpu && !isIdentity(ctx.pending())) {
        setStatus(t(S.webgpuUnavailableTheAdjustedExportNeeds));
        return null;
      }
      state.busy = true;
      emit();
      try {
        const fmt = EXPORT_FORMATS[options.format];
        const result: SaveBackResult = {
          bytes: await encodeExport(src, options),
          fileName: `${baseName(src.name)}${fmt.extension}`,
          mimeType: fmt.mimeType,
          note: exportNoteText(),
        };
        const size = { file: result.fileName, bytes: result.bytes.length };
        if (host.supports("shell.saveFile@1")) {
          const accepted = await host.shell.saveFile({
            suggestedName: result.fileName,
            bytes: result.bytes,
            mimeType: result.mimeType,
          });
          if (!ctx.isOpen(src)) return result;
          setStatus(
            `${t(accepted ? S.exported : S.saveDeclined, size)} ${result.note}`.trim(),
          );
        } else {
          stage(result);
          setStatus(`${t(S.exportStaged, size)} ${result.note}`.trim());
        }
        state.dialog = null;
        return result;
      } catch (err) {
        setStatus(t(S.exportFailed, { error: errText(err) }));
        return null;
      } finally {
        state.busy = false;
        emit();
      }
    },

    async psdExportBytes() {
      const engine = ctx.engine();
      const src = state.source;
      const { format, psd, psdInStack } = ctx.file();
      if (!engine || !src) return null;
      if (format === "psd" && psd === null) {
        setStatus(t(S.psdSaveBackUnavailableTheStructural));
        emit();
        return null;
      }
      // The retained PSD is the parent's: open contents close first.
      if (state.smartNested !== null && !(await ctx.closeContents()))
        return null;
      await ctx.folded();
      const refuse = (reason: (typeof S)[keyof typeof S], error?: string) => {
        setStatus(t(reason, error === undefined ? {} : { reason: error }));
        emit();
        return null;
      };
      // PRESERVATION FIRST: an unedited export stays byte-identical. Any
      // edit of the stack — a stroke, a crop, and just as well a name or
      // a lock — is missing from the retained parse, so re-emitting it is
      // only right while there is none.
      const { pixels, structure } = ctx.revisions;
      const identity = isIdentity(ctx.pending());
      const edited = pixels !== 0 || structure !== 0;
      if (psd !== null && state.psd && identity && !edited)
        return out.psdExport();
      // The panel's adjustments are in no layer: writing them needs the
      // flattened image, which one layer is anyway and several are not.
      const single = state.layers.layers.length <= 1 && !psdInStack;
      if (!identity) {
        if (!single || psd === null) return refuse(S.psdExportPending);
      } else if (psd === null || !single || structure !== 0) {
        if (!ctx.isOpen(src)) return null;
        try {
          // The stack on this image; one with no layers yet is one layer.
          engine.layersOpen(src.handle);
          const { bytes, shape } = intoCopy(engine, psd, (copy) =>
            engine.psdSaveLayers(copy),
          );
          setStatus(t(wordsOf(host).psdExport, { note: shape }));
          emit();
          return { bytes, fileName: psdName(src) };
        } catch (err) {
          return refuse(S.psdExportRefused, errText(err));
        }
      }
      const back = await out.applyToFile();
      // The save-back lane may decline (unsupported mode or size; its
      // reason is already the status). Exporting the original instead
      // would look like success and drop the edits, so export nothing.
      return back?.mimeType === PSD_TYPE
        ? { bytes: back.bytes, fileName: back.fileName }
        : null;
    },

    nameSource(name) {
      const { source, status } = state;
      if (!source) return;
      state.source = { ...source, name };
      // What was said when it was taken in names it too.
      state.status = status.replaceAll(source.name, name);
      emit();
    },

    async flatPsdBytes() {
      const engine = ctx.engine();
      const src = state.source;
      if (!engine || !src) return null;
      await ctx.folded();
      try {
        const { width, height } = src;
        const pending = ctx.pending();
        const rgba = isIdentity(pending)
          ? engine.tile(src.handle, 0, 0, width, height)
          : await engine.adjust(src.handle, pending);
        const { bytes } = intoCopy(engine, null, (copy) =>
          engine.psdApplyAdjusted(copy, width, height, rgba),
        );
        return { bytes, fileName: psdName(src) };
      } catch (err) {
        setStatus(t(S.psdSaveFailed, { error: errText(err) }));
        emit();
        return null;
      }
    },

    async layeredTiffExportBytes() {
      const psd = await out.psdExportBytes();
      const engine = ctx.engine();
      if (!psd || !engine) return null;
      try {
        const bytes = engine.psdToLayeredTiff(psd.bytes, "lzw");
        const fileName = `${baseName(psd.fileName)}.tif`;
        setStatus(t(S.layeredTiffExported, { file: fileName }));
        emit();
        return { bytes, fileName };
      } catch (err) {
        setStatus(t(S.exportFailed, { error: errText(err) }));
        emit();
        return null;
      }
    },

    async rasterExportBytes(format) {
      const engine = ctx.engine();
      const src = state.source;
      if (!src || !engine) return null;
      if (!state.gpu && !isIdentity(ctx.pending())) {
        setStatus(t(S.webgpuUnavailableTheAdjustedExportNeeds));
        return null;
      }
      try {
        const bytes = await encodeExport(src, saveBackOptions(format));
        return {
          bytes,
          fileName: `${baseName(src.name)}${EXPORT_FORMATS[format].extension}`,
        };
      } catch (err) {
        setStatus(t(S.exportFailed, { error: errText(err) }));
        emit();
        return null;
      }
    },
  };
  return { verbs: out, refreshPsdLayers, dropStale };
}
