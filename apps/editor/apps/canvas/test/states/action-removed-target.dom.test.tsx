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

// The Removed target state (Direct Layout §32) in the real shell over the
// real engine: a panel locked to Headline, a draft being typed into its
// Leading field, and Headline deleted by another route. The strip names
// the missing target, the panel's controls take no input and nothing
// reaches the engine, the typed text is kept to be copied, the page that
// held it can be shown, and Follow selection returns the panel to the
// canvas selection, where an edit lands on that object and nowhere else.
//
// The panel keeps showing its last story after the frame went (a panel's
// content does not vanish with its target), so the test proves that the
// lock, not the panel, stops the commit.

import { act, cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, useLayoutEffect, useState } from "react";

import {
  CanvasClient,
  type DocumentHandle,
  type ElementId,
  type Mutation,
} from "@paged-media/client";
import {
  createEditorScope,
  fieldDraftsOf,
  memoryStorage,
  PagedShell,
  PropertyField,
  setCockpitPageNavigator,
  setEditorStorage,
  useDocument,
  useOptionalPaged,
  useSelection,
  type ModeContribution,
  type PagedEditor,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import { editorObjectsOf } from "../../src/document/object-model";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "panel-canvas",
    order: 0,
    slots: { left: "paged.pages" },
  },
];

/** The length of each story's text, by story id. */
const STORY_LENGTH = new Map<string, number>();

/** Leading over the whole story of the one frame the panel targets; the
 *  last story stays on screen when the selection reads none. */
function LeadingPanel() {
  const { elementSelection, elementGeometry } = useSelection();
  const now =
    elementSelection.length === 1
      ? (elementGeometry[0]?.storyId ?? null)
      : null;
  const [last, setLast] = useState<string | null>(null);
  if (now !== null && now !== last) setLast(now);
  const story = now ?? last;
  const length = story === null ? undefined : STORY_LENGTH.get(story);
  if (story === null || length === undefined)
    return <p data-test-leading="none">No text</p>;
  return (
    <div data-test-leading={story}>
      <PropertyField
        path="characterLeading"
        label="Leading"
        targets={[`storyRange:${story}@0..${length}`]}
      />
    </div>
  );
}

function Capture({
  handle,
  onPaged,
}: {
  handle: DocumentHandle;
  onPaged(p: PagedEditor): void;
}) {
  const paged = useOptionalPaged();
  const { setHandle } = useDocument();
  useLayoutEffect(() => {
    setHandle(handle);
  }, [handle, setHandle]);
  useEffect(() => {
    if (!paged) return;
    editorObjectsOf(paged.scope).setEditor(paged as never);
    onPaged(paged);
  });
  return null;
}

afterEach(() => cleanup());

