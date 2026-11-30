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

// A picture or a medium a document names on another origin reaches an
// element as local bytes (apps/editor docs/design/resource-policy.md). The
// element never loads the remote URL itself: the resource policy admits
// same-origin, `blob:` and `data:` only for pictures and media. The bytes
// are read by a script fetch instead, which the page's network wall
// (`connect-src`, apps/editor ADR 218) bounds to the editor's own origin,
// the module host and the data origins the build lists, and handed to the
// element as a `blob:` URL. What the wall refuses is said as refused, so a
// caller can show it as a missing link rather than a blank.
//
// A script fetch reads a remote answer only when its server allows it
// (CORS); an element did not need that. A host that does not is
// `unreachable` here, with the browser's reason.

/** What reading a URL through the wall gave. */
export type WallRead =
  /** Same-origin, `blob:` or `data:`: the URL as it was, for the element
   *  to load. `release` does nothing. */
  | { kind: "local"; url: string; release(): void }
  /** Fetched: a `blob:` URL of the bytes, valid until `release`. */
  | {
      kind: "fetched";
      url: string;
      mediaType: string;
      size: number;
      release(): void;
    }
  /** Not asked for: the caller's own gate (`by: "caller"`, a consent the
   *  user has not given) or the page's wall (`by: "wall"`, an origin the
   *  build does not list) refused the origin. */
  | { kind: "refused"; url: string; origin: string; by: "caller" | "wall" }
  /** Asked for and not had: no URL, a scheme that is not fetched, the
   *  network, the server's answer or CORS, a timeout, too many bytes. */
  | { kind: "unreachable"; url: string; origin: string; reason: string };

/** The globals a `blob:` URL is made with: a window's own `URL` and
 *  `Blob`, so a URL made for another window (a presentation popup) lives
 *  and dies with that window. */
export interface BlobRealm {
  URL: { createObjectURL(b: Blob): string; revokeObjectURL(u: string): void };
  Blob: typeof Blob;
}

export interface WallReadOptions {
  /** What a relative URL resolves against; the page's location. */
  base?: string;
  /** The page's origin; `location.origin`. */
  self?: string;
  /** The caller's own gate, asked before anything is fetched: false is
   *  refused `by: "caller"`. */
  admits?(origin: string): boolean;
  /** The media type when the answer names none (or only
   *  `application/octet-stream`). */
  type?: string;
  /** More bytes than this is unreachable. */
  maxBytes?: number;
  /** No answer by then is unreachable. */
  timeoutMs?: number;
  /** Aborting gives `unreachable` with the reason "cancelled". */
  signal?: AbortSignal;
  /** Where the `blob:` URL is made; this realm. */
  realm?: BlobRealm;
  /** The fetch (tests inject one); the global `fetch`. */
  fetch?(url: string, init: RequestInit): Promise<Response>;
  /** Where the browser fires `securitypolicyviolation` for a refused
   *  fetch; the global object. Null: refusals are not told apart. */
  violations?: EventTarget | null;
}

/** The parts of a `SecurityPolicyViolationEvent` read here. */
interface Violation {
  effectiveDirective?: string;
  violatedDirective?: string;
  blockedURI?: string;
  disposition?: string;
}

const none = () => {};

function originOf(href: string): string {
  try {
    return new URL(href).origin;
  } catch {
    return href;
  }
}

/** Listen for the wall's refusal of `origin` while a fetch runs. */
function watchRefusal(target: EventTarget | null, origin: string) {
  let refused = false;
  const on = (e: Event) => {
    const v = e as Event & Violation;
    const directive = v.effectiveDirective || v.violatedDirective || "";
    // A report-only copy of the directive blocks nothing.
    if (!directive.startsWith("connect-src") || v.disposition === "report")
      return;
    if (originOf(v.blockedURI ?? "") === origin) refused = true;
  };
  target?.addEventListener("securitypolicyviolation", on);
  return {
    get refused() {
      return refused;
    },
    stop() {
      target?.removeEventListener("securitypolicyviolation", on);
    },
  };
}

function defaultViolations(): EventTarget | null {
  const g = globalThis as unknown as Partial<EventTarget>;
  return typeof g.addEventListener === "function"
    ? (globalThis as unknown as EventTarget)
    : null;
}

