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

// The show's video and audio, rendered (happy-dom; slide ADR 718): a
// slide's media become media elements laid over their frames, start at
// their build step, play and pause on a click, follow the step back, and
// go when the slide is left.

import { afterEach, describe, expect, it } from "bun:test";

import type { MediaItem, MediaRead } from "@paged-media/plugin-api";

import type { ShowMedia } from "../../src/media";
import { MediaPlayer } from "../../src/show/media-player";
import type { ShowSlide } from "../../src/show/show-model";

const players: MediaPlayer[] = [];
afterEach(() => {
  for (const p of players.splice(0)) p.dispose();
  document.body.replaceChildren();
});

const media = (
  id: string,
  over: Partial<MediaItem>,
  step: number | null,
): ShowMedia => ({
  element: { kind: "rectangle", id } as never,
  box: { x: 100, y: 50, w: 320, h: 180 },
  media: {
    kind: "movie",
    source: { type: "part", path: `paged/core/media/${id}.mp4` },
    mime: "video/mp4",
    play: "onClick",
    volume: 0.5,
    ...over,
  } as MediaItem,
  step,
  beginMs: 0,
});

const slide = (list: ShowMedia[]): ShowSlide => ({
  pageId: "p1",
  number: 1,
  hidden: false,
  advanceAfterMs: null,
  transition: null,
  notes: "",
  sizePt: [960, 540],
  media: list,
});

function mount(
  answer: (id: string) => MediaRead | null = () => ({
    media: {} as MediaItem,
    bytes: new Uint8Array([1, 2, 3]),
    url: null,
  }),
  fetchVia?: (url: string, init: RequestInit) => Promise<Response>,
) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const reads: string[] = [];
  const p = new MediaPlayer(
    el,
    window as unknown as Window,
    async (id) => {
      reads.push(String(id.id));
      return answer(String(id.id));
    },
    // The slide drawn at half size, 10 px in.
    () => ({ x: 10, y: 0, width: 480, height: 270 }),
    fetchVia,
  );
  players.push(p);
  return { el, p, reads };
}

/** A linked medium's read: no bytes, its URL. */
const linked = (url: string): MediaRead => ({
  media: {} as MediaItem,
  bytes: null,
  url,
});

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Wait (a few ticks at most) until `ok`. */
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !ok(); i++) await tick();
  expect(ok()).toBe(true);
}

