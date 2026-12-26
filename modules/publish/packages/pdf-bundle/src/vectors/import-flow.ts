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

// One vector placement in progress (File ▸ Import artwork ▸ PDF or AI as
// vectors): the file read, the source page and box, the destination page,
// the scale, the text handling, the dry run of the mapper for those, and
// the answer once placed. The import panel and the control bar (Direct
// Layout 09.70) both show and edit this one flow, so the panel's fields and
// the bar's are the same values. A plain subscribe/snapshot store; `open()`
// follows the document's pages while a surface shows the flow.

import { hostHere } from "@paged-media/helpers";
import type { BundleHost } from "@paged-media/plugin-api";

import type { PdfInfo, PageInfo } from "./ir";
import {
  fitScale,
  placedSize,
  rasterProblem,
  scaleProblem,
  type RasterProblem,
  type ScaleProblem,
} from "./import-plan";
import type { LossLine } from "./losses";
import { placePage } from "./place-page";
import {
  inspectPdf,
  placeVectors,
  previewVectors,
  type PageBox,
  type PreviewVectorsResult,
} from "./place";

/** A page of the open document, as the destination list shows it. */
export interface DocPage {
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
export async function readDocPages(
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

/** What the flow says beside its fields: reading a file, no picker on this
 *  host, or why reading or placing failed. */
export type FlowNotice =
  | { kind: "reading"; name: string }
  | { kind: "noPicker" }
  | { kind: "failed"; why: string };

export type TextHandling = "frames" | "outlines";

/** How the page arrives: as editable artwork, as the file itself in a
 *  frame, or as pixels. */
export type ArriveAs = "artwork" | "file" | "pixels";
export const ARRIVE_AS: readonly ArriveAs[] = ["artwork", "file", "pixels"];

export interface FlowState {
  file: { name: string; bytes: Uint8Array } | null;
  info: PdfInfo | null;
  as: ArriveAs;
  /** The resolution of pixels; null when it was cleared. */
  ppi: number | null;
  /** The source page, 1-based. */
  page: number;
  /** The destination page; null: the page in view. */
  target: string | null;
  /** The scale typed; undefined until one is (the scale that fits shows),
   *  null when it was cleared (Place waits for one). */
  typedScale: number | null | undefined;
  text: TextHandling;
  box: PageBox;
  busy: boolean;
  notice: FlowNotice | null;
  answer: { losses: LossLine[] } | null;
  doc: { pages: DocPage[]; active: string | null };
  /** The dry run for `key` (null result: it failed). */
  dry: { key: string; result: PreviewVectorsResult | null } | null;
}

/** What the fields show, derived from the state. */
export interface FlowView {
  destination: DocPage | null;
  source: PageInfo | null;
  scale: number | null;
  problem: ScaleProblem | null;
  size: { widthPt: number; heightPt: number } | null;
  /** Why Place waits: no scale, a scale out of range, no page to place on,
   *  or a resolution that makes no picture. */
  blocked: ScaleProblem | RasterProblem | "noTarget" | null;
  /** The dry run's key for the current choices; null when none is due. */
  dryKey: string | null;
  /** The dry run of the current choices, once it answered. */
  dryRun: { key: string; result: PreviewVectorsResult | null } | null;
}

export function flowView(s: FlowState): FlowView {
  const destination =
    s.doc.pages.find((p) => p.id === (s.target ?? s.doc.active)) ??
    s.doc.pages[0] ??
    null;
  const source = s.info?.pages[s.page - 1] ?? null;
  const scale =
    s.typedScale !== undefined
      ? s.typedScale
      : source && destination
        ? fitScale(source, destination.size)
        : 100;
  const problem = scaleProblem(scale);
  const size =
    source && problem === null && scale !== null
      ? placedSize(source, scale)
      : null;
  const blocked =
    problem ??
    (destination ? null : "noTarget") ??
    (s.as === "pixels" && source && scale !== null
      ? rasterProblem(source, scale, s.ppi)
      : null);
  const dryOn =
    s.as === "artwork" &&
    s.info !== null &&
    scale !== null &&
    !problem &&
    !s.answer;
  const dryKey =
    s.file && dryOn && destination
      ? [s.page, destination.id, s.box, scale, s.text].join("\u0000")
      : null;
  const dryRun = s.dry && s.dry.key === dryKey ? s.dry : null;
  return {
    destination,
    source,
    scale,
    problem,
    size,
    blocked,
    dryKey,
    dryRun,
  };
}

const ACCEPT = [".pdf", ".ai", "application/pdf", "application/illustrator"];

const INITIAL: FlowState = {
  file: null,
  info: null,
  as: "artwork",
  ppi: 300,
  page: 1,
  target: null,
  typedScale: undefined,
  text: "frames",
  box: "crop",
  busy: false,
  notice: null,
  answer: null,
  doc: { pages: [], active: null },
  dry: null,
};

export interface ImportFlow {
  get(): FlowState;
  subscribe(listener: () => void): () => void;
  /** Follow the document's pages; the returned function stops. */
  open(): () => void;
  /** Pick a file and read it. */
  choose(): Promise<void>;
  /** Take a file that was already picked, read; the choices start over. */
  offer(file: { name: string; bytes: Uint8Array }, info: PdfInfo): void;
  setAs(as: ArriveAs): void;
  /** A resolution typed, or null: cleared. */
  setPpi(ppi: number | null): void;
  setPage(page: number): void;
  setTarget(pageId: string): void;
  /** A scale typed, or null: cleared. */
  setScale(scale: number | null): void;
  setText(text: TextHandling): void;
  setBox(box: PageBox): void;
  /** Place the chosen page; resolves whether it was placed. */
  place(): Promise<boolean>;
  /** Cancel: the file and its choices go. */
  reset(): void;
}

export function importFlow(host: BundleHost): ImportFlow {
  let state = INITIAL;
  const listeners = new Set<() => void>();
  // The choices the last dry run was for, and the reads of the document's
  // pages so far: an answer for other choices, or from before, is stale.
  let dryFor: string | null = null;
  let reads = 0;
  let documents = 0;

  const set = (patch: Partial<FlowState>) => {
    state = { ...state, ...patch };
    dryRunIfDue();
    for (const l of [...listeners]) l();
  };

  // The dry run: what the chosen page and box convert to on the chosen page,
  // before anything is placed; once per set of choices.
  function dryRunIfDue() {
    const view = flowView(state);
    const key = view.dryKey;
    if (!key || key === dryFor || !state.file || !view.destination) return;
    if (view.scale === null) return;
    dryFor = key;
    const file = state.file;
    const at = documents;
    const settle = (result: PreviewVectorsResult | null) => {
      if (documents !== at || state.file !== file) return;
      if (flowView(state).dryKey !== key) return;
      set({ dry: { key, result } });
    };
    void previewVectors(host, {
      bytes: file.bytes,
      name: file.name,
      page: state.page,
      pageId: view.destination.id,
      pageBox: state.box,
      scale: view.scale,
      text: state.text,
    }).then(settle, () => settle(null));
  }

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open() {
      let stale = false;
      const read = () => {
        const mine = ++reads;
        void readDocPages(hostHere(host)).then((doc) => {
          if (stale || mine !== reads) return;
          // A page chosen in a document that is gone is no choice here.
          const kept = doc.pages.some((p) => p.id === state.target);
          set(kept ? { doc } : { doc, target: null });
        });
      };
      read();
      const subs = [
        host.document.onDidChange(read),
        // Another document: its own pages, and nothing to place on until
        // they are read.
        host.document.onDidOpen(() => {
          documents += 1;
          dryFor = null;
          set({ doc: INITIAL.doc, target: null, dry: null });
          read();
        }),
      ];
      return () => {
        stale = true;
        for (const s of subs) s.dispose();
      };
    },
    async choose() {
      if (!host.supports("shell.pickFile@1")) {
        set({ notice: { kind: "noPicker" } });
        return;
      }
      const [picked] = await host.shell.pickFile({
        accept: ACCEPT,
        multiple: false,
      });
      if (!picked) return;
      const file = { name: picked.name, bytes: picked.bytes };
      dryFor = null;
      set({
        file,
        info: null,
        answer: null,
        dry: null,
        notice: { kind: "reading", name: picked.name },
      });
      const read = await inspectPdf(host, picked.bytes).then(
        (r) => ({ ok: true as const, r }),
        (err: unknown) => ({
          ok: false as const,
          why: err instanceof Error ? err.message : String(err),
        }),
      );
      if (state.file !== file) return;
      if (!read.ok) return set({ notice: { kind: "failed", why: read.why } });
      set({ info: read.r, page: 1, notice: null });
    },
    offer(file, info) {
      dryFor = null;
      set({
        file,
        info,
        page: 1,
        typedScale: undefined,
        busy: false,
        answer: null,
        dry: null,
        notice: null,
      });
    },
    setAs: (as) => set({ as }),
    setPpi: (ppi) => set({ ppi }),
    setPage: (page) => set({ page }),
    setTarget: (target) => set({ target }),
    setScale: (typedScale) => set({ typedScale }),
    setText: (text) => set({ text }),
    setBox: (box) => set({ box }),
    async place() {
      const view = flowView(state);
      const { file, info } = state;
      if (!file || !info || !view.destination || view.scale === null)
        return false;
      if (view.blocked || state.busy || !view.source) return false;
      const { as, ppi } = state;
      set({ busy: true, notice: null });
      const placing: Promise<{ losses: LossLine[] }> =
        as === "artwork"
          ? placeVectors(host, {
              bytes: file.bytes,
              name: file.name,
              page: state.page,
              pageId: view.destination.id,
              pageBox: state.box,
              scale: view.scale,
              text: state.text,
            })
          : placePage(host, {
              bytes: file.bytes,
              name: file.name,
              page: state.page,
              source: view.source,
              target: view.destination,
              scale: view.scale,
              ...(as === "pixels" && ppi !== null ? { ppi } : {}),
            }).then(() => ({ losses: [] }));
      const outcome = await placing.then(
        (r) => ({ ok: true as const, r }),
        (err: unknown) => ({
          ok: false as const,
          why: err instanceof Error ? err.message : String(err),
        }),
      );
      if (!outcome.ok) {
        set({ busy: false, notice: { kind: "failed", why: outcome.why } });
        return false;
      }
      set({ busy: false, answer: outcome.r });
      return true;
    },
    reset() {
      dryFor = null;
      set({
        file: null,
        info: null,
        answer: null,
        notice: null,
        dry: null,
        typedScale: undefined,
      });
    },
  };
}
