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

// File ▸ Import artwork ▸ PDF or AI as vectors… (WP4.12, publish ADR 658; it
// was File ▸ Import ▸ PDF or AI as Vectors…, editor ADR 1248): pick a
// PDF or an Illustrator file, choose its page and which of its boxes, and
// place that page into the open document as native page items in one undo
// step, with a report of what could not be carried exactly. Before anything
// is placed the panel says what the page converts to and what it cannot
// carry (Direct Layout 13.10: a dry run of the mapper, `previewVectors`). The panel is this bundle's: it calls the
// reading and the lowering (`inspectPdf`, `placeVectors`) directly, with no
// typed-command hop through the host (the host dialog this replaces was a
// client of those two commands, which stay for scripts and the CLI).

import { useEffect, useState } from "react";
import type { CSSProperties, ReactElement } from "react";

import type { BundleHost, PanelProps } from "@paged-media/plugin-api";
import { dataUrl } from "@paged-media/helpers";
import { Disclosure, StatusLine, color } from "@paged-media/panel-kit";
import { defineMessages, t, useStrings } from "@paged-media/strings";

import { rasterizePdfPage } from "../pdfium";
import type { PdfInfo } from "./ir";
import {
  fitScale,
  placedSize,
  scaleProblem,
  SCALE_MAX,
  SCALE_MIN,
  splitReport,
} from "./import-plan";
import {
  PAGE_BOXES,
  inspectPdf,
  placeVectors,
  previewVectors,
  type PageBox,
  type PlaceVectorsResult,
  type PreviewVectorsResult,
} from "./place";

const M = defineMessages("publish.pdfVectors", {
  command: "PDF or AI as Vectors…",
  title: "Import PDF or AI as vectors",
  intro:
    "The page lands on the chosen page as editable paths, groups, gradients, images and text, in one undo step.",
  choose: "Choose a file…",
  reading: "Reading {name}…",
  sourcePage: "Source page",
  page: "Page",
  pageOf: "{page} of {count}",
  sourceSize: "Size",
  width: "Width",
  height: "Height",
  placement: "Placement",
  destination: "Destination page",
  destinationOption: "Page {name}",
  scale: "Scale",
  finalSize: "Final size",
  textHandling: "Text handling",
  textFrames: "Editable text frames",
  textOutlines: "Outlines",
  outlineNote:
    "Outlining turns letters into paths. You lose text editing and search.",
  ai: "Illustrator file: only its embedded PDF is read; Illustrator's own data is not.",
  scaleBlank: "Enter a scale to place the page.",
  scaleOutOfRange: "The scale is 1–10000 %.",
  noTarget: "This document has no page to place onto.",
  preview: "Preview",
  previewAlt: "Source page {page} at {scale} % on page {target}",
  previewFailed: "No preview of this page: {why}",
  previewNone: "No preview of this page.",
  previewReading: "Drawing the preview…",
  cancel: "Cancel",
  place: "Place vectors",
  placing: "Placing…",
  placed:
    "{count, plural, one {Placed: # thing could not be carried exactly} other {Placed: # things could not be carried exactly}}",
  placedClean: "Placed.",
  losses: "Conversion losses · {count}",
  notes:
    "{count, plural, one {Format notes · # note} other {Format notes · # notes}}",
  noPicker: "This host has no file picker.",
  pageBox: "Page box",
  box_crop: "Crop",
  box_trim: "Trim",
  box_bleed: "Bleed",
  box_art: "Art",
  box_media: "Media",
  checking: "Checking the page…",
  converted: "Converted paths",
  exceptions:
    "{count, plural, one {# thing cannot be carried exactly} other {# things cannot be carried exactly}}",
  exact: "Everything on the page converts as it is.",
  details: "Conversion details · {count}",
});

const BOX_LABEL: Record<PageBox, string> = {
  crop: M.box_crop,
  trim: M.box_trim,
  bleed: M.box_bleed,
  art: M.box_art,
  media: M.box_media,
};