describe("the show's media (slide ADR 718)", () => {
  it("lays each medium over its frame, reads its bytes, starts the one of step 0", async () => {
    const { p, reads } = mount();
    p.show(slide([media("v1", { play: "auto" }, 0), media("v2", {}, null)]));
    await tick();
    expect(reads).toEqual(["v1", "v2"]);
    const [v1, v2] = p.elements();
    expect(v1!.tagName).toBe("VIDEO");
    expect(v1!.style.left).toBe("60px");
    expect(v1!.style.top).toBe("25px");
    expect(v1!.style.width).toBe("160px");
    expect(v1!.getAttribute("data-media-state")).toBe("playing");
    expect(v1!.style.visibility).toBe("visible");
    expect(v1!.volume).toBe(0.5);
    // A medium that plays when clicked waits, hidden over its poster.
    expect(v2!.getAttribute("data-media-state")).toBe("ready");
    expect(v2!.style.visibility).toBe("hidden");
  });

  it("starts at its build step, and resets when the step goes back", async () => {
    const { p } = mount();
    p.show(slide([media("v1", {}, 2)]));
    await tick();
    const [v] = p.elements();
    p.setStep(1);
    expect(v!.getAttribute("data-media-state")).toBe("ready");
    p.setStep(2);
    expect(v!.getAttribute("data-media-state")).toBe("playing");
    p.setStep(1);
    expect(v!.getAttribute("data-media-state")).toBe("ready");
  });

  it("a click on a medium plays it; outside, it does not take the click", async () => {
    const { p } = mount();
    p.show(slide([media("v1", {}, null)]));
    await tick();
    expect(p.click(10, 10)).toBe(false);
    expect(p.click(200, 100)).toBe(true);
    expect(p.elements()[0]!.getAttribute("data-media-state")).toBe("playing");
  });

  it("a linked medium on another origin plays from bytes read through the wall", async () => {
    const asked: string[] = [];
    const { p } = mount(
      () => linked("https://media.example/talk.mp4"),
      async (url) => {
        asked.push(url);
        return new Response(new Uint8Array([0, 0, 0, 24]), {
          headers: { "content-type": "application/octet-stream" },
        });
      },
    );
    p.show(slide([media("v1", { play: "auto" }, 0)]));
    const [v] = p.elements();
    await until(() => v!.getAttribute("data-media-state") === "playing");
    expect(asked).toEqual(["https://media.example/talk.mp4"]);
    // The element plays local bytes, never the remote URL.
    expect(v!.getAttribute("src")!.startsWith("blob:")).toBe(true);
  });

  it("a linked medium the wall refuses is missing, as one that does not answer is", async () => {
    const { p } = mount(
      (id) =>
        linked(
          id === "v1"
            ? "https://far.example/a.mp4"
            : "https://media.example/b.mp4",
        ),
      async (url) => {
        if (url.startsWith("https://far.example")) {
          // The browser refuses the request and fires the violation.
          const e = Object.assign(new Event("securitypolicyviolation"), {
            effectiveDirective: "connect-src",
            blockedURI: url,
            disposition: "enforce",
          });
          queueMicrotask(() => globalThis.dispatchEvent(e));
          throw new TypeError("Failed to fetch");
        }
        return new Response("", { status: 404 });
      },
    );
    p.show(slide([media("v1", { play: "auto" }, 0), media("v2", {}, null)]));
    const [v1, v2] = p.elements();
    await until(() => v1!.getAttribute("data-media-state") === "missing");
    await until(() => v2!.getAttribute("data-media-state") === "missing");
    expect(v1!.getAttribute("data-media-missing")).toBe("refused");
    expect(v2!.getAttribute("data-media-missing")).toBe("unreachable");
    expect(v1!.getAttribute("src")).toBeNull();
    // A click on a missing medium plays nothing.
    p.click(200, 100);
    expect(v1!.getAttribute("data-media-state")).toBe("missing");
  });

  it("a medium the document lacks is missing; a same-origin link plays as it is", async () => {
    const page = (
      window as unknown as { happyDOM: { setURL(u: string): void } }
    ).happyDOM;
    const was = location.href;
    page.setURL("https://editor.test/");
    try {
      const asked: string[] = [];
      const { p } = mount(
        (id) =>
          id === "v1"
            ? { media: {} as MediaItem, bytes: null, url: null }
            : linked("/media/local.mp4"),
        async (url) => {
          asked.push(url);
          return new Response("");
        },
      );
      p.show(slide([media("v1", {}, null), media("v2", {}, null)]));
      const [v1, v2] = p.elements();
      await until(() => v2!.getAttribute("data-media-state") === "ready");
      expect(v1!.getAttribute("data-media-state")).toBe("missing");
      expect(v1!.getAttribute("data-media-missing")).toBe("absent");
      expect(v2!.getAttribute("src")).toBe("/media/local.mp4");
      expect(asked).toEqual([]);
    } finally {
      page.setURL(was);
    }
  });

  it("leaving the slide while a linked medium is read cancels the read", async () => {
    let signal: AbortSignal | undefined;
    const { p } = mount(
      () => linked("https://media.example/long.mp4"),
      (_url, init) =>
        new Promise<Response>((_, reject) => {
          signal = init.signal ?? undefined;
          signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          );
        }),
    );
    p.show(slide([media("v1", { play: "auto" }, 0)]));
    await until(() => signal !== undefined);
    p.show(null);
    expect(signal!.aborted).toBe(true);
    expect(p.elements()).toHaveLength(0);
  });

  it("a sound has no box on the slide, and leaving the slide stops every medium", async () => {
    const { el, p } = mount();
    p.show(slide([media("s1", { kind: "sound", mime: "audio/mp4" }, 0)]));
    await tick();
    expect(p.elements()[0]!.tagName).toBe("AUDIO");
    expect(el.querySelectorAll("[data-show-media-item]")).toHaveLength(1);
    p.show(null);
    expect(el.querySelectorAll("[data-show-media-item]")).toHaveLength(0);
  });
});
