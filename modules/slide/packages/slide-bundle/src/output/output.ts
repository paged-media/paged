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

// The deck's outputs as one service (slide ADR 720): PDF, outline,
// template and video, with the progress of the job that runs, so the
// Export view, the palette and the typed commands share one runner and one
// cancel. What a file holds and is called is the deck's model's (slide ADR
// 729); here it is drawn and written.

import { hostHere } from "@paged-media/helpers";
import type { BundleHost } from "@paged-media/plugin-api";

import type { ImportReport, SlideEngine } from "../engine.js";
import type { DeckModel } from "../model.js";
import { createFrameSource } from "../show/frames.js";
import {
  attachAnimations,
  attachMedia,
  showSlides,
} from "../show/contribute.js";
import { drawScene } from "../show/scene-source.js";
import { readSlides, type Slide } from "../slides-model.js";
import {
  chosenSlides,
  containerNow,
  exportOutlineFile,
  exportPdf,
  paperFor,
  type Exported,
  type FilePlan,
  type PdfPlan,
  type PdfRequest,
  type WrittenPdfExport,
} from "./documents.js";
import { renderVideo, type Video, type VideoOptions } from "./video/runner.js";

export interface OutputDeps {
  engine(): Promise<SlideEngine>;
  model: DeckModel;
  /** The deck written as a template (`.potx`), or null when it was not
   *  opened from a deck. */
  exportTemplate(): Promise<{
    bytes: Uint8Array;
    fileName: string;
    diagnostics: string[];
  } | null>;
  readReport(host: BundleHost): Promise<ImportReport | null>;
  /** The document's own name, or "". */
  documentName(host: BundleHost): Promise<string>;
  playCustomShow?(): ((name: string) => Promise<boolean>) | null;
}

/** The job that runs, as the Export view shows it. */
export interface Job {
  kind: "pdf" | "video" | "outline" | "template";
  done: number;
  total: number;
  /** Set when it ended. */
  result?: { fileName: string; bytes: number; note?: string };
  error?: string;
}

export interface VideoRequest {
  height?: number;
  fps?: number;
  secondsPerSlide?: number;
  useTimings?: boolean;
  codec?: "auto" | "avc" | "vp9";
  slides?: readonly number[];
}

