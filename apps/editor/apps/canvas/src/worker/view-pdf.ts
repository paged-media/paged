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

// The worker's half of a PDF of a module's own pages (engine ADR 1586): it
// writes each page into the engine's file, and asks for the pictures and the
// stand-in faces a page lacks before it does.

import type {
  FromViewPdf,
  StartViewPdf,
  ToViewPdf,
  ViewPdf,
} from "@paged-media/client";

/** The engine's doors a PDF of a module's pages needs. */
export interface ViewPdfEngine {
  beginViewPdf?(title?: string): void;
  addViewPdfPage?(scene: Uint8Array, anyway: boolean): boolean;
  viewPdfPicturesWanted?(): string[];
  /** Family and style by turns. */
  viewPdfStandInsWanted?(): string[];
  setViewPdfPicture?(key: string, bytes: Uint8Array): boolean;
  forgetViewPdfPictures?(): void;
  finishViewPdf?(): object;
  cancelViewPdf?(): void;
}

export interface ViewPdfHost {
  /** The engine; null once it has stopped. */
  engine(): ViewPdfEngine | null;
  /** A call into the engine threw: the worker looks whether it trapped. */
  threw(err: unknown): void;
}

export interface ServedViewPdf {
  /** Another one takes the engine's place for it. */
  end(): void;
}

/** The most the files of its pictures take, in bytes. Beyond it all go, and
 *  the next page asks again for those it shows. */
const PICTURES = 256 * 1024 * 1024;

/** Serve one PDF until it is finished. */
export function serveViewPdf(
  start: StartViewPdf,
  host: ViewPdfHost,
): ServedViewPdf {
  const { port } = start;
  const say = (message: FromViewPdf, transfer: Transferable[] = []) =>
    port.postMessage(message, transfer);
  /** The page that waits for what it lacks. */
  let waiting: Uint8Array | null = null;
  /** What was asked for once: it is there, or cannot be had. */
  const asked = new Set<string>();
  let held = 0;
  let pages = 0;
  let over = false;

  const close = () => {
    over = true;
    port.onmessage = null;
    port.close();
  };
  const fail = (why: string) => {
    if (over) return;
    say({ kind: "failed", why });
    close();
  };
  /** Call the engine; what it throws is the end. */
  const into = (call: (engine: ViewPdfEngine) => void) => {
    const engine = host.engine();
    if (!engine?.beginViewPdf) return fail("the engine writes no such PDF");
    try {
      call(engine);
    } catch (err) {
      host.threw(err);
      fail(err instanceof Error ? err.message : String(err));
    }
  };

  const write = (engine: ViewPdfEngine, scene: Uint8Array) => {
    if (!engine.addViewPdfPage!(scene, false)) {
      const unasked = (key: string) => !asked.has(key) && !!asked.add(key);
      const pictures = (engine.viewPdfPicturesWanted?.() ?? []).filter((key) =>
        unasked(`p:${key}`),
      );
      const names = engine.viewPdfStandInsWanted?.() ?? [];
      const faces: { family: string; style: string }[] = [];
      for (let i = 0; i < names.length; i += 2) {
        const face = { family: names[i]!, style: names[i + 1]! };
        if (unasked(`f:${face.family}|${face.style}`)) faces.push(face);
      }
      if (pictures.length > 0 || faces.length > 0) {
        waiting = scene;
        say({ kind: "wants", pictures, faces });
        return;
      }
      engine.addViewPdfPage!(scene, true);
    }
    say({ kind: "added", pages: (pages += 1) });
  };

  port.onmessage = (event: MessageEvent<ToViewPdf>) => {
    const m = event.data;
    switch (m.kind) {
      case "page":
        into((engine) => {
          if (held > PICTURES) {
            engine.forgetViewPdfPictures?.();
            for (const key of asked)
              if (key.startsWith("p:")) asked.delete(key);
            held = 0;
          }
          write(engine, m.scene);
        });
        return;
      case "picture":
        if (m.bytes) {
          const { bytes } = m;
          into((engine) => {
            if (engine.setViewPdfPicture?.(m.key, bytes)) held += bytes.length;
          });
        }
        return;
      case "given": {
        const scene = waiting;
        waiting = null;
        if (scene) into((engine) => write(engine, scene));
        return;
      }
      case "finish":
        into((engine) => {
          const pdf = engine.finishViewPdf!() as ViewPdf;
          say({ kind: "done", pdf }, [pdf.bytes.buffer]);
          close();
        });
        return;
      case "cancel":
        into((engine) => engine.cancelViewPdf?.());
        close();
    }
  };
  into((engine) => engine.beginViewPdf!(start.title));
  return { end: () => fail("another PDF took its place") };
}