// The menu's segments stay English (they are identities); the shell shows
// them through these messages. The former segments stay: search reads the
// row's old path through them.
defineMessages("menu", {
  Import: "Import",
  "PDF or AI as Vectors…": "PDF or AI as Vectors…",
  "Import artwork": "Import artwork",
  "PDF or AI as vectors…": "PDF or AI as vectors…",
});
defineMessages("commandCategory", { File: "File" });

export const IMPORT_VECTORS_COMMAND = "media.paged.pdf.command.importVectors";
export const IMPORT_VECTORS_PANEL = "media.paged.pdf.panel.importVectors";
export const IMPORT_VECTORS_MENU_PATH =
  "File/Import artwork/PDF or AI as vectors…";

const ACCEPT = [".pdf", ".ai", "application/pdf", "application/illustrator"];

/** The preview's width in pixels (it is shown smaller; a little extra keeps
 *  it sharp on a dense display). */
const PREVIEW_PX = 360;

/** A page of the open document, as the destination list shows it. */
interface DocPage {
  id: string;
  /** Its folio (the page's name), else its 1-based position. */
  name: string;
  size: [number, number];
}

interface PagesRow {
  selfId?: string;
  index?: number;
  name?: string;
  sizePt?: [number, number];
}

/** The open document's pages and the page in view. */
async function readDocPages(
  host: BundleHost,
): Promise<{ pages: DocPage[]; active: string | null }> {
  const meta = await host.document.meta().catch(() => null);
  const rows = await host.document
    .collection<PagesRow>("pages")
    .catch(() => [] as readonly PagesRow[]);
  const pages: DocPage[] = [];
  rows.forEach((r, i) => {
    if (!r.selfId) return;
    pages.push({
      id: r.selfId,
      name: r.name || String(r.index ?? i + 1),
      size: r.sizePt ?? [612, 792],
    });
  });
  return { pages, active: meta?.activePage ?? null };
}

