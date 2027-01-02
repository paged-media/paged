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

// The main thread's half of a PDF of a module's own pages (engine ADR 1586):
// one page is under way at a time, so a caller that waits for each holds one.

import type {
  FromViewPdf,
  StartViewPdf,
  ToViewPdf,
  ViewPdf,
} from "../view-messages";
import type { ClientCore } from "./core";
import { registerStandIns } from "./fonts";

export interface ViewPdfOptions {
  /** What a reader shows for the file. */
  title?: string;
  /** The file's bytes of the picture a page names `key`, which are handed
   *  over; null without one. */
  picture?(key: string): Uint8Array | null;
}

export interface ClientViewPdf {
  /** Write a page, a view scene as large as the paper, whose bytes are handed
   *  over. Settles with the number of pages once it is in the file, so a
   *  caller makes the next one then. */
  add(scene: Uint8Array): Promise<number>;
  /** The file. Nothing can be added any more. */
  finish(): Promise<ViewPdf>;
  /** Without an end, unless it has one. What is under way is refused. */
  dispose(): void;
}

export function openViewPdf(
  core: ClientCore,
  options: ViewPdfOptions,
): ClientViewPdf {
  const { shared } = core;
  const { port1: port, port2 } = new MessageChannel();
  const say = (message: ToViewPdf, transfer: Transferable[] = []) =>
    port.postMessage(message, transfer);
  let over: Error | null = null;
  let answer: {
    take(m: FromViewPdf): void;
    refuse(why: Error): void;
  } | null = null;
  let before: Promise<unknown> = Promise.resolve();

  const end = (why: Error) => {
    if (over) return;
    over = why;
    shared.fatalListeners.delete(end);
    port.close();
    answer?.refuse(why);
    answer = null;
  };
  shared.fatalListeners.add(end);

  const ask = (message: ToViewPdf, transfer: Transferable[] = []) => {
    const asked = before.then(
      () =>
        new Promise<FromViewPdf>((take, refuse) => {
          if (over) return refuse(over);
          answer = { take, refuse };
          say(message, transfer);
        }),
    );
    // One that failed says so itself; the next is refused by `over`.
    before = asked.catch(() => undefined);
    return asked;
  };

  const give = async (wants: Extract<FromViewPdf, { kind: "wants" }>) => {
    for (const key of wants.pictures) {
      let bytes: Uint8Array | null = null;
      try {
        bytes = options.picture?.(key) ?? null;
      } catch (err) {
        console.warn(`view PDF: no picture "${key}"`, err);
      }
      say({ kind: "picture", key, bytes }, bytes ? [bytes.buffer] : []);
    }
    if (wants.faces.length > 0) registerStandIns(shared, wants.faces);
    await shared.standIns;
    if (!over) say({ kind: "given" });
  };

  port.onmessage = (event: MessageEvent<FromViewPdf>) => {
    const m = event.data;
    if (m.kind === "wants") return void give(m);
    if (m.kind === "failed") return end(new Error(m.why));
    const waiting = answer;
    answer = null;
    waiting?.take(m);
  };
  const start: StartViewPdf = {
    kind: "startViewPdf",
    port: port2,
    title: options.title,
  };
  core.worker.postMessage(start, [port2]);

  return {
    async add(scene) {
      const m = await ask({ kind: "page", scene }, [scene.buffer]);
      return m.kind === "added" ? m.pages : 0;
    },
    async finish() {
      const m = await ask({ kind: "finish" });
      if (m.kind !== "done") throw new Error(`unexpected reply: ${m.kind}`);
      end(new Error("the PDF is finished"));
      return m.pdf;
    },
    dispose() {
      if (over) return;
      say({ kind: "cancel" });
      end(new Error("the PDF was cancelled"));
    },
  };
}
