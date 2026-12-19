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

// The page-item clipboard between open documents (editor ADR 1250,
// decision 7; ADR 231's one path): copied in one, pasted in another, one
// undo step there and nothing in the source.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import type { CanvasClient, ElementId } from "@paged-media/client";
import { documentSessionsOf, useRegistries } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  PAGED_EDIT_COPY,
  PAGED_EDIT_PASTE,
  PAGED_EDIT_PASTE_IN_PLACE,
  buildClipboardCommands,
  type ClipboardDeps,
} from "../../src/commands/clipboard-commands";
import {
  disposeFileShell,
  mountFileShell,
  settle,
  type FileShell,
} from "./support/file-shell";

afterEach(() => {
  cleanup();
  disposeFileShell();
});

/** The editor's clipboard commands over a browser that lets a page write
 *  the clipboard and not read it: the editor's own copy is what it has. */
function Clipboard({
  read = async () => null,
}: {
  read?: () => Promise<null>;
}) {
  const { commands } = useRegistries();
  useEffect(() => {
    const deps: ClipboardDeps = {
      report: (severity, message) => {
        throw new Error(`${severity}: ${message}`);
      },
      system: { write: async () => false, read },
      deleteSelection: async () => undefined,
    };
    const offs = buildClipboardCommands(deps).map((c) => commands.register(c));
    return () => {
      for (const off of offs) off.dispose();
    };
  }, [commands, read]);
  return null;
}

async function show(name: string) {
  const tab = [
    ...document.querySelectorAll<HTMLElement>("[data-dl-document-tab]"),
  ].find((t) => t.textContent === name)!;
  await act(async () => {
    fireEvent.click(tab);
  });
  await settle();
}

async function run(s: FileShell, command: string) {
  await act(async () => {
    await s.registries.commands.invoke(command);
  });
  await settle();
}

const undoSteps = async (client: CanvasClient) =>
  (await client.undoLog()).undoLen;

async function frameWithText(s: FileShell, text: string): Promise<ElementId> {
  const { client } = s.live();
  const [page] = await client.collection<{ selfId: string }>("pages");
  const made = await client.mutate({
    op: "insertTextFrame",
    args: { pageId: page!.selfId, bounds: [40, 30, 140, 230] },
  });
  if (made.kind !== "mutationApplied") throw new Error(made.kind);
  const frame = made.payload.createdId!;
  const stories = await client.collection<{ selfId: string }>("stories");
  await client.mutate({
    op: "insertText",
    args: { storyId: stories.at(-1)!.selfId, offset: 0, text, cell: null },
  });
  return frame;
}

const texts = async (client: CanvasClient) => {
  const stories = await client.collection<{ selfId: string }>("stories");
  return Promise.all(
    stories.map(async (s) => {
      const reply = await client.send({
        kind: "requestStoryContent",
        payload: { storyId: s.selfId },
      });
      if (reply.kind !== "storyContentResult" || !reply.payload.content)
        throw new Error("no story content");
      return reply.payload.content.paragraphs
        .map((para) => para.runs.map((r) => r.text).join(""))
        .join("\n")
        .trim();
    }),
  );
};