export function makeImportVectorsPanel(host: BundleHost) {
  function ImportVectorsPanel(_props: PanelProps): ReactElement {
    const strings = useStrings();
    const NumericField = host.widgets.NumericField;
    const [file, setFile] = useState<{
      name: string;
      bytes: Uint8Array;
    } | null>(null);
    const [info, setInfo] = useState<PdfInfo | null>(null);
    const [page, setPage] = useState(1);
    // The destination page; null: the page in view.
    const [target, setTarget] = useState<string | null>(null);
    // The scale typed; undefined until one is: the scale that fits the
    // source page on the destination shows (100 % when it fits).
    const [typedScale, setTypedScale] = useState<number | null | undefined>(
      undefined,
    );
    const [text, setText] = useState<"frames" | "outlines">("frames");
    const [box, setBox] = useState<PageBox>("crop");
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<string | null>(null);
    const [answer, setAnswer] = useState<PlaceVectorsResult | null>(null);
    const [doc, setDoc] = useState<{
      pages: DocPage[];
      active: string | null;
    }>({ pages: [], active: null });
    // The source page drawn by PDFium, for the file and page it shows.
    const [preview, setPreview] = useState<{
      bytes: Uint8Array;
      page: number;
      url: string | null;
      /** Why there is no picture: the page is missing (an empty string), or
       *  PDFium's error. */
      why: string | null;
    } | null>(null);

    // The document's pages: read now and after every change (a page added
    // or removed, another page in view).
    useEffect(() => {
      let stale = false;
      const read = () =>
        void readDocPages(host).then((d) => {
          if (!stale) setDoc(d);
        });
      read();
      const sub = host.document.onDidChange(read);
      return () => {
        stale = true;
        sub.dispose();
      };
    }, []);

    // The chosen source page, drawn once per file and page.
    useEffect(() => {
      if (!file || !info) return;
      let stale = false;
      void rasterizePdfPage(file.bytes, page - 1, PREVIEW_PX).then(
        (r) => {
          if (stale) return;
          setPreview({
            bytes: file.bytes,
            page,
            url: r ? dataUrl("image/png", r.pngBytes) : null,
            why: r ? null : "",
          });
        },
        (err: unknown) => {
          if (stale) return;
          setPreview({
            bytes: file.bytes,
            page,
            url: null,
            why: err instanceof Error ? err.message : String(err),
          });
        },
      );
      return () => {
        stale = true;
      };
    }, [file, info, page]);

    const reset = () => {
      setFile(null);
      setInfo(null);
      setAnswer(null);
      setMessage(null);
      setPreview(null);
      setTypedScale(undefined);
    };

    const choose = async () => {
      if (!host.supports("shell.pickFile@1")) {
        setMessage(strings.t(M.noPicker));
        return;
      }
      const [picked] = await host.shell.pickFile({
        accept: ACCEPT,
        multiple: false,
      });
      if (!picked) return;
      setFile({ name: picked.name, bytes: picked.bytes });
      setInfo(null);
      setAnswer(null);
      setPreview(null);
      setMessage(strings.t(M.reading, { name: picked.name }));
      // No `try`: the React Compiler does not lower a conditional inside one.
      const read = await inspectPdf(host, picked.bytes).then(
        (r) => ({ ok: true as const, r }),
        (err: unknown) => ({
          ok: false as const,
          why: err instanceof Error ? err.message : String(err),
        }),
      );
      if (!read.ok) return setMessage(read.why);
      setInfo(read.r);
      setPage(1);
      setMessage(null);
    };

    const destination =
      doc.pages.find((p) => p.id === (target ?? doc.active)) ??
      doc.pages[0] ??
      null;
    const source = info?.pages[page - 1] ?? null;
    const scale =
      typedScale !== undefined
        ? typedScale
        : source && destination
          ? fitScale(source, destination.size)
          : 100;
    const problem = scaleProblem(scale);
    const size =
      source && problem === null && scale !== null
        ? placedSize(source, scale)
        : null;
    const blocked =
      problem === "blank"
        ? strings.t(M.scaleBlank)
        : problem === "range"
          ? strings.t(M.scaleOutOfRange)
          : !destination
            ? strings.t(M.noTarget)
            : null;

    const place = async () => {
      if (!file || !info || !destination || scale === null || problem) return;
      setBusy(true);
      setMessage(null);
      const outcome = await placeVectors(host, {
        bytes: file.bytes,
        name: file.name,
        page,
        pageId: destination.id,
        pageBox: box,
        scale,
        text,
      }).then(
        (r) => ({ ok: true as const, r }),
        (err: unknown) => ({
          ok: false as const,
          why: err instanceof Error ? err.message : String(err),
        }),
      );
      setBusy(false);
      if (!outcome.ok) return setMessage(outcome.why);
      setAnswer(outcome.r);
    };

    const report = answer ? splitReport(answer.losses) : null;

    // The dry run: what the chosen page and box convert to on the chosen
    // page, before anything is placed.
    const destId = destination?.id ?? null;
    const dryOn = info !== null && scale !== null && !problem && !answer;
    const dryKey =
      file && dryOn && destId
        ? [page, destId, box, scale, text].join("\u0000")
        : null;
    const [dry, setDry] = useState<{
      bytes: Uint8Array;
      key: string;
      result: PreviewVectorsResult | null;
    } | null>(null);
    useEffect(() => {
      if (!file || !dryKey || !destId || scale === null) return;
      let stale = false;
      const settle = (result: PreviewVectorsResult | null) => {
        if (!stale) setDry({ bytes: file.bytes, key: dryKey, result });
      };
      void previewVectors(host, {
        bytes: file.bytes,
        name: file.name,
        page,
        pageId: destId,
        pageBox: box,
        scale,
        text,
      }).then(settle, () => settle(null));
      return () => {
        stale = true;
      };
    }, [file, dryKey, destId, page, box, scale, text]);
    const dryRun =
      dry && file && dry.bytes === file.bytes && dry.key === dryKey
        ? dry
        : null;
    const exceptions = dryRun?.result
      ? splitReport(dryRun.result.losses).losses
      : [];
    const shown =
      preview && file && preview.bytes === file.bytes && preview.page === page
        ? preview
        : null;

    return (
      <div data-pdf-vectors-panel="" style={{ padding: 12, fontSize: 11.5 }}>
        <p style={{ margin: "0 0 10px" }}>{strings.t(M.intro)}</p>
        <div style={rowStyle}>
          <button
            type="button"
            data-pdf-vectors-choose=""
            onClick={() => void choose()}
          >
            {strings.t(M.choose)}
          </button>
          <span data-pdf-vectors-file="">{file?.name ?? ""}</span>
        </div>
        {info && source ? (
          <>
            <section data-pdf-vectors-group="source" style={groupStyle}>
              <h3 style={headStyle}>{strings.t(M.sourcePage)}</h3>
              <label style={rowStyle}>
                <span style={labelStyle}>{strings.t(M.page)}</span>
                <select
                  data-pdf-vectors-page=""
                  aria-label={strings.t(M.sourcePage)}
                  value={page}
                  onChange={(e) => setPage(Number(e.currentTarget.value))}
                >
                  {info.pages.map((_, i) => (
                    <option key={i} value={i + 1}>
                      {strings.t(M.pageOf, {
                        page: i + 1,
                        count: info.pages.length,
                      })}
                    </option>
                  ))}
                </select>
              </label>
              <div style={rowStyle} data-pdf-vectors-source-size="">
                <span style={labelStyle}>{strings.t(M.sourceSize)}</span>
                <NumericField
                  value={source.width_pt}
                  length
                  precision={1}
                  disabled
                  ariaLabel={strings.t(M.width)}
                />
                <span aria-hidden="true">×</span>
                <NumericField
                  value={source.height_pt}
                  length
                  precision={1}
                  disabled
                  ariaLabel={strings.t(M.height)}
                />
              </div>
              <label style={rowStyle}>
                <span style={labelStyle}>{strings.t(M.pageBox)}</span>
                <select
                  data-pdf-vectors-box=""
                  aria-label={strings.t(M.pageBox)}
                  value={box}
                  onChange={(e) =>
                    setBox(
                      PAGE_BOXES.find((b) => b === e.currentTarget.value) ??
                        "crop",
                    )
                  }
                >
                  {PAGE_BOXES.map((b) => (
                    <option key={b} value={b}>
                      {strings.t(BOX_LABEL[b])}
                    </option>
                  ))}
                </select>
              </label>
              {info.format === "ai" ? (
                <p
                  data-pdf-vectors-ai=""
                  style={{ margin: "6px 0 0", color: color.mutedFg }}
                >
                  {strings.t(M.ai)}
                </p>
              ) : null}
            </section>
            <section data-pdf-vectors-group="placement" style={groupStyle}>
              <h3 style={headStyle}>{strings.t(M.placement)}</h3>
              <label style={rowStyle}>
                <span style={labelStyle}>{strings.t(M.page)}</span>
                <select
                  data-pdf-vectors-target=""
                  aria-label={strings.t(M.destination)}
                  value={destination?.id ?? ""}
                  disabled={doc.pages.length === 0}
                  onChange={(e) => setTarget(e.currentTarget.value)}
                >
                  {doc.pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {strings.t(M.destinationOption, { name: p.name })}
                    </option>
                  ))}
                </select>
              </label>
              <div style={rowStyle} data-pdf-vectors-scale="">
                <span style={labelStyle}>{strings.t(M.scale)}</span>
                <NumericField
                  value={scale}
                  suffix="%"
                  min={SCALE_MIN}
                  max={SCALE_MAX}
                  precision={1}
                  ariaLabel={strings.t(M.scale)}
                  onCommit={(v) => setTypedScale(v)}
                  // A blank scale stays blank, and Place waits for one.
                  onClear={() => setTypedScale(null)}
                />
              </div>
              <div style={rowStyle} data-pdf-vectors-final-size="">
                <span style={labelStyle}>{strings.t(M.finalSize)}</span>
                <NumericField
                  value={size?.widthPt ?? null}
                  length
                  precision={1}
                  disabled
                  ariaLabel={strings.t(M.width)}
                />
                <span aria-hidden="true">×</span>
                <NumericField
                  value={size?.heightPt ?? null}
                  length
                  precision={1}
                  disabled
                  ariaLabel={strings.t(M.height)}
                />
              </div>
            </section>
            <section data-pdf-vectors-group="text" style={groupStyle}>
              <h3 style={headStyle}>{strings.t(M.textHandling)}</h3>
              <select
                data-pdf-vectors-text=""
                aria-label={strings.t(M.textHandling)}
                value={text}
                onChange={(e) =>
                  setText(
                    e.currentTarget.value === "outlines"
                      ? "outlines"
                      : "frames",
                  )
                }
              >
                <option value="frames">{strings.t(M.textFrames)}</option>
                <option value="outlines">{strings.t(M.textOutlines)}</option>
              </select>
              <p
                data-pdf-vectors-outline-note=""
                style={{ margin: "6px 0 0", color: color.mutedFg }}
              >
                {strings.t(M.outlineNote)}
              </p>
            </section>
            <figure data-pdf-vectors-preview="" style={figureStyle}>
              <figcaption style={headStyle}>{strings.t(M.preview)}</figcaption>
              {destination && size ? (
                <div
                  data-pdf-vectors-preview-page=""
                  style={{
                    ...pageBox,
                    aspectRatio: `${destination.size[0]} / ${destination.size[1]}`,
                  }}
                >
                  {shown?.url ? (
                    <img
                      src={shown.url}
                      alt={strings.t(M.previewAlt, {
                        page,
                        scale: scale ?? "",
                        target: destination.name,
                      })}
                      style={{
                        position: "absolute",
                        width: `${(size.widthPt / destination.size[0]) * 100}%`,
                        height: `${(size.heightPt / destination.size[1]) * 100}%`,
                        left: `${(1 - size.widthPt / destination.size[0]) * 50}%`,
                        top: `${(1 - size.heightPt / destination.size[1]) * 50}%`,
                        objectFit: "fill",
                        boxShadow: "0 0 0 1px var(--pg-border)",
                      }}
                    />
                  ) : null}
                </div>
              ) : null}
              <span
                data-pdf-vectors-preview-state=""
                role="status"
                style={{ color: color.mutedFg }}
              >
                {!shown
                  ? strings.t(M.previewReading)
                  : shown.why === null
                    ? ""
                    : shown.why === ""
                      ? strings.t(M.previewNone)
                      : strings.t(M.previewFailed, { why: shown.why })}
              </span>
            </figure>
            {dryKey ? (
              <section
                data-pdf-vectors-dry-run={
                  dryRun ? (dryRun.result ? "ready" : "failed") : "checking"
                }
                style={groupStyle}
              >
                {!dryRun ? (
                  <p style={{ margin: 0, color: color.mutedFg }}>
                    {strings.t(M.checking)}
                  </p>
                ) : dryRun.result ? (
                  <>
                    <div style={rowStyle}>
                      <span style={labelStyle}>{strings.t(M.converted)}</span>
                      <span
                        data-pdf-vectors-paths={dryRun.result.counts.paths}
                        style={{ fontVariantNumeric: "tabular-nums" }}
                      >
                        {dryRun.result.counts.paths}
                      </span>
                    </div>
                    <p
                      data-pdf-vectors-exceptions={exceptions.length}
                      style={{ margin: "4px 0" }}
                    >
                      {exceptions.length
                        ? strings.t(M.exceptions, { count: exceptions.length })
                        : strings.t(M.exact)}
                    </p>
                    {exceptions.length > 0 ? (
                      <Disclosure
                        summary={strings.t(M.details, {
                          count: exceptions.length,
                        })}
                        data-pdf-vectors-details=""
                      >
                        <ul style={listStyle}>
                          {exceptions.map((l) => (
                            <li
                              key={l.code}
                              data-pdf-vectors-exception={l.code}
                            >
                              {l.message}
                            </li>
                          ))}
                        </ul>
                      </Disclosure>
                    ) : null}
                  </>
                ) : null}
              </section>
            ) : null}
          </>
        ) : null}
        {answer && report ? (
          <div data-pdf-vectors-report="">
            <p style={{ margin: "8px 0 4px" }}>
              {report.losses.length
                ? strings.t(M.placed, { count: report.losses.length })
                : strings.t(M.placedClean)}
            </p>
            {report.losses.length ? (
              <>
                <h3 style={headStyle} data-pdf-vectors-losses-count="">
                  {strings.t(M.losses, { count: report.losses.length })}
                </h3>
                <ul data-pdf-vectors-losses="" style={listStyle}>
                  {report.losses.map((l) => (
                    <li key={l.code} data-pdf-vectors-loss={l.code}>
                      {l.message}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            {report.notes.length ? (
              <Disclosure
                summary={strings.t(M.notes, { count: report.notes.length })}
                data-pdf-vectors-notes=""
              >
                <ul style={listStyle}>
                  {report.notes.map((l) => (
                    <li key={l.code} data-pdf-vectors-note={l.code}>
                      {l.message}
                    </li>
                  ))}
                </ul>
              </Disclosure>
            ) : null}
          </div>
        ) : null}
        <StatusLine tone="error" attr="data-pdf-vectors-problem">
          {message ?? (info && !answer ? blocked : null)}
        </StatusLine>
        <div style={{ ...rowStyle, justifyContent: "flex-end", marginTop: 12 }}>
          <button type="button" data-pdf-vectors-reset="" onClick={reset}>
            {strings.t(M.cancel)}
          </button>
          {answer ? null : (
            <button
              type="button"
              data-pdf-vectors-place=""
              disabled={!info || busy || blocked !== null}
              onClick={() => void place()}
            >
              {strings.t(busy ? M.placing : M.place)}
            </button>
          )}
        </div>
      </div>
    );
  }
  return ImportVectorsPanel;
}

const rowStyle = {
  display: "flex",
  alignItems: "center",
  gap: 8,
  margin: "6px 0",
} as const;

const labelStyle = { minWidth: 80, color: color.mutedFg } as const;

const groupStyle: CSSProperties = { margin: "0 0 10px" };

const headStyle: CSSProperties = {
  margin: "0 0 4px",
  fontSize: 11,
  fontWeight: 600,
};

const listStyle: CSSProperties = { margin: 0, paddingLeft: 16 };

const figureStyle: CSSProperties = {
  margin: "0 0 10px",
  display: "flex",
  flexDirection: "column",
  gap: 4,
};

/** The destination page, drawn to scale; the source sits on it as placed. */
const pageBox: CSSProperties = {
  position: "relative",
  width: "100%",
  maxWidth: 240,
  background: "#ffffff",
  border: "1px solid var(--pg-border)",
  overflow: "hidden",
};

/** The command, its File ▸ Import row and the panel it opens. */
export function contributeImportVectors(host: BundleHost) {
  const subs = [
    host.contribute.panel({
      id: IMPORT_VECTORS_PANEL,
      title: t(M.title),
      component: makeImportVectorsPanel(host),
      defaultDock: "right",
    }),
    host.contribute.command({
      id: IMPORT_VECTORS_COMMAND,
      title: t(M.command),
      category: "File",
      handler: () => {
        if (host.supports("shell.openPanel@1"))
          host.shell.openPanel(IMPORT_VECTORS_PANEL);
      },
    }),
    host.contribute.menu({
      path: IMPORT_VECTORS_MENU_PATH,
      command: IMPORT_VECTORS_COMMAND,
      // The host's place section, after File ▸ Import artwork ▸ SVG….
      group: "place",
      order: 41.5,
      formerPaths: ["File/Import/PDF or AI as Vectors…"],
    }),
  ];
  return {
    dispose() {
      for (const s of subs) s.dispose();
    },
  };
}
