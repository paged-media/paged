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

// Another origin's picture or medium read through the page's network wall
// for an element (apps/editor docs/design/resource-policy.md): local URLs
// pass as they are, a fetched one becomes a `blob:` URL its caller releases,
// and a refusal by the caller's gate or by the wall is told apart from an
// answer that did not come.

import { describe, expect, it } from "bun:test";

import { readThroughWall, type BlobRealm } from "../src/index.ts";

const SELF = "https://editor.test";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

/** A realm that records the blobs it makes URLs for. */
function realm() {
  const made = new Map<string, Blob>();
  const revoked: string[] = [];
  let n = 0;
  const r: BlobRealm = {
    Blob,
    URL: {
      createObjectURL(b: Blob) {
        const u = `blob:${SELF}/${++n}`;
        made.set(u, b);
        return u;
      },
      revokeObjectURL(u: string) {
        revoked.push(u);
      },
    },
  };
  return { r, made, revoked };
}

/** A fetch that answers `bytes` and records what it was asked. */
function answering(
  bytes: Uint8Array,
  headers: Record<string, string> = { "content-type": "image/png" },
  status = 200,
) {
  const asked: { url: string; init: RequestInit }[] = [];
  return {
    asked,
    fetch: async (url: string, init: RequestInit) => {
      asked.push({ url, init });
      return new Response(bytes as Uint8Array<ArrayBuffer>, {
        status,
        headers,
      });
    },
  };
}

/** A fetch the wall refuses: the browser fires the violation, then the
 *  fetch rejects as any network error does. */
function refusedByWall(
  target: EventTarget,
  disposition: "enforce" | "report" = "enforce",
  blocked?: string,
) {
  return async (url: string) => {
    const e = Object.assign(new Event("securitypolicyviolation"), {
      effectiveDirective: "connect-src",
      blockedURI: blocked ?? url,
      disposition,
    });
    queueMicrotask(() => target.dispatchEvent(e));
    throw new TypeError("Failed to fetch");
  };
}

