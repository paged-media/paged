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

// Pixels and files out of the document: snapshots, IDML, SVG, `.paged`, the
// PDF session's steps, and the worker's side-channel reads.
// The bodies of the `CanvasClient` methods of that group; the class holds
// their signatures and documentation and calls these.
// Internal to `@paged-media/client`: not exported from the package index.

import type {
  CheckJob,
  ExportPdfWireOptions,
  PackagePlanQuery,
  ElementId,
  PageId,
  PreflightFinding,
  SnapshotPng,
  SvgExportOptions,
  SvgImportOptions,
  SvgImportPlan,
  SvgReport,
} from "../protocol";
import type { CanvasClient } from "../client";
import type {
  SnapshotBackendInfo,
  SnapshotOptions,
  JournalDrain,
  IdmlExport,
  PackageContents,
  PackageReport,
  PdfExportResult,
} from "./api";
import type { ClientCore } from "./core";
import { replyBytes } from "./support";

/** `CanvasClient.requestSnapshot`. */
export async function requestSnapshot(
  client: CanvasClient,
  pageId: PageId,
  targetWidthPx: number,
  dpi?: number,
  options?: SnapshotOptions,
): Promise<SnapshotPng> {
  const reply = await client.send({
    kind: "requestSnapshot",
    payload: {
      pageId,
      targetWidthPx,
      dpi: dpi ?? null,
      ...(options?.markers ? { markers: true } : {}),
      ...(options?.only?.length ? { only: [...options.only] } : {}),
      ...(options?.clip ? { clip: { ...options.clip } } : {}),
      ...(options?.format && options.format !== "png"
        ? { format: options.format }
        : {}),
      ...(options?.background === "transparent"
        ? { background: "transparent" as const }
        : {}),
      ...(options?.trim ? { trim: true } : {}),
      ...(options?.quality !== undefined
        ? { quality: Math.round(Math.min(Math.max(options.quality, 1), 100)) }
        : {}),
    },
  });
  if (reply.kind === "snapshotReady") {
    return reply.payload;
  }
  if (reply.kind === "snapshotFailed") {
    const e = reply.payload.error;
    throw new Error(`snapshot failed (${e.kind})`);
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.exportSwatchLibrary`. */
export async function exportSwatchLibrary(
  client: CanvasClient,
  groupId?: string | null,
): Promise<Uint8Array> {
  const reply = await client.send({
    kind: "exportSwatchLibrary",
    payload: { groupId: groupId ?? null },
  });
  if (reply.kind === "swatchLibraryExported") {
    return replyBytes(reply.payload.aseBytes);
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.exportIdml`. */
export async function exportIdml(
  client: CanvasClient,
  options: { linkBase?: string | null } = {},
): Promise<IdmlExport> {
  const reply = await client.send({
    kind: "exportIdml",
    payload: options.linkBase ? { linkBase: options.linkBase } : {},
  });
  if (reply.kind === "idmlExported") {
    return {
      bytes: replyBytes(reply.payload.idmlBytes),
      lost: reply.payload.lost ?? [],
      links: reply.payload.links ?? [],
    };
  }
  if (reply.kind === "exportIdmlFailed") {
    throw new Error(reply.payload.error);
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.packagePlan`. The files' bytes arrive as one buffer (the
 *  detached door); each file is its slice of it. */
export async function packagePlan(
  client: CanvasClient,
  query: PackagePlanQuery,
): Promise<PackageContents> {
  const reply = await client.send({
    kind: "requestPackagePlan",
    payload: query,
  });
  if (reply.kind === "packagePlan") {
    const plan = reply.payload;
    const bytes = replyBytes(plan.bytes);
    return {
      name: plan.name,
      files: plan.files.map((f) => ({
        path: f.path,
        bytes: bytes.subarray(f.offset, f.offset + f.size),
        copyFrom: f.copyFrom ?? null,
      })),
      report: plan.report as PackageReport,
      reportText: plan.reportText,
    };
  }
  if (reply.kind === "exportIdmlFailed") throw new Error(reply.payload.error);
  if (reply.kind === "mutationFailed")
    throw new Error(JSON.stringify(reply.payload.error));
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.svgImportPlan`. */
export async function svgImportPlan(
  client: CanvasClient,
  pageId: PageId,
  bytes: Uint8Array,
  options: SvgImportOptions = {},
): Promise<SvgImportPlan> {
  const reply = await client.send({
    kind: "requestSvgImport",
    payload: { pageId, bytes: Array.from(bytes), options },
  });
  if (reply.kind === "svgImportPlanned") return reply.payload;
  if (reply.kind === "mutationFailed") {
    throw new Error(`svg import refused (${reply.payload.error.kind})`);
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.exportSvg`. */
export async function exportSvg(
  client: CanvasClient,
  pageId: PageId,
  elementIds: readonly ElementId[] = [],
  options: SvgExportOptions = {},
): Promise<{ svg: string; report: SvgReport }> {
  const reply = await client.send({
    kind: "exportSvg",
    payload: { pageId, elementIds: [...elementIds], options },
  });
  if (reply.kind === "svgExported") return reply.payload;
  if (reply.kind === "exportSvgFailed") throw new Error(reply.payload.error);
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.exportPaged`. */
export async function exportPaged(client: CanvasClient): Promise<Uint8Array> {
  const reply = await client.send({ kind: "exportPaged", payload: {} });
  if (reply.kind === "pagedExported") {
    return replyBytes(reply.payload.bytes);
  }
  if (reply.kind === "pagedPartFailed") {
    throw new Error(reply.payload.error);
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.beginPdfExport`. */
export async function beginPdfExport(
  client: CanvasClient,
  options: ExportPdfWireOptions,
  job?: CheckJob,
): Promise<{
  session: number;
  pageCount: number;
  revision: { docId: string; revision: number } | null;
}> {
  const reply = await client.send({
    kind: "exportPdfBegin",
    payload: job ? { options, job } : { options },
  });
  if (reply.kind === "exportPdfBegun") {
    return {
      session: reply.payload.session,
      pageCount: reply.payload.pageCount,
      revision: stamp(reply.payload.docId, reply.payload.revision),
    };
  }
  if (reply.kind === "exportPdfFailed") {
    throw new Error(reply.payload.error);
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.finishPdfExport`. */
export async function finishPdfExport(
  client: CanvasClient,
  session: number,
): Promise<PdfExportResult> {
  const reply = await client.send({
    kind: "exportPdfFinish",
    payload: { session },
  });
  if (reply.kind === "pdfExported") {
    const findings: PreflightFinding[] = reply.payload.findings ?? [];
    return {
      bytes: replyBytes(reply.payload.pdfBytes),
      diagnostics: reply.payload.diagnostics,
      findings,
      revision: stamp(reply.payload.docId, reply.payload.revision),
      job: reply.payload.job ?? null,
    };
  }
  if (reply.kind === "exportPdfFailed") {
    throw new Error(reply.payload.error);
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** A reply's `{docId, revision}` (v91, engine ADR 1389), or null from an
 *  engine that does not say. */
function stamp(
  docId: string | undefined,
  revision: number | undefined,
): { docId: string; revision: number } | null {
  return docId ? { docId, revision: revision ?? 0 } : null;
}

/** `CanvasClient.cancelPdfExport`. */
export async function cancelPdfExport(
  client: CanvasClient,
  session: number,
): Promise<void> {
  const reply = await client.send({
    kind: "exportPdfCancel",
    payload: { session },
  });
  if (reply.kind === "exportPdfCancelled") return;
  if (reply.kind === "exportPdfFailed") {
    throw new Error(reply.payload.error);
  }
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.requestVelloPng`. */
export async function requestVelloPng(
  core: ClientCore,
  pageId: PageId,
  dpi: number,
): Promise<Uint8Array | null> {
  const seq = core.nextVelloSeq++;
  const promise = new Promise<Uint8Array | null>((resolve) => {
    core.velloPending.set(seq, resolve);
  });
  core.worker.postMessage({ kind: "renderPageVelloPng", seq, pageId, dpi });
  return promise;
}

/** `CanvasClient.drainJournal`. */
export async function drainJournal(
  core: ClientCore,
  timeoutMs = 2000,
): Promise<JournalDrain | null> {
  const seq = core.nextJournalSeq++;
  return new Promise<JournalDrain | null>((resolve) => {
    const timer = setTimeout(() => {
      core.journalPending.delete(seq);
      resolve(null);
    }, timeoutMs);
    core.journalPending.set(seq, (drain) => {
      clearTimeout(timer);
      resolve(drain);
    });
    core.worker.postMessage({ kind: "journalDrain", seq });
  });
}

/** `CanvasClient.snapshotBackendInfo`. */
export async function snapshotBackendInfo(
  core: ClientCore,
  timeoutMs = 2000,
): Promise<SnapshotBackendInfo | null> {
  const seq = core.nextBackendInfoSeq++;
  return new Promise<SnapshotBackendInfo | null>((resolve) => {
    const timer = setTimeout(() => {
      core.backendInfoPending.delete(seq);
      resolve(null);
    }, timeoutMs);
    core.backendInfoPending.set(seq, (info) => {
      clearTimeout(timer);
      resolve(info);
    });
    core.worker.postMessage({ kind: "snapshotBackendInfo", seq });
  });
}

/** The full export loop of {@link CanvasClient.exportPdf}. The worker
 *  prepares an export in one piece; an abort meanwhile answers at once, and
 *  the session is dropped when it opens. */
export async function exportPdf(
  c: CanvasClient,
  options: ExportPdfWireOptions,
  hooks?: {
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
    job?: CheckJob;
  },
): Promise<PdfExportResult> {
  const signal = hooks?.signal;
  const cancelled = () => new DOMException("export cancelled", "AbortError");
  if (signal?.aborted) throw cancelled();
  // Best-effort worker-side cleanup; the original error wins.
  const drop = (session: number) =>
    c.cancelPdfExport(session).catch(() => undefined);
  const begun = c.beginPdfExport(options, hooks?.job);
  const { session, pageCount } = await new Promise<Awaited<typeof begun>>(
    (resolve, reject) => {
      const stop = () => {
        reject(cancelled());
        void begun.then(
          (late) => drop(late.session),
          () => undefined,
        );
      };
      signal?.addEventListener("abort", stop, { once: true });
      begun
        .then(resolve, reject)
        .finally(() => signal?.removeEventListener("abort", stop));
    },
  );
  try {
    hooks?.onProgress?.(0, pageCount);
    for (let i = 0; i < pageCount; i++) {
      if (signal?.aborted) throw cancelled();
      const { done, total } = await c.exportPdfPage(session);
      hooks?.onProgress?.(done, total);
    }
    if (signal?.aborted) throw cancelled();
    return await c.finishPdfExport(session);
  } catch (err) {
    await drop(session);
    throw err;
  }
}