const settle = async () => {
  for (let i = 0; i < 6; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
};

async function apply(client: CanvasClient, m: Mutation): Promise<unknown> {
  const reply = (await client.mutate(m)) as {
    kind: string;
    payload: { createdId?: ElementId };
  };
  if (reply.kind !== "mutationApplied")
    throw new Error(`scene: ${JSON.stringify(reply).slice(0, 200)}`);
  return reply.payload.createdId;
}

async function textFrame(
  client: CanvasClient,
  pageId: string,
  bounds: [number, number, number, number],
  name: string,
  text: string,
  leading: number,
) {
  const id = (await apply(client, {
    op: "insertTextFrame",
    args: { pageId, bounds },
  } as Mutation)) as ElementId;
  const [geometry] = await client.elementGeometry([id]);
  const storyId = geometry!.storyId!;
  await apply(client, {
    op: "insertText",
    args: { storyId, offset: 0, text },
  } as Mutation);
  await apply(client, {
    op: "setElementProperty",
    args: {
      elementId: id,
      path: "itemName",
      value: { type: "text", value: name },
    },
  } as Mutation);
  const range = `storyRange:${storyId}@0..${text.length}`;
  await apply(client, {
    op: "set",
    args: {
      address: range,
      path: "characterLeading",
      value: { type: "length", value: leading },
    },
  } as Mutation);
  STORY_LENGTH.set(storyId, text.length);
  return { id, storyId, range };
}

async function mount() {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const handle = await client.newBlankDocument(612, 792);
  const pageId = handle.pageIds[0]!;
  const headline = await textFrame(
    client,
    pageId,
    [72, 72, 160, 540],
    "Headline",
    "The shape of paper",
    106,
  );
  const paperFold = await textFrame(
    client,
    pageId,
    [200, 72, 400, 540],
    "Paper fold",
    "Paper fold",
    14,
  );
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  const shown: number[][] = [];
  setCockpitPageNavigator(scope, (pages) => void shown.push(pages));
  let paged: PagedEditor | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <PagedShell
        client={client}
        scope={scope}
        ownsPage={false}
        guardUnload={false}
        panels={[
          {
            id: "paged.paragraph",
            title: "Paragraph",
            component: LeadingPanel,
          },
          {
            id: "paged.swatches",
            title: "Swatches",
            component: () => <p>Swatches</p>,
          },
        ]}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        initialMode="design"
        canvasComponent={() => <div data-test-canvas />}
        objectModel={editorObjectsOf(scope).model}
        directLayout={{ preview: true, url: true }}
      >
        <Capture handle={handle} onPaged={(p) => void (paged = p)} />
      </PagedShell>,
    );
  });
  await settle();
  const root = view.container;
  const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
    root.querySelector<T>(selector);
  const get = async (address: string, path: string) => {
    const reply = (await client.send({
      kind: "requestGet",
      payload: { address, path },
    } as never)) as { payload: { value: unknown } };
    return reply.payload.value;
  };
  const user = userEvent.setup({ pointerEventsCheck: 0 });
  return {
    root,
    q,
    client,
    engine,
    scope,
    headline,
    paperFold,
    shown,
    user,
    get,
    paged: () => paged!,
    undoLen: async () => (await client.undoLog(0)).undoLen,
    /** Mutations the client posted since `from` (an index into the log). */
    mutationsSince: (from: number) =>
      engine.sent.slice(from).filter((m) => m.kind === "mutate"),
    async select(...ids: ElementId[]) {
      const geometry = ids.length ? await client.elementGeometry(ids) : [];
      await act(async () => {
        paged!.selection.setElementSelection(ids);
        paged!.selection.setElementGeometry(geometry);
      });
      await settle();
    },
    async menu(item: string) {
      const group = q('[data-dl-group="right.paragraph"]')!;
      const trigger = group.querySelector<HTMLElement>("[data-dl-group-more]")!;
      await act(async () => {
        trigger.focus();
      });
      await user.keyboard("{Enter}");
      await settle();
      const row = document.querySelector<HTMLElement>(item);
      if (!row) throw new Error(`menu: no ${item}`);
      await user.click(row);
      await settle();
    },
    leadingInput: () =>
      q<HTMLInputElement>(
        '[data-dl-content][data-dl-id="paged.paragraph"] [data-property-field="characterLeading"] input',
      ),
  };
}

const len = (value: number | null) => ({ type: "length", value });