describe("readThroughWall", () => {
  it("passes blob:, data: and same-origin URLs through unchanged, asking nothing", async () => {
    const f = answering(PNG);
    for (const src of [
      "blob:https://editor.test/5f0c",
      "data:image/png;base64,iVBORw0KGgo=",
      "https://editor.test/assets/cover.png",
      "/assets/cover.png",
    ]) {
      const got = await readThroughWall(src, {
        self: SELF,
        base: `${SELF}/`,
        fetch: f.fetch,
      });
      expect(got.kind).toBe("local");
      expect(got.kind === "local" && got.url).toBe(src);
    }
    expect(f.asked).toHaveLength(0);
  });

  it("reads another origin's bytes into a blob: URL, without cookies, released once", async () => {
    const f = answering(PNG, { "content-type": "image/png; charset=binary" });
    const { r, made, revoked } = realm();
    const got = await readThroughWall("https://cdn.example/a.png", {
      self: SELF,
      fetch: f.fetch,
      realm: r,
      violations: null,
    });
    expect(got.kind).toBe("fetched");
    if (got.kind !== "fetched") return;
    expect(got.url.startsWith("blob:")).toBe(true);
    expect(got.mediaType).toBe("image/png");
    expect(got.size).toBe(PNG.length);
    const blob = made.get(got.url)!;
    expect(blob.type).toBe("image/png");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(PNG);
    expect(f.asked[0]!.url).toBe("https://cdn.example/a.png");
    expect(f.asked[0]!.init.mode).toBe("cors");
    expect(f.asked[0]!.init.credentials).toBe("omit");
    got.release();
    got.release();
    expect(revoked).toEqual([got.url]);
  });

  it("names the caller's type where the answer names none", async () => {
    const f = answering(PNG, { "content-type": "application/octet-stream" });
    const { r } = realm();
    const got = await readThroughWall("https://media.example/talk.mp4", {
      self: SELF,
      type: "video/mp4",
      fetch: f.fetch,
      realm: r,
      violations: null,
    });
    expect(got.kind === "fetched" && got.mediaType).toBe("video/mp4");
  });

  it("an origin the caller's gate refuses is refused by the caller, and nothing is fetched", async () => {
    const f = answering(PNG);
    const got = await readThroughWall("https://cdn.example/a.png", {
      self: SELF,
      admits: (o) => o === "https://other.example",
      fetch: f.fetch,
    });
    expect(got).toEqual({
      kind: "refused",
      url: "https://cdn.example/a.png",
      origin: "https://cdn.example",
      by: "caller",
    });
    expect(f.asked).toHaveLength(0);
  });

  it("an origin the wall refuses is refused by the wall", async () => {
    const target = new EventTarget();
    const got = await readThroughWall("https://cdn.example/a.png?x=1", {
      self: SELF,
      fetch: refusedByWall(target),
      violations: target,
    });
    expect(got).toEqual({
      kind: "refused",
      url: "https://cdn.example/a.png?x=1",
      origin: "https://cdn.example",
      by: "wall",
    });
  });

  it("a violation reported as the origin alone still names the refusal", async () => {
    const target = new EventTarget();
    const got = await readThroughWall("https://cdn.example/deep/a.png", {
      self: SELF,
      fetch: refusedByWall(target, "enforce", "https://cdn.example"),
      violations: target,
    });
    expect(got.kind === "refused" && got.by).toBe("wall");
  });

  it("a report-only violation blocks nothing: the failure is the network's", async () => {
    const target = new EventTarget();
    const got = await readThroughWall("https://cdn.example/a.png", {
      self: SELF,
      fetch: refusedByWall(target, "report"),
      violations: target,
    });
    expect(got.kind).toBe("unreachable");
    expect(got.kind === "unreachable" && got.reason).toContain("CORS");
  });

  it("another origin's refusal is not this one's", async () => {
    const target = new EventTarget();
    const got = await readThroughWall("https://cdn.example/a.png", {
      self: SELF,
      fetch: refusedByWall(target, "enforce", "https://elsewhere.example/b"),
      violations: target,
    });
    expect(got.kind).toBe("unreachable");
  });

  it("an answer that is not OK, or too large, is unreachable", async () => {
    const missing = await readThroughWall("https://cdn.example/a.png", {
      self: SELF,
      fetch: answering(PNG, {}, 404).fetch,
      violations: null,
    });
    expect(missing.kind === "unreachable" && missing.reason).toBe("HTTP 404");
    const declared = await readThroughWall("https://cdn.example/a.png", {
      self: SELF,
      maxBytes: 4,
      fetch: answering(PNG, { "content-length": String(PNG.length) }).fetch,
      violations: null,
    });
    expect(declared.kind === "unreachable" && declared.reason).toBe(
      "larger than 4 bytes",
    );
    const undeclared = await readThroughWall("https://cdn.example/a.png", {
      self: SELF,
      maxBytes: 4,
      fetch: answering(PNG, {}).fetch,
      violations: null,
    });
    expect(undeclared.kind).toBe("unreachable");
  });

  it("no answer in time, or a cancelled read, is unreachable", async () => {
    const hanging = (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    const late = await readThroughWall("https://cdn.example/a.png", {
      self: SELF,
      timeoutMs: 20,
      fetch: hanging,
      violations: null,
    });
    expect(late.kind === "unreachable" && late.reason).toBe(
      "no answer within 20 ms",
    );
    const ctl = new AbortController();
    const read = readThroughWall("https://cdn.example/a.png", {
      self: SELF,
      signal: ctl.signal,
      fetch: hanging,
      violations: null,
    });
    ctl.abort();
    const cancelled = await read;
    expect(cancelled.kind === "unreachable" && cancelled.reason).toBe(
      "cancelled",
    );
  });

  it("what is no URL, or a scheme that is not fetched, is unreachable", async () => {
    const f = answering(PNG);
    const bad = await readThroughWall("not a url", { fetch: f.fetch });
    expect(bad.kind === "unreachable" && bad.reason).toBe("not a URL");
    const ftp = await readThroughWall("ftp://files.example/a.png", {
      self: SELF,
      fetch: f.fetch,
    });
    expect(ftp.kind === "unreachable" && ftp.reason).toBe(
      "ftp: is not fetched",
    );
    // A file: URL's origin is opaque, like a sandboxed page's: not its own.
    const file = await readThroughWall("file:///Users/a/talk.mp4", {
      self: "null",
      fetch: f.fetch,
    });
    expect(file.kind === "unreachable" && file.reason).toBe(
      "file: is not fetched",
    );
    expect(f.asked).toHaveLength(0);
  });
});