describe("copy in one open document, paste in another", () => {
  test("the items arrive whole as one undo step, selected; the source is as it was", async () => {
    covers("command:paged.edit.copy", "command:paged.edit.paste");
    const s = await mountFileShell({ several: true, children: <Clipboard /> });
    await s.open(s.b);
    await s.open(s.a);
    const source = s.live().client;
    let frame!: ElementId;
    await act(async () => {
      frame = await frameWithText(s, "From one to the other");
      await source.setElementSelection([frame], "replace");
      s.probe.select([frame]);
    });
    await settle();
    await run(s, PAGED_EDIT_COPY);
    const before = await undoSteps(source);

    await show("B");
    const target = s.live().client;
    expect(target === source).toBe(false);
    const steps = await undoSteps(target);
    await run(s, PAGED_EDIT_PASTE_IN_PLACE);
    expect(await undoSteps(target)).toBe(steps + 1);
    expect(await texts(target)).toContain("From one to the other");
    expect(s.probe.selection).toHaveLength(1);
    const [pasted] = await target.elementGeometry(s.probe.selection);
    const [original] = await source.elementGeometry([frame]);
    expect(pasted!.bounds).toEqual(original!.bounds);

    // Nothing happened in the source, and its selection is its own.
    expect(await undoSteps(source)).toBe(before);
    await act(async () => {
      await target.undo();
    });
    expect(await texts(target)).not.toContain("From one to the other");
    await show("A");
    expect(s.probe.selection).toEqual([frame]);
    expect(await texts(s.live().client)).toContain("From one to the other");
  });

  test("a paste that waits for the clipboard lands in the document it was asked in", async () => {
    let answer!: () => void;
    const answered = new Promise<null>((done) => {
      answer = () => done(null);
    });
    const s = await mountFileShell({
      several: true,
      children: <Clipboard read={() => answered} />,
    });
    await s.open(s.b);
    await s.open(s.a);
    const a = s.live().client;
    let frame!: ElementId;
    await act(async () => {
      frame = await frameWithText(s, "Asked for in A");
      s.probe.select([frame]);
    });
    await settle();
    await run(s, PAGED_EDIT_COPY);
    const steps = await undoSteps(a);

    // The clipboard is slow, and the user goes to B meanwhile.
    let pasted!: Promise<unknown>;
    await act(async () => {
      pasted = s.registries.commands.invoke(PAGED_EDIT_PASTE_IN_PLACE);
    });
    await show("B");
    const b = s.live().client;
    const before = await undoSteps(b);
    await act(async () => {
      answer();
      await pasted;
    });
    await settle();
    expect(await undoSteps(a)).toBe(steps + 1);
    expect(await undoSteps(b)).toBe(before);
    expect(s.probe.selection).toEqual([]);
  });

  test("what a module keeps of a frame in the container comes along (engine ADR 1502)", async () => {
    const s = await mountFileShell({ several: true, children: <Clipboard /> });
    await s.open(s.b);
    await s.open(s.a);
    const path = "paged/media.paged.image/frames/cover.session.json";
    const bytes = [...new TextEncoder().encode('{"layers":3}')];
    const caller = "media.paged.image";
    await act(async () => {
      const { client } = s.live();
      const frame = await frameWithText(s, "A picture");
      await client.send({
        kind: "writePagedPart",
        payload: { path, bytes, caller },
      });
      const labelled = await client.mutate({
        op: "setPluginMetadata",
        args: {
          elementId: frame,
          key: `x-paged:${caller}`,
          value: '{"v":1,"data":{"session":"frames/cover.session.json"}}',
          caller,
        },
      });
      expect(labelled.kind).toBe("mutationApplied");
      s.probe.select([frame]);
    });
    await settle();
    await run(s, PAGED_EDIT_COPY);
    await show("B");
    const read = async () => {
      const reply = await s.live().client.send({
        kind: "readPagedPart",
        payload: { path },
      });
      if (reply.kind !== "pagedPartRead") throw new Error(reply.kind);
      return reply.payload.found ? reply.payload.bytes : null;
    };
    expect(await read()).toBeNull();
    await run(s, PAGED_EDIT_PASTE);
    expect(await read()).toEqual(bytes);
  });

  test("a copy outlives the document it was made in", async () => {
    const s = await mountFileShell({ several: true, children: <Clipboard /> });
    await s.open(s.b);
    await s.open(s.a);
    await act(async () => {
      const frame = await frameWithText(s, "Kept on the clipboard");
      s.probe.select([frame]);
    });
    await settle();
    await run(s, PAGED_EDIT_COPY);
    const sessions = documentSessionsOf(s.scope);
    await act(() => sessions.drop(sessions.snapshot().active.key));
    await settle();
    expect(
      [...document.querySelectorAll("[data-dl-document-tab]")].length,
    ).toBe(0);
    await run(s, PAGED_EDIT_PASTE);
    expect(await texts(s.live().client)).toContain("Kept on the clipboard");
  });
});
