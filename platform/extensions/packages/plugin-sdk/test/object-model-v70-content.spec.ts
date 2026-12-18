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

// @feat: plugin-platform.object-model
//
// Extensions ADR 1115 — `content` on a story range over the pre-71 seam
// (core-objects-v70.ts) reads and writes the characters the engine
// addresses: story characters, a paragraph break counting none (engine
// ADR 1390). It sliced the story's text with its "\n" breaks, and wrote at
// the range's offsets as if they were the text operations' content
// offsets (UTF-8 bytes and one per break): from the second paragraph on,
// both named text further on. Protocol 71 reads and writes it in core.

import { describe, expect, it } from "bun:test";

import type { PagedEditor } from "@paged-media/plugin-api";

import { createCoreObjects } from "../src/core-objects";
import { createObjectRegistry } from "../src/object-registry";

/** "Hello" / "Wörld" / "" / "Again": characters 0..5, 5..10, (10), 10..15;
 *  content offsets 0..5, 6..12, 13, 14..19. */
const PARAGRAPHS = ["Hello", "Wörld", "", "Again"];

function preV71() {
  const sent: unknown[] = [];
  const editor = {
    client: {
      async send(m: { kind: string }) {
        if (m.kind === "requestStoryContent")
          return {
            kind: "storyContentResult",
            payload: {
              content: {
                selfId: "s",
                paragraphs: PARAGRAPHS.map((text) => ({
                  runs: text ? [{ text }] : [],
                })),
              },
            },
          };
        return m.kind === "requestQuery"
          ? { kind: "mutationFailed", protocol: 70, payload: {} }
          : { kind: "x", payload: {} };
      },
      async mutate(m: unknown) {
        sent.push(m);
        return {
          kind: "mutationApplied",
          payload: { pageIds: [], createdId: null },
        };
      },
      subscribe: () => () => {},
      async collection(name: string) {
        return name === "stories"
          ? [{ selfId: "s", characterCount: 15, paragraphCount: 4 }]
          : [];
      },
      documentMeta: async () => ({}),
    },
  } as unknown as PagedEditor;
  const objects = createObjectRegistry({
    core: createCoreObjects(() => editor, { protocol: 70 }),
  });
  return { objects, sent };
}

const text = (value: string) => ({ kind: "value", value });

/** The text ops of the one batch a write sent. */
const ops = (sent: unknown[]) =>
  (sent as { op: string; args: { ops?: unknown[] } }[]).flatMap((m) =>
    m.op === "batch" ? (m.args.ops ?? []) : [m],
  );

describe("content on a story range, pre-71 (extensions ADR 1115)", () => {
  it("reads the second paragraph's characters, not the break before them", async () => {
    const { objects } = preV71();
    expect(await objects.get("storyRange:s@5..10", "content")).toEqual(
      text("Wörld"),
    );
  });

  it("a range across paragraphs reads a break where it crosses one, an empty paragraph as a line", async () => {
    const { objects } = preV71();
    expect(await objects.get("storyRange:s@3..12", "content")).toEqual(
      text("lo\nWörld\n\nAg"),
    );
    expect(await objects.get("story:s", "content")).toEqual(
      text("Hello\nWörld\n\nAgain"),
    );
  });

  it("writes the second paragraph at its content offsets", async () => {
    const { objects, sent } = preV71();
    expect(
      await objects.set("storyRange:s@5..10", "content", "World"),
    ).toMatchObject({ applied: true });
    expect(ops(sent)).toEqual([
      { op: "deleteRange", args: { storyId: "s", start: 6, end: 12 } },
      { op: "insertText", args: { storyId: "s", offset: 6, text: "World" } },
    ]);
  });

  it("a caret naming the empty paragraph writes into it, not into the next", async () => {
    const named = preV71();
    await named.objects.set("storyRange:s@10..10#2", "content", "X");
    expect(ops(named.sent)).toEqual([
      { op: "insertText", args: { storyId: "s", offset: 13, text: "X" } },
    ]);
    const unnamed = preV71();
    await unnamed.objects.set("storyRange:s@10..10", "content", "X");
    expect(ops(unnamed.sent)).toEqual([
      { op: "insertText", args: { storyId: "s", offset: 14, text: "X" } },
    ]);
  });

  it("a table cell's own text is refused: the story's content read carries no cell text", async () => {
    const { objects, sent } = preV71();
    expect(
      await objects.get("storyRange:s@t1/0,0@0..2", "content"),
    ).toMatchObject({ kind: "refused", code: "unmapped" });
    expect(
      await objects.set("storyRange:s@t1/0,0@0..2", "content", "X"),
    ).toMatchObject({ applied: false });
    expect(sent).toEqual([]);
  });
});
