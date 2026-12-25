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

// The page a browser gets that cannot run the editor (editor ADR 1256). The
// engine shares memory with its worker and draws from there: without
// cross-origin isolation or OffscreenCanvas no document ever opens, though
// the editor around it looks ready. So the page asks first, and says which
// browser to use, or that the server's setup is at fault. Plain DOM: it
// needs neither React nor the editor's styles. An embedded editor refuses
// through `assertEmbeddable` (embed/errors.ts) instead.

import { defineMessages, type Strings } from "@paged-media/strings";
import { inspectCrossOriginIsolation } from "./cross-origin-isolation-check";

const M = defineMessages("app.unsupported", {
  browserTitle: "Paged does not run in this browser",
  browserBody:
    "Open this page on a computer in a current version of Chrome, Edge or Firefox. Safari and browsers on phones and tablets are not supported yet.",
  serverTitle: "Paged cannot start on this server",
  serverBody:
    "Your browser can run Paged, but this server does not send the headers the editor needs. If you run the server, send these with every file:",
});

export type Unsupported = "browser" | "server";

export interface SupportProbe {
  isolated: boolean;
  offscreenCanvas: boolean;
  /** WebKit (Safari, and every browser on iPhone and iPad): it does not
   *  isolate a page by the headers the editor is served with. */
  webkit: boolean;
}

export function probeSupport(): SupportProbe {
  return {
    isolated: inspectCrossOriginIsolation().isolated,
    offscreenCanvas:
      typeof OffscreenCanvas === "function" &&
      "transferControlToOffscreen" in HTMLCanvasElement.prototype,
    webkit: "GestureEvent" in globalThis,
  };
}

/** Why the editor cannot run here, or null when it can. */
export function unsupportedReason(
  probe: SupportProbe = probeSupport(),
): Unsupported | null {
  if (!probe.offscreenCanvas) return "browser";
  if (probe.isolated) return null;
  return probe.webkit ? "browser" : "server";
}

/** Put the page's explanation into `root`. */
export function showUnsupported(
  root: HTMLElement,
  reason: Unsupported,
  strings: Strings,
): void {
  const box = document.createElement("main");
  box.dataset.unsupported = reason;
  box.style.cssText =
    "box-sizing:border-box;min-height:100%;display:grid;place-content:center;justify-items:center;gap:12px;padding:24px;text-align:center;color-scheme:light dark;background:Canvas;color:CanvasText;font:16px/1.5 system-ui,sans-serif";
  const title = document.createElement("h1");
  title.textContent = strings.t(
    reason === "browser" ? M.browserTitle : M.serverTitle,
  );
  title.style.cssText = "margin:0;font-size:22px;font-weight:600";
  const body = document.createElement("p");
  body.textContent = strings.t(
    reason === "browser" ? M.browserBody : M.serverBody,
  );
  body.style.cssText = "margin:0;max-width:34em";
  box.append(title, body);
  if (reason === "server") {
    const headers = document.createElement("pre");
    headers.textContent =
      "Cross-Origin-Opener-Policy: same-origin\nCross-Origin-Embedder-Policy: credentialless";
    headers.style.cssText =
      "margin:0;text-align:left;font-size:14px;overflow:auto;max-width:100%";
    box.append(headers);
  }
  root.style.overflow = "auto";
  root.replaceChildren(box);
}