export class Output {
  private job: Job | null = null;
  private abort: AbortController | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly host: BundleHost,
    private readonly deps: OutputDeps,
  ) {
    // How an export ended is said in the document it was made of.
    host.document.onDidOpen(() => {
      if (this.job?.result || this.job?.error) this.set(null);
    });
  }

  current(): Job | null {
    return this.job;
  }
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private set(job: Job | null) {
    this.job = job ? { ...job } : null;
    for (const l of [...this.listeners]) l();
  }
  /** Stop the job that runs, between two frames or slides. */
  cancel(): void {
    this.abort?.abort();
  }

  /** The deck's slides, read from the document now (so a script's
   *  write is seen by its next command). */
  async slides(here = this.host): Promise<readonly Slide[]> {
    let slides: Slide[] | null = null;
    try {
      slides = await readSlides(here);
    } catch {
      slides = null;
    }
    if (!slides || slides.length === 0)
      throw new Error("failed: the open document is not a slide deck");
    return slides;
  }

  /** What the export dialog starts with. A command that names no paper
   *  gets Letter wherever it runs (slide ADR 729). */
  defaultPaper(): "letter" | "a4" {
    const lang = (globalThis as { navigator?: { language?: string } }).navigator
      ?.language;
    return paperFor(lang);
  }

  private async run<T extends { fileName: string; bytes: Uint8Array }>(
    kind: Job["kind"],
    work: (
      progress: (done: number, total: number) => void,
      signal: AbortSignal,
    ) => Promise<T>,
    note?: (r: T) => string | undefined,
  ): Promise<T> {
    if (this.job && !this.job.result && !this.job.error)
      throw new Error("busy: another export is running");
    const ctl = new AbortController();
    this.abort = ctl;
    this.set({ kind, done: 0, total: 0 });
    try {
      const out = await work(
        (done, total) => this.set({ kind, done, total }),
        ctl.signal,
      );
      this.set({
        kind,
        done: this.job?.total ?? 0,
        total: this.job?.total ?? 0,
        result: {
          fileName: out.fileName,
          bytes: out.bytes.length,
          note: note?.(out),
        },
      });
      return out;
    } catch (e) {
      this.set({
        kind,
        done: 0,
        total: 0,
        error: e instanceof Error ? e.message : String(e),
      });
      throw e;
    } finally {
      this.abort = null;
    }
  }

  // An export reads the deck it was asked for to its end, whichever document
  // is on screen meanwhile.

  async pdf(req: PdfRequest): Promise<WrittenPdfExport> {
    const here = hostHere(this.host);
    const engine = await this.deps.engine();
    const plan = await this.plan<PdfPlan>("pdfPlan", here, req);
    return this.run(
      "pdf",
      (onProgress, signal) =>
        exportPdf(here, engine, plan, { onProgress, signal }),
      (r) => (r.replaced > 0 ? `${r.replaced}` : undefined),
    );
  }

  async outline(format: "rtf" | "txt"): Promise<Exported> {
    const here = hostHere(this.host);
    const container = containerNow(this.host);
    const engine = await this.deps.engine();
    const plan = await this.plan<FilePlan>("filePlan", here, { format });
    return this.run("outline", () =>
      exportOutlineFile(container, engine, plan, format),
    );
  }

  /** What a file of the deck of `here` holds and is called. */
  private async plan<T>(command: string, here: BundleHost, args: object) {
    const title = await this.deps.documentName(here);
    return this.deps.model.run<T>(command, { ...args, title }, here);
  }

  async template(): Promise<{
    bytes: Uint8Array;
    fileName: string;
    diagnostics: string[];
  }> {
    return this.run("template", async () => {
      const out = await this.deps.exportTemplate();
      if (!out)
        throw new Error(
          "failed: this document was not opened from a PowerPoint deck, so it cannot be saved as a template",
        );
      return out;
    });
  }

  async video(req: VideoRequest = {}): Promise<Video & { fileName: string }> {
    const here = hostHere(this.host);
    const slides = await this.slides(here);
    const height = req.height ?? 1080;
    const fps = req.fps ?? 30;
    if (![720, 1080, 2160].includes(height))
      throw new Error(
        `invalid: a video is 720, 1080 or 2160 pixels high, not ${height}`,
      );
    if (![24, 30, 60].includes(fps))
      throw new Error(
        `invalid: a video runs at 24, 30 or 60 frames a second, not ${fps}`,
      );
    const seconds = req.secondsPerSlide ?? 5;
    if (!(seconds > 0 && seconds <= 3600))
      throw new Error(
        "invalid: the seconds per slide must be above 0 and at most 3600",
      );
    const chosen = chosenSlides(slides, {
      includeHidden: true,
      slides: req.slides,
    });
    const show = showSlides(chosen, await this.deps.readReport(here));
    // Their animations play in the video (slide ADR 714).
    const engine = await this.deps.engine();
    try {
      await attachAnimations(
        here,
        engine,
        show,
        new Map(chosen.map((s) => [s.pageId, s.state.timing])),
      );
    } catch {
      // Without them the slides are drawn whole.
    }
    // Their video and audio play in it (slide ADR 718).
    try {
      await attachMedia(here, show);
    } catch {
      // Without them the posters show and the video is silent.
    }
    const { fileName } = await this.plan<FilePlan>("filePlan", here, {
      format: "mp4",
    });
    const opts: VideoOptions = {
      height: height as VideoOptions["height"],
      fps: fps as VideoOptions["fps"],
      defaultSeconds: seconds,
      useTimings: req.useTimings ?? true,
      codec: req.codec ?? "auto",
    };
    return this.run("video", async (progress, signal) => {
      const frames = createFrameSource(here);
      try {
        const v = await renderVideo(show, frames, opts, {
          signal,
          onProgress: (p) => progress(p.done, p.total),
          media: (id) => here.media.read(id),
          animation: async (slide, scale) => {
            if (!slide.anim) return null;
            const scene = await drawScene(
              here,
              slide.anim.plan,
              scale,
              slide.sizePt,
            );
            if (!scene) return null;
            const player = engine.animPlayer({
              timing: slide.anim.timing,
              slide: { w: slide.sizePt[0], h: slide.sizePt[1] },
              boxes: scene.boxes,
            });
            return { scene, player };
          },
        });
        return { ...v, fileName };
      } finally {
        frames.dispose();
      }
    });
  }

  /** Hand a written file to the host's saver. */
  async save(file: {
    bytes: Uint8Array;
    fileName: string;
    mimeType?: string;
  }): Promise<boolean> {
    if (!this.host.supports("shell.saveFile@1")) return false;
    return this.host.shell.saveFile({
      suggestedName: file.fileName,
      bytes: file.bytes,
      ...(file.mimeType ? { mimeType: file.mimeType } : {}),
    });
  }

  async playCustomShow(name: string): Promise<boolean> {
    const play = this.deps.playCustomShow?.();
    if (!play) throw new Error("unavailable: this host cannot present");
    return play(name);
  }
}