describe("Removed target", () => {
  test("DL-S-removed-target — Headline is deleted while its Leading draft is typed: the strip names it, the panel takes no input and writes nothing, keeps a copy and shows its page; Follow selection edits Paper fold only", async () => {
    covers("panel:paged.paragraph");
    const h = await mount();
    await h.select(h.headline.id);
    await h.menu("[data-dl-lock-to-object]");
    // A draft of 99 pt for Headline, being typed.
    const input = h.leadingInput()!;
    await h.user.click(input);
    await h.user.clear(input);
    await h.user.type(input, "99");
    expect(document.activeElement).toBe(input);
    const key = input
      .closest("[data-draft-key]")!
      .getAttribute("data-draft-key")!;
    expect(fieldDraftsOf(h.scope).get(key)?.text).toBe("99");
    const before = await h.undoLen();

    // Headline goes, by another route.
    await act(async () => {
      await apply(h.client, {
        op: "deleteFrame",
        args: { frameId: h.headline.id.id },
      } as Mutation);
    });
    await settle();
    const removedAt = h.engine.sent.length;
    const undoAfterDelete = await h.undoLen();
    expect(undoAfterDelete).toBe(before + 1);

    // The strip names the missing target.
    const strip = h.q("[data-dl-lock-strip]")!;
    expect(strip.getAttribute("data-dl-lock-strip")).toBe("removed");
    expect(strip.textContent).toContain("Target removed: Headline");
    expect(strip.textContent).toContain(
      "Headline is no longer in the document. Your unfinished edit is kept.",
    );
    // The panel's field is still on screen, but takes no input: its
    // controls are disabled and the focus moved to the strip's way on.
    const content = h.q("[data-dl-lock-content]")!;
    expect(content.getAttribute("data-dl-lock-content")).toBe("removed");
    expect((content as HTMLFieldSetElement).disabled).toBe(true);
    expect(content.hasAttribute("inert")).toBe(true);
    const stale = h.leadingInput()!;
    expect(content.contains(stale)).toBe(true);
    expect(document.activeElement).toBe(h.q("[data-dl-lock-follow]"));
    expect(
      h.q("[data-dl-lock-follow]")!.getAttribute("aria-describedby"),
    ).not.toBeNull();
    // A click does not put the caret in it, and nothing is sent.
    const follow = h.q("[data-dl-lock-follow]")!;
    await h.user.click(stale);
    await settle();
    expect(document.activeElement).toBe(follow);
    // The unsent edit stays Headline's draft, never sent.
    expect(fieldDraftsOf(h.scope).get(key)?.text).toBe("99");
    expect(h.mutationsSince(removedAt)).toEqual([]);
    expect(await h.undoLen()).toBe(undoAfterDelete);
    // Never another target in its place.
    expect(await h.get(h.paperFold.range, "characterLeading")).toEqual(len(14));

    // A copy of the unfinished edit is kept.
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (t: string) => void copied.push(t) },
      configurable: true,
    });
    await h.user.click(h.q("[data-dl-lock-copy]")!);
    expect(copied).toEqual(["99"]);
    // The page that held it can be shown.
    const show = h.q("[data-dl-lock-show-page]")!;
    expect(show.textContent).toBe("Show page 1");
    await h.user.click(show);
    expect(h.shown).toEqual([[0]]);
    expect(h.mutationsSince(removedAt)).toEqual([]);

    // Return: Follow selection. The panel reads Paper fold, takes input
    // again, and an edit lands there and nowhere else.
    await h.user.click(h.q("[data-dl-lock-follow]")!);
    await settle();
    expect(h.q("[data-dl-lock-strip]")).toBeNull();
    const back = h.q("[data-dl-lock-content]") as HTMLFieldSetElement;
    expect(back.disabled).toBe(false);
    expect(back.hasAttribute("inert")).toBe(false);
    await h.select(h.paperFold.id);
    const live = h.leadingInput()!;
    expect(live.value).toBe("14 pt");
    await h.user.click(live);
    await h.user.clear(live);
    await h.user.type(live, "16{Enter}");
    await settle();
    expect(await h.get(h.paperFold.range, "characterLeading")).toEqual(len(16));
    expect(await h.undoLen()).toBe(undoAfterDelete + 1);
    // The deleted frame comes back with one undo of its own; nothing
    // was written to it meanwhile.
    await act(async () => {
      await h.client.undo();
      await h.client.undo();
    });
    await settle();
    expect(await h.get(h.headline.range, "characterLeading")).toEqual(len(106));
  });

  test("a target removed with no draft: the strip says nothing here changes until the panel follows the selection", async () => {
    const h = await mount();
    await h.select(h.headline.id);
    await h.menu("[data-dl-lock-to-object]");
    await act(async () => {
      await apply(h.client, {
        op: "deleteFrame",
        args: { frameId: h.headline.id.id },
      } as Mutation);
    });
    await settle();
    const strip = h.q("[data-dl-lock-strip]")!;
    expect(strip.textContent).toContain("Target removed: Headline");
    expect(strip.textContent).toContain(
      "Nothing here changes until you follow the selection.",
    );
    expect(h.q("[data-dl-lock-copy]")).toBeNull();
    expect(h.q("[data-dl-lock-follow]")).not.toBeNull();
  });
});
