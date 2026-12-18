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

// Place image over a picture (Direct Layout 13.09; editor ADR 1205,
// amended 2026-12-18), over the real engine: a picture dropped on a frame
// that holds one asks first. Cancel leaves the old picture; Replace
// changes only the picture inside, the frame's bounds and effects stay.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { ElementId } from "@paged-media/client";
import {
  dropFileAs,
  PLACE_DROPPED_COMMAND,
  usePaged,
  type DropIntent,
  type PagedEditor,
  type PlaceDropPayload,
} from "@paged-media/shell";

import { placeImage } from "../../src/commands/insert/place-image";
import { ReplacePictureSheet } from "../../src/commands/insert/replace-picture";
import { addr, bool, len, set } from "../panels/support/frames";
import { disposeFileShell, mountFileShell, settle } from "./support/file-shell";

afterEach(() => {
  disposeFileShell();
  cleanup();
});

/** Hands the shell's editor out. */
function CapturePaged({ onPaged }: { onPaged: (p: PagedEditor) => void }) {
  onPaged(usePaged());
  return null;
}

/** A 2 × 2 RGBA PNG (solid green), and the same with one byte of its
 *  pixels changed (another picture). */
const GREEN = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x02, 0x00, 0x00, 0x00, 0x02, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x72, 0xb6, 0x0d, 0x24, 0x00, 0x00, 0x00, 0x11, 0x49, 0x44,
  0x41, 0x54, 0x78, 0xda, 0x63, 0x50, 0x3a, 0x1a, 0xf7, 0x1f, 0x84, 0x19, 0x60,
  0x0c, 0x00, 0x4d, 0x42, 0x09, 0x11, 0x4f, 0x30, 0xb7, 0xb3, 0x00, 0x00, 0x00,
  0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);
const RED = (() => {
  const b = GREEN.slice();
  b[b.length - 13] ^= 0x01;
  return b;
})();

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 1000; i++) {
    if (check()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error(`never: ${what}`);
}

describe("Direct Layout 13.09: Place image", () => {
  test("DL-13.09 — a picture dropped on a frame that holds one: Cancel keeps the old picture; Replace keeps the frame's bounds and effects", async () => {
    let paged!: PagedEditor;
    const s = await mountFileShell({
      children: (
        <>
          <ReplacePictureSheet />
          <CapturePaged onPaged={(p) => (paged = p)} />
        </>
      ),
    });
    await s.open(s.a);
    const mutate = (m: unknown) => s.client.mutate(m as never);
    const props = async (id: ElementId) => {
      const out: Record<string, unknown> = {};
      for (const e of (await s.client.elementProperties(id))?.entries ?? [])
        out[e.path] = e.value;
      return out;
    };
    const pages = (await s.client.collection("pages")) as Array<{
      selfId: string;
    }>;
    const placed = await mutate({
      op: "insertFrame",
      args: { pageId: pages[0]!.selfId, bounds: [72, 72, 456, 360] },
    });
    const frame = (placed as { payload: { createdId: ElementId } }).payload
      .createdId;
    await mutate({
      op: "replaceImageBytes",
      args: { elementId: frame.id, bytes: Array.from(GREEN) },
    });
    // Effects on the frame: a drop shadow, and the frame half opaque.
    for (const m of [
      set(addr(frame), "frameOpacity", len(55)),
      set(addr(frame), "frameDropShadow", bool(true)),
      set(addr(frame), "frameDropShadowXOffset", len(6)),
    ]) {
      const reply = await mutate(m);
      expect(reply.kind).toBe("mutationApplied");
    }
    /** The frame's properties but its picture's. */
    const kept = async () => {
      const all = await props(frame);
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(all))
        if (k !== "frameMedia") out[k] = v;
      return out;
    };
    const before = await kept();
    // What reaches the engine from here on: a picture written is a
    // replaceImageBytes on the frame.
    const written: Array<{ elementId: string; bytes: number[] }> = [];
    const send = s.client.mutate.bind(s.client);
    s.client.mutate = ((m: { op: string; args: never }, ...rest: never[]) => {
      if (m.op === "replaceImageBytes") written.push(m.args);
      return send(m as never, ...rest);
    }) as typeof s.client.mutate;
    expect(before.frameOpacity).toEqual(len(55));
    expect(before.frameDropShadow).toEqual(bool(true));

    // Place, as a drop runs it; the browser decodes the picture's size.
    const decode = globalThis.createImageBitmap;
    globalThis.createImageBitmap = (async () => ({
      width: 2,
      height: 2,
      close() {},
    })) as unknown as typeof createImageBitmap;
    const reports: string[] = [];
    await act(async () => {
      s.registries.commands.register({
        id: PLACE_DROPPED_COMMAND,
        title: "Place image",
        handler: (editor, payload) =>
          placeImage(
            editor as PagedEditor,
            (_level, text) => void reports.push(text),
            payload as PlaceDropPayload,
          ).then(() => undefined),
      });
    });
    const intent: DropIntent = {
      intent: "replace-frame-content",
      frame: frame as { kind: string; id: string },
      label: "Replace the picture",
      reason: null,
      provisional: false,
    };
    const sheet = () => document.querySelector("[data-replace-picture]");
    const drop = () =>
      dropFileAs(
        paged,
        new File([RED.slice()], "fold-red.png", { type: "image/png" }),
        { clientX: 200, clientY: 200 },
        intent,
        { setStatus: () => {}, pushWarning: (w) => void reports.push(w) },
      );
    const answer = async (a: "cancel" | "replace") => {
      await act(async () => {
        fireEvent.click(
          document.querySelector(`[data-replace-picture-answer="${a}"]`)!,
        );
      });
    };
    try {
      // Dropped, and cancelled: the old picture stays.
      let done = drop();
      await until(() => sheet() !== null, "the sheet asks");
      const fact = (id: string) =>
        sheet()!.querySelector(`[data-replace-picture-fact="${id}"] dd`)
          ?.textContent;
      expect(fact("incoming")).toBe("fold-red.png");
      expect(fact("current")).toBe("Embedded picture");
      expect(fact("size")).toBe("101.6 × 135.5 mm");
      expect(fact("effects")).toBe("Kept");
      expect(sheet()!.textContent).toContain(
        "Only the picture inside this frame will change.",
      );
      await answer("cancel");
      await act(async () => {
        await done;
      });
      expect(sheet()).toBeNull();
      expect(written).toEqual([]);
      expect(await kept()).toEqual(before);

      // Dropped again, and replaced: only the picture changes.
      done = drop();
      await until(() => sheet() !== null, "the sheet asks again");
      await answer("replace");
      await act(async () => {
        await done;
      });
      await settle();
      expect(sheet()).toBeNull();
      expect(written).toHaveLength(1);
      expect(written[0]!.elementId).toBe(frame.id);
      expect(written[0]!.bytes).toEqual(Array.from(RED));
      expect(await kept()).toEqual(before);
      expect(reports).toEqual([]);
    } finally {
      globalThis.createImageBitmap = decode;
    }
  });
});
