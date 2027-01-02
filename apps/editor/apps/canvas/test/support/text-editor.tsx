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

// A story with a live caret, for the text editor's DOM specs: PagedShell over
// the real engine, `useTextEditing` and its input surface, and the events a
// browser delivers for a key, a commit or a composition.

import { act, render } from "@testing-library/react";
import { expect } from "bun:test";
import { useEffect, useRef } from "react";

import {
  CanvasClient,
  type ContentSelection,
  type DocumentHandle,
} from "@paged-media/client";
import {
  useContentSelection,
  useEditorScope,
  useEscapeArbiter,
  useRegistries,
  useTool,
  type EditorScope,
  type EscapeArbiter,
  type ShellRegistries,
  type ToolContextValue,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { TextInputSurface } from "../../src/ui/TextInputSurface";
import { useTextEditing } from "../../src/ui/useTextEditing";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";
import { textScene } from "../panels/fixtures";
import { TestShell } from "./test-shell";

export interface Probe {
  registries: ShellRegistries;
  setSelection(sel: ContentSelection | null): void;
  selection(): ContentSelection | null;
  tool(): ToolContextValue;
  arbiter: EscapeArbiter;
  scope: EditorScope;
}

function Integration({
  client,
  onProbe,
}: {
  client: CanvasClient;
  onProbe(p: Probe): void;
}) {
  const registries = useRegistries();
  const arbiter = useEscapeArbiter();
  const scope = useEditorScope();
  const tool = useTool();
  const toolRef = useRef(tool);
  useEffect(() => {
    toolRef.current = tool;
  });
  const {
    contentSelection,
    setContentSelection,
    contentSelectionRef,
    setTypingStyle,
  } = useContentSelection();
  useTextEditing({
    client,
    selection: contentSelection,
    currentSelection: () => contentSelectionRef.current,
    setSelection: setContentSelection,
    holdTypingStyle: setTypingStyle,
  });
  useEffect(() => {
    onProbe({
      registries,
      setSelection: setContentSelection,
      selection: () => contentSelectionRef.current,
      tool: () => toolRef.current,
      arbiter,
      scope,
    });
  }, [
    registries,
    setContentSelection,
    contentSelectionRef,
    onProbe,
    arbiter,
    scope,
  ]);
  return null;
}

export async function mountTextEditor() {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const handle: DocumentHandle = await client.newBlankDocument(612, 792);
  const scene = await textScene({ client, handle });
  let probe: Probe | null = null;
  await act(async () => {
    render(
      <TestShell
        client={client}
        panels={[{ id: "test.left", title: "Left", component: () => null }]}
        tools={BUILT_IN_TOOLS}
        modes={[
          {
            id: "design",
            title: "Design",
            icon: "mode-design",
            order: 0,
            slots: { left: "test.left" },
          },
        ]}
        canvasComponent={() => (
          <TextInputSurface
            camera={{ scale: 1, tx: 0, ty: 0 }}
            pageIds={handle.pageIds}
            pageRects={[{ x: 0, y: 0, w: 612, h: 792 }]}
          />
        )}
      >
        <Integration client={client} onProbe={(p) => (probe = p)} />
      </TestShell>,
    );
  });
  const settle = async () => {
    for (let i = 0; i < 8; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  };
  await settle();
  if (!probe) throw new Error("the integration did not mount");
  const p: Probe = probe;
  const surface = () =>
    document.querySelector<HTMLTextAreaElement>(
      'textarea[data-canvas-surface="text"]',
    )!;
  const story = async (): Promise<string> => {
    const reply = await client.send({
      kind: "requestStoryContent",
      payload: { storyId: scene.storyId },
    });
    if (reply.kind !== "storyContentResult" || !reply.payload.content) {
      throw new Error("no story content");
    }
    return reply.payload.content.paragraphs
      .map((para) => para.runs.map((r) => r.text).join(""))
      .join("\n");
  };
  /** Wait until the story reads `want` (the edits go through the worker). */
  const storyIs = async (want: string) => {
    for (let i = 0; i < 40 && (await story()) !== want; i++) await settle();
    expect(await story()).toBe(want);
  };
  const caretAt = async (offset: number) => {
    await act(async () =>
      p.setSelection({
        storyId: scene.storyId,
        start: offset,
        end: offset,
        affinity: false,
      }),
    );
    await settle();
  };
  const dispatch = async (target: EventTarget, event: Event) => {
    await act(async () => {
      target.dispatchEvent(event);
    });
    await settle();
  };
  return {
    client,
    scene,
    probe: p,
    scope: p.scope,
    surface,
    story,
    storyIs,
    caretAt,
    dispatch,
    settle,
  };
}

export const typed = (inputType: string, data: string | null) =>
  new InputEvent("beforeinput", {
    inputType,
    data,
    bubbles: true,
    cancelable: true,
  });

/** A composition event: happy-dom has no CompositionEvent, so the data
 *  rides on a plain event, which is all the handlers read. */
export function composition(type: string, data: string): Event {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, "data", { value: data });
  return event;
}

export const keydown = (init: KeyboardEventInit & { keyCode?: number }) => {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  if (init.keyCode !== undefined) {
    Object.defineProperty(event, "keyCode", { value: init.keyCode });
  }
  return event;
};
