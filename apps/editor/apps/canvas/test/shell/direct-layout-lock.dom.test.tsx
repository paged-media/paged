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

// Lock to this object (the brief's 07.03; editor ADR 1251): the whole
// PagedShell, flagged to the Direct Layout body, over the real engine. A
// panel locked to Headline keeps editing Headline while the canvas selects
// Paper fold: a draft typed there stays with Headline, Follow selection
// waits until it is applied or discarded, only Headline receives the
// value, the panel stays open, and following again shows the selection.
// When the locked object goes, the panel says so, keeps the draft and
// offers to copy it; it never edits another object in its place.
//
// The panel under test is Paragraph's group member, a Leading field of
// the shell's own PropertyField over the whole story of the frame the
// panel targets (`characterLeading`, the engine's leading). Paper fold is
// a text frame here, not the brief's image frame, so that a value sent to
// the wrong object would land somewhere the test can read.

import { act, cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, useLayoutEffect } from "react";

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
  setEditorStorage,
  useDocument,
  useOptionalPaged,
  useSelection,
  type ModeContribution,
  type PagedEditor,
} from "@paged-media/shell";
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

/** The length of each story's text, by story id (the scene fills it). */
const STORY_LENGTH = new Map<string, number>();

/** Leading over the whole story of the one frame the panel targets. */
function LeadingPanel() {
  const { elementSelection, elementGeometry } = useSelection();
  const story =
    elementSelection.length === 1
      ? (elementGeometry[0]?.storyId ?? null)
      : null;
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

/** Hands the test the editor, seeds the document the client opened
 *  before the mount (the app's loader does that), and gives the object
 *  model (what a PropertyField reads and writes through) this mount's
 *  editor, as the app does on every render. */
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
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

async function created(client: CanvasClient, m: Mutation): Promise<ElementId> {
  const reply = (await client.mutate(m)) as {
    kind: string;
    payload: { createdId?: ElementId };
  };
  if (reply.kind !== "mutationApplied" || !reply.payload.createdId)
    throw new Error(`scene: ${JSON.stringify(reply).slice(0, 200)}`);
  return reply.payload.createdId;
}

async function apply(client: CanvasClient, m: Mutation): Promise<void> {
  const reply = (await client.mutate(m)) as { kind: string };
  if (reply.kind !== "mutationApplied")
    throw new Error(`scene: ${JSON.stringify(reply).slice(0, 200)}`);
}

/** A named text frame holding `text`, its leading `leading` pt. */
async function textFrame(
  client: CanvasClient,
  pageId: string,
  bounds: [number, number, number, number],
  name: string,
  text: string,
  leading: number,
) {
  const id = await created(client, {
    op: "insertTextFrame",
    args: { pageId, bounds },
  } as Mutation);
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
  await apply(client, {
    op: "set",
    args: {
      address: `storyRange:${storyId}@0..${text.length}`,
      path: "characterLeading",
      value: { type: "length", value: leading },
    },
  } as Mutation);
  STORY_LENGTH.set(storyId, text.length);
  return { id, storyId, range: `storyRange:${storyId}@0..${text.length}` };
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
        <Capture
          handle={handle}
          onPaged={(p) => {
            paged = p;
          }}
        />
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
  return {
    root,
    q,
    client,
    scope,
    headline,
    paperFold,
    paged: () => paged!,
    // A closing Radix menu leaves `pointer-events: none` on the body for a
    // frame; happy-dom never runs that frame.
    user: userEvent.setup({ pointerEventsCheck: 0 }),
    get,
    undoLen: async () => (await client.undoLog(0)).undoLen,
    /** Select page items, the way a canvas click does. */
    async select(...ids: ElementId[]) {
      const geometry = ids.length ? await client.elementGeometry(ids) : [];
      await act(async () => {
        paged!.selection.setElementSelection(ids);
        paged!.selection.setElementGeometry(geometry);
      });
      await settle();
    },
    /** Open the Paragraph group's ⋯ menu and choose an item. */
    async menu(item: string) {
      const group = q('[data-dl-group="right.paragraph"]')!;
      const trigger = group.querySelector<HTMLElement>("[data-dl-group-more]")!;
      await act(async () => {
        trigger.focus();
      });
      await this.user.keyboard("{Enter}");
      await settle();
      const row = document.querySelector<HTMLElement>(item);
      if (!row) throw new Error(`menu: no ${item}`);
      await this.user.click(row);
      await settle();
    },
    leadingInput: () =>
      q<HTMLInputElement>(
        '[data-dl-content][data-dl-id="paged.paragraph"] [data-property-field="characterLeading"] input',
      ),
    tab: () => q('[role="tab"][data-dl-id="paged.paragraph"]'),
  };
}

const len = (value: number | null) => ({ type: "length", value });

describe("Lock to this object (07.03)", () => {
  test("DL-07.03 — a draft of 108 pt typed on Headline stays with it while Paper fold is selected; Apply sends it to Headline only, the panel stays open and follows the selection again", async () => {
    const h = await mount();
    await h.select(h.headline.id);
    expect(h.leadingInput()?.value).toBe("106 pt");

    // Lock the panel to Headline: no document change.
    const before = await h.undoLen();
    await h.menu("[data-dl-lock-to-object]");
    expect(h.q("[data-dl-lock-strip]")?.textContent).toContain(
      "Locked to Headline",
    );
    expect(h.q("[data-dl-lock-strip]")?.textContent).toContain(
      "Text frame · Page 1",
    );
    expect(
      h
        .tab()
        ?.querySelector("[data-dl-lock-glyph] svg")
        ?.getAttribute("aria-label"),
    ).toBe("Locked to Headline");
    expect(await h.undoLen()).toBe(before);

    // Type 108 pt; before committing, the canvas selects Paper fold.
    const input = h.leadingInput()!;
    await h.user.click(input);
    await h.user.clear(input);
    await h.user.type(input, "108");
    await settle();
    expect(document.activeElement).toBe(input);
    await h.select(h.paperFold.id);

    // The panel still edits Headline, with the draft; following waits.
    expect(h.leadingInput()).toBe(input);
    expect(input.value).toBe("108");
    expect(document.activeElement).toBe(input);
    const strip = h.q("[data-dl-lock-strip]")!;
    expect(strip.getAttribute("data-dl-lock-strip")).toBe("held");
    expect(strip.textContent).toContain(
      "Apply this change to Headline or discard it before following Paper fold.",
    );
    const follow = h.q<HTMLButtonElement>("[data-dl-lock-follow]")!;
    expect(follow.disabled).toBe(true);
    // Nothing is written yet.
    expect(await h.get(h.headline.range, "characterLeading")).toEqual(len(106));
    expect(await h.undoLen()).toBe(before);

    // Apply: one undo step, on Headline only.
    await h.user.click(h.q("[data-dl-lock-apply]")!);
    await settle();
    expect(await h.get(h.headline.range, "characterLeading")).toEqual(len(108));
    expect(await h.get(h.paperFold.range, "characterLeading")).toEqual(len(14));
    expect(await h.undoLen()).toBe(before + 1);
    expect(
      fieldDraftsOf(h.scope).get(
        h
          .leadingInput()!
          .closest("[data-draft-key]")!
          .getAttribute("data-draft-key")!,
      ),
    ).toBeNull();
    // The focus moves to the next step, Follow selection.
    expect(h.q<HTMLButtonElement>("[data-dl-lock-follow]")?.disabled).toBe(
      false,
    );
    expect(document.activeElement).toBe(h.q("[data-dl-lock-follow]"));

    // Follow selection: the lock goes, the panel stays open and shows
    // Paper fold; the focus is on the panel's tab; no document change.
    await h.user.click(h.q("[data-dl-lock-follow]")!);
    await settle();
    expect(h.q("[data-dl-lock-strip]")).toBeNull();
    expect(h.tab()?.querySelector("[data-dl-lock-glyph]")).toBeNull();
    expect(h.tab()?.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(h.tab());
    expect(
      h
        .q('[data-dl-id="paged.paragraph"] [data-test-leading]')
        ?.getAttribute("data-test-leading"),
    ).toBe(h.paperFold.storyId);
    expect(h.leadingInput()?.value).toBe("14 pt");
    expect(await h.get(h.headline.range, "characterLeading")).toEqual(len(108));
    expect(await h.undoLen()).toBe(before + 1);
    // The document's Undo takes back the one edit, on Headline.
    await act(async () => {
      await h.client.undo();
    });
    await settle();
    expect(await h.get(h.headline.range, "characterLeading")).toEqual(len(106));
  });

  test("Discard drops the draft and writes nothing; Locate target selects the target", async () => {
    const h = await mount();
    await h.select(h.headline.id);
    await h.menu("[data-dl-lock-to-object]");
    const before = await h.undoLen();
    const input = h.leadingInput()!;
    await h.user.click(input);
    await h.user.clear(input);
    await h.user.type(input, "120");
    await h.select(h.paperFold.id);
    await h.user.click(h.q("[data-dl-lock-discard]")!);
    await settle();
    expect(h.leadingInput()?.value).toBe("106 pt");
    expect(await h.get(h.headline.range, "characterLeading")).toEqual(len(106));
    expect(await h.get(h.paperFold.range, "characterLeading")).toEqual(len(14));
    expect(await h.undoLen()).toBe(before);
    expect(document.activeElement).toBe(h.q("[data-dl-lock-follow]"));
    // Locate target selects Headline on the canvas; the lock stays.
    await h.user.click(h.q("[data-dl-lock-locate]")!);
    await settle();
    expect(h.paged().selection.elementSelection).toEqual([h.headline.id]);
    expect(h.q("[data-dl-lock-strip]")).not.toBeNull();
    // Follow selection from the ⋯ menu releases it.
    await h.menu("[data-dl-follow-selection]");
    expect(h.q("[data-dl-lock-strip]")).toBeNull();
  });

  test("Target removed: the panel says so, keeps the draft, offers to copy it and edits nothing else", async () => {
    const h = await mount();
    await h.select(h.headline.id);
    await h.menu("[data-dl-lock-to-object]");
    const input = h.leadingInput()!;
    await h.user.click(input);
    await h.user.clear(input);
    await h.user.type(input, "99");
    const key = input
      .closest("[data-draft-key]")!
      .getAttribute("data-draft-key")!;
    await h.select(h.paperFold.id);
    // Headline goes (another route deletes it).
    await act(async () => {
      await apply(h.client, {
        op: "deleteFrame",
        args: { frameId: h.headline.id.id },
      } as Mutation);
    });
    await settle();
    const strip = h.q("[data-dl-lock-strip]")!;
    expect(strip.getAttribute("data-dl-lock-strip")).toBe("removed");
    expect(strip.textContent).toContain("Target removed");
    expect(strip.textContent).toContain(
      "Headline is no longer in the document.",
    );
    // The panel targets nothing: Paper fold is not edited in its place.
    expect(
      h
        .q('[data-dl-id="paged.paragraph"] [data-test-leading]')
        ?.getAttribute("data-test-leading"),
    ).toBe("none");
    expect(fieldDraftsOf(h.scope).get(key)?.text).toBe("99");
    const copied: string[] = [];
    const clipboard = { writeText: async (t: string) => void copied.push(t) };
    Object.defineProperty(navigator, "clipboard", {
      value: clipboard,
      configurable: true,
    });
    await h.user.click(h.q("[data-dl-lock-copy]")!);
    expect(copied).toEqual(["99"]);
    expect(await h.get(h.paperFold.range, "characterLeading")).toEqual(len(14));
    // Follow selection is open: the panel shows Paper fold again.
    expect(h.q<HTMLButtonElement>("[data-dl-lock-follow]")?.disabled).toBe(
      false,
    );
    await h.user.click(h.q("[data-dl-lock-follow]")!);
    await settle();
    expect(h.leadingInput()?.value).toBe("14 pt");
  });

  test("Lock to this object needs one selected object; a lock belongs to its document", async () => {
    const h = await mount();
    const group = h.q('[data-dl-group="right.paragraph"]')!;
    const trigger = group.querySelector<HTMLElement>("[data-dl-group-more]")!;
    await act(async () => {
      trigger.focus();
    });
    await h.user.keyboard("{Enter}");
    await settle();
    expect(
      document
        .querySelector("[data-dl-lock-to-object]")
        ?.getAttribute("data-disabled"),
    ).not.toBeNull();
    await h.user.keyboard("{Escape}");
    await settle();
    await h.select(h.headline.id);
    await h.menu("[data-dl-lock-to-object]");
    expect(h.q("[data-dl-lock-strip]")).not.toBeNull();
    // Another document: the lock does not apply there.
    const next = await h.client.newBlankDocument(612, 792);
    await act(async () => {
      h.paged().document.setHandle(next);
    });
    await settle();
    expect(h.q("[data-dl-lock-strip]")).toBeNull();
  });
});