/** A signal that aborts with the caller's or after `ms`. */
function deadline(signal: AbortSignal | undefined, ms: number | undefined) {
  const ctl = new AbortController();
  let timedOut = false;
  const timer =
    ms !== undefined && ms > 0
      ? setTimeout(() => {
          timedOut = true;
          ctl.abort();
        }, ms)
      : null;
  const follow = () => ctl.abort();
  if (signal?.aborted) ctl.abort();
  else signal?.addEventListener("abort", follow, { once: true });
  return {
    signal: ctl.signal,
    get timedOut() {
      return timedOut;
    },
    done() {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener("abort", follow);
    },
  };
}

const MB = 1024 * 1024;

/** How many 10 ms turns a failed fetch waits for the wall's violation. */
const VIOLATION_TURNS = 5;

/**
 * Read `src` through the page's network wall for an element: a local URL
 * as it is, another origin's bytes as a `blob:` URL the caller releases
 * when the element no longer shows it, or why not.
 */
export async function readThroughWall(
  src: string,
  options: WallReadOptions = {},
): Promise<WallRead> {
  const raw = src.trim();
  let url: URL;
  try {
    url = new URL(raw, options.base ?? globalThis.location?.href);
  } catch {
    return { kind: "unreachable", url: raw, origin: "", reason: "not a URL" };
  }
  if (url.protocol === "blob:" || url.protocol === "data:")
    return { kind: "local", url: raw, release: none };
  const self = options.self ?? globalThis.location?.origin;
  const web = url.protocol === "https:" || url.protocol === "http:";
  // An opaque origin ("null": `file:`, a sandboxed page) is nobody's own.
  if (web && url.origin === self)
    return { kind: "local", url: raw, release: none };
  const origin = url.origin;
  const href = url.href;
  if (!web)
    return {
      kind: "unreachable",
      url: href,
      origin,
      reason: `${url.protocol} is not fetched`,
    };
  if (options.admits && !options.admits(origin))
    return { kind: "refused", url: href, origin, by: "caller" };

  const watch = watchRefusal(
    options.violations === undefined ? defaultViolations() : options.violations,
    origin,
  );
  const time = deadline(options.signal, options.timeoutMs);
  const get = options.fetch ?? ((u, init) => globalThis.fetch(u, init));
  const unreachable = (reason: string): WallRead => ({
    kind: "unreachable",
    url: href,
    origin,
    reason,
  });
  try {
    let response: Response;
    try {
      // No cookies: a picture a document names is nobody's session.
      response = await get(href, {
        mode: "cors",
        credentials: "omit",
        signal: time.signal,
      });
    } catch (err) {
      // The violation event is a task of its own, on another task source
      // than the fetch's rejection: give it a few turns to arrive.
      for (let i = 0; i < VIOLATION_TURNS && !watch.refused; i++)
        await new Promise((r) => setTimeout(r, 10));
      if (watch.refused)
        return { kind: "refused", url: href, origin, by: "wall" };
      if (time.timedOut)
        return unreachable(`no answer within ${options.timeoutMs} ms`);
      if (options.signal?.aborted) return unreachable("cancelled");
      return unreachable(
        `the request failed (${err instanceof Error ? err.message : String(err)}): ` +
          "offline, or the server does not let the editor read it (CORS)",
      );
    }
    if (!response.ok) {
      void response.body?.cancel().catch(none);
      return unreachable(`HTTP ${response.status}`);
    }
    const max = options.maxBytes;
    const declared = Number(response.headers.get("content-length") ?? NaN);
    const tooLarge = () =>
      unreachable(
        `larger than ${(max ?? 0) >= MB ? `${Math.round((max ?? 0) / MB)} MB` : `${max} bytes`}`,
      );
    if (max !== undefined && declared > max) {
      void response.body?.cancel().catch(none);
      return tooLarge();
    }
    let body: Blob;
    try {
      body = await response.blob();
    } catch (err) {
      if (time.timedOut)
        return unreachable(`no answer within ${options.timeoutMs} ms`);
      if (options.signal?.aborted) return unreachable("cancelled");
      return unreachable(
        `the answer broke off (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    if (max !== undefined && body.size > max) return tooLarge();
    const named = (response.headers.get("content-type") ?? "")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    const mediaType =
      named && named !== "application/octet-stream"
        ? named
        : (options.type ?? named);
    const realm = options.realm ?? (globalThis as unknown as BlobRealm);
    const blobUrl = realm.URL.createObjectURL(
      new realm.Blob([body], { type: mediaType }),
    );
    let live = true;
    return {
      kind: "fetched",
      url: blobUrl,
      mediaType,
      size: body.size,
      release() {
        if (!live) return;
        live = false;
        realm.URL.revokeObjectURL(blobUrl);
      },
    };
  } finally {
    time.done();
    watch.stop();
  }
}
