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

// The document of an application whose files are web pages: one HTML source
// that runs through all of them. What is typed goes into the document as it
// is typed, so the pages show it, Save writes it and Undo takes it back; the
// steps of one burst of typing are one. The pages follow in the same step
// (page-fit.ts). Whoever else writes the source (a script, an undo) is heard.

import type {
  BundleHost,
  Disposable,
  DocumentChangeEvent,
  ElementId,
} from "@paged-media/plugin-api";
import { defineMessages, t } from "@paged-media/strings";

import type { WebFrameSource } from "../../../web-model/src";
import type { WebEngine } from "../engine-loader";
import { hostHere } from "../open-document";
import { describeRefusal, loadWebSource, readWebLabel } from "../source-part";
import { fitPages, labelWrite } from "./page-fit";

const M = defineMessages("web.document", {
  editHtml: "Edit HTML",
  editCss: "Edit CSS",
  notStored: "The source could not be put into the document: {reason}",
});

/** The two texts a source is written in. */
export type SourcePart = "html" | "css";

export interface WebDocumentState {
  /** The frame that holds the source; null while none is open. */
  readonly frame: ElementId | null;
  readonly html: string;
  readonly css: string;
  readonly pages: number;
  /** Why the document does not have what was typed. */
  readonly problem: string | null;
  /** Counts the documents begun: a new one takes the caret. */
  readonly begun: number;
}

export interface WebDocument {
  get(): WebDocumentState;
  subscribe(listener: () => void): () => void;
  /** Take the source on `frame` of the document on screen. */
  begin(frame: ElementId): Promise<void>;
  /** `work` puts another document in this one's place: what was typed is
   *  put in before, and nothing is until it is done. */
  replaced<T>(work: () => Promise<T>): Promise<T>;
  write(part: SourcePart, text: string): void;
  /** Resolves once what was typed is in the document with its pages;
   *  rejects when the document refused it. */
  flush(): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  dispose(): void;
}

export interface WebDocumentOptions {
  engine: () => Promise<WebEngine | null>;
  /** Between two writes of one burst, ms. */
  pauseMs?: number;
  /** A pause that ends a burst, and its undo step, ms. */
  burstMs?: number;
  now?: () => number;
}

const NONE: WebDocumentState = {
  frame: null,
  html: "",
  css: "",
  pages: 0,
  problem: null,
  begun: 0,
};

const pagesOf = (source: WebFrameSource) =>
  1 + (source.flow?.recipients.length ?? 0);

export function createWebDocument(
  host: BundleHost,
  { engine, pauseMs = 250, burstMs = 1000, now = Date.now }: WebDocumentOptions,
): WebDocument & Disposable {
  let state = NONE;
  const listeners = new Set<() => void>();
  const set = (next: Partial<WebDocumentState>) => {
    state = { ...state, ...next };
    for (const listener of [...listeners]) listener();
  };

  /** The document the source is in, what it holds, and its label's text. */
  let here = host;
  let held: WebFrameSource | null = null;
  let label: string | null = null;
  /** What was typed in and is not in the document: each a step of its own. */
  const typed = new Set<SourcePart>();
  /** The step of the burst that is being typed. */
  let burst: { part: SourcePart; seq: number; at: number } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let wroteAt = -Infinity;
  let tookMs = 0;
  let replacing = false;
  // One write, one look and one fit at a time.
  let work: Promise<void> = Promise.resolve();
  const then = (job: () => Promise<void>): Promise<void> => {
    const done = work.then(job);
    work = done.catch((err: unknown) => host.log.warn("web document", err));
    return done;
  };

  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const schedule = () => {
    if (timer || !typed.size || replacing) return;
    // A long source is laid out for longer than a short pause.
    const pause = Math.max(pauseMs, 2 * tookMs);
    const wait = Math.max(0, wroteAt + pause - now());
    timer = setTimeout(() => {
      timer = null;
      then(put).catch(() => {});
    }, wait);
  };

  /** Let the pages take `source`, which the step `seq` wrote. */
  async function fit(source: WebFrameSource, seq: number | undefined) {
    const frame = state.frame!;
    const laidOut = seq === undefined ? null : await engine();
    const fitted =
      laidOut && (await fitPages(here, laidOut, frame, source, seq!));
    held = fitted?.source ?? source;
    label = await readWebLabel(here, frame);
    set({ pages: pagesOf(held) });
    return fitted?.seq ?? seq;
  }

  /** Put what was typed into the document. Whatever goes wrong, it is still
   *  to be put in afterwards: the next save tries again. */
  async function put(): Promise<void> {
    const [part] = typed;
    if (!part || !state.frame || !held) return;
    typed.delete(part);
    try {
      await putIn(part, state.frame, held);
    } catch (err) {
      typed.add(part);
      const reason = err instanceof Error ? err.message : String(err);
      const problem = t(M.notStored, { reason });
      set({ problem });
      throw new Error(problem, { cause: err });
    }
  }

  async function putIn(
    part: SourcePart,
    frame: ElementId,
    { layout: _, ...was }: WebFrameSource,
  ): Promise<void> {
    const began = now();
    const source = { ...was, [part]: state[part] };
    if (source[part] === was[part]) {
      set({ problem: null });
      return;
    }
    const write = await labelWrite(here, frame, source);
    if ("refused" in write) throw new Error(write.refused);
    const joins =
      burst && burst.part === part && began - burst.at < burstMs
        ? burst.seq
        : undefined;
    const named = { label: t(part === "html" ? M.editHtml : M.editCss) };
    let made =
      joins === undefined
        ? await here.document.mutate(write.op, named)
        : await here.document.mutate(write.op, { amend: joins });
    // Another step was made since: this is one of its own.
    if (!made.applied && joins !== undefined)
      made = await here.document.mutate(write.op, named);
    if (!made.applied) throw new Error(describeRefusal(made.error));
    if (state.problem) set({ problem: null });
    const seq = await fit(source, made.appliedSeq);
    wroteAt = now();
    tookMs = wroteAt - began;
    burst = seq === undefined ? null : { part, seq, at: wroteAt };
    schedule();
  }

  /** Something changed the document: read the source again if it is another. */
  async function look(e: DocumentChangeEvent): Promise<void> {
    const frame = state.frame;
    if (!frame) return;
    const now = await readWebLabel(here, frame);
    if (now === null || now === label) return;
    const source = await loadWebSource(here, frame);
    if (!source) return;
    const moved = e.kind === "undoApplied" || e.kind === "redoApplied";
    held = source;
    label = now;
    set({
      ...(typed.size ? {} : { html: source.html, css: source.css }),
      pages: pagesOf(source),
    });
    if (!moved) await fit(source, e.appliedSeq);
  }

  const changes = host.document.onDidChange((e) => {
    if (!state.frame || replacing) return;
    if (e.kind === "undoApplied" || e.kind === "redoApplied") {
      // The step that is taken back takes what was typed after it along.
      stop();
      typed.clear();
      burst = null;
    }
    then(() => look(e)).catch(() => {});
  });

  const flush = async (): Promise<void> => {
    stop();
    // What is typed while this writes is put in too.
    while (typed.size) await then(put);
    await work;
  };
  const step = async (way: "undo" | "redo") => {
    await flush();
    await here.document[way]();
    await work;
  };

  return {
    get: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async begin(frame) {
      stop();
      const from = hostHere(host);
      const source = await loadWebSource(from, frame);
      if (!source) throw new Error(`no source on ${JSON.stringify(frame)}`);
      here = from;
      held = source;
      label = await readWebLabel(from, frame);
      typed.clear();
      burst = null;
      tookMs = 0;
      set({
        frame,
        html: source.html,
        css: source.css,
        pages: pagesOf(source),
        problem: null,
        begun: state.begun + 1,
      });
    },
    async replaced(make) {
      // Whether to keep what was typed was asked: a refusal stops nothing.
      await flush().catch(() => {});
      replacing = true;
      try {
        return await make();
      } finally {
        replacing = false;
      }
    },
    write(part, text) {
      if (!state.frame || replacing || state[part] === text) return;
      typed.add(part);
      set({ [part]: text });
      schedule();
    },
    flush,
    undo: () => step("undo"),
    redo: () => step("redo"),
    dispose() {
      stop();
      changes.dispose();
      listeners.clear();
    },
  };
}
