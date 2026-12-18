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

// The bar's contexts beside the selection's (editor ADR 1254, MC-g): a
// workspace's controls keep their own arrangement, which Customize offers
// beside the primary context's; and inside a module context whose strip
// came through the older group door (Word's Home group), that strip is the
// one text bar.

import { afterEach, describe, expect, test } from "bun:test";
import {
  createValueStore,
  useEditContextStack,
  useRegistries,
  useWorkflowMode,
} from "@paged-media/shell";
import {
  BAR_CONTEXT,
  barArrangementOf,
  ControlBar,
  modeContext,
} from "@paged-media/shell/control-bar-ui";
import { useEffect, useSyncExternalStore } from "react";

import { registerHostControls } from "../../src/control-bar/contributions";
import { richScene, type RichScene } from "../panels/fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "../panels/harness";

afterEach(unmountAll);

type H = PanelHarness<RichScene>;

const width = createValueStore(2400);

const seen = {
  setMode: (_: string) => {},
  stack: [] as readonly string[],
  editContexts: null as ReturnType<typeof useEditContextStack> | null,
};

function Bar() {
  const registries = useRegistries();
  useEffect(() => registerHostControls(registries), [registries]);
  const w = useSyncExternalStore(width.subscribe, width.get, width.get);
  const { setMode } = useWorkflowMode();
  const editContexts = useEditContextStack();
  useEffect(() => {
    seen.setMode = setMode;
    seen.stack = editContexts.stack.map((f) => f.type);
    seen.editContexts = editContexts;
  });
  return <ControlBar width={w} />;
}

async function mount(): Promise<H> {
  localStorage.clear();
  width.set(2400);
  return (await mountPanel(Bar, {
    id: "paged.test.contextBars",
    scene: richScene,
  })) as H;
}

const bar = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-paged-control-bar]")!;
const entries = (h: H) =>
  [...bar(h).querySelectorAll<HTMLElement>(":scope > [data-bar-entry]")].map(
    (e) => e.getAttribute("data-bar-entry")!,
  );
const contexts = (h: H) => bar(h).getAttribute("data-bar-contexts")!.split(" ");
const pop = (h: H) =>
  bar(h).querySelector<HTMLElement>("[data-customize-popover]")!;

async function press(h: H, el: Element | null) {
  expect(el).not.toBeNull();
  await h.click(el!);
}

const CONTENT = modeContext("content");
const content = (id: string) => `paged.layout.content.${id}`;

describe("Customize offers the workspace's arrangement beside the selection's", () => {
  test("in the Content workspace, Customize orders the workspace's groups in its own arrangement and leaves the document bar's as it was", async () => {
    const h = await mount();
    await h.act(() => {
      h.registries.modes.register({
        id: "content",
        title: "Content",
        icon: "ui-text",
        order: 20,
      } as never);
    });
    await h.act(() => seen.setMode("content"));
    await h.settle();
    expect(contexts(h)).toEqual([BAR_CONTEXT.document, CONTENT]);
    const before = entries(h);
    expect(before.indexOf(content("browse"))).toBeLessThan(
      before.indexOf(content("find")),
    );

    await press(h, bar(h).querySelector("[data-bar-customize]"));
    // The selection's context first, the workspace's beside it.
    const choices = [
      ...pop(h).querySelectorAll<HTMLElement>("[data-customize-choose]"),
    ];
    expect(choices.map((c) => c.getAttribute("data-customize-choose"))).toEqual(
      [BAR_CONTEXT.document, CONTENT],
    );
    expect(choices[1]!.textContent).toBe("Content workspace");
    expect(pop(h).getAttribute("data-customize-context")).toBe(
      BAR_CONTEXT.document,
    );
    // The document's rows are its own: no workspace group among them.
    const rows = () =>
      [...pop(h).querySelectorAll("[data-customize-entry]")].map((e) =>
        e.getAttribute("data-customize-entry"),
      );
    expect(rows().some((id) => id!.includes(".content."))).toBe(false);

    await press(h, choices[1]!);
    expect(pop(h).getAttribute("data-customize-context")).toBe(CONTENT);
    expect(rows()).toEqual([
      content("choose"),
      content("browse"),
      content("find"),
      content("manage"),
      content("navigation"),
      content("view"),
    ]);
    // Find before Browse: written for the workspace, not the document.
    await press(h, pop(h).querySelector(`[data-move-up="${content("find")}"]`));
    const kept = barArrangementOf(h.scope).get();
    expect(kept[CONTENT]?.order).toEqual([
      content("choose"),
      content("find"),
      content("browse"),
      content("manage"),
      content("navigation"),
      content("view"),
    ]);
    expect(kept[BAR_CONTEXT.document]).toBeUndefined();
    // The bar holds still while Customize is open; Done lets it follow.
    await press(h, pop(h).querySelector("[data-customize-done]"));
    const after = entries(h);
    expect(after.indexOf(content("find"))).toBeLessThan(
      after.indexOf(content("browse")),
    );
    // The document's own groups keep their places.
    const docOnly = (ids: string[]) =>
      ids.filter((id) => !id.includes(".content."));
    expect(docOnly(after)).toEqual(docOnly(before));

    // Design shows the document bar alone; back in Content, the order holds.
    await h.act(() => seen.setMode("design"));
    await h.settle();
    expect(entries(h).some((id) => id.includes(".content."))).toBe(false);
    await h.act(() => seen.setMode("content"));
    await h.settle();
    expect(entries(h)).toEqual(after);
  });
});

describe("a module's strip through the older door is the one text bar inside its context", () => {
  test("a caret inside a Word-like context shows the module's strip and not the host's text groups; a context without a strip keeps them", async () => {
    const h = await mount();
    const word = {
      type: "test.word",
      entry: "doubleClick" as const,
      label: "Word document",
      matches: () => false,
    };
    const deck = { ...word, type: "test.deck", label: "Deck" };
    await h.act(() => {
      h.registries.editContexts.register(word as never);
      h.registries.editContexts.register(deck as never);
      h.registries.controlBarGroups.register({
        id: "test.word.home",
        title: "Home",
        scope: { editContext: "test.word" },
        render: () => <span data-word-home="" />,
      } as never);
      // A control of the module's own, as Word's review and save groups.
      h.registries.controls.register({
        id: "test.word.save",
        label: "Save",
        contexts: ["test.word"],
        group: "test.word.save",
        type: "custom",
        render: () => <span data-word-save="" />,
      });
    });
    const textGroups = () =>
      entries(h).filter((id) =>
        /paged\.layout\.(paragraphStyle|font|sizeLeading|alignment)$/.test(id),
      );

    await h.act(() =>
      seen.editContexts!.enter(word as never, h.scene.textFrame),
    );
    await h.selectText(h.scene.storyId, 0, 5);
    await h.settle();
    expect(seen.stack).toContain("test.word");
    expect(contexts(h)[0]).toBe("test.word");
    expect(contexts(h)).not.toContain(BAR_CONTEXT.text);
    expect(entries(h)).toContain("test.word.home");
    expect(bar(h).querySelector("[data-word-home]")).not.toBeNull();
    expect(bar(h).querySelector("[data-word-save]")).not.toBeNull();
    expect(textGroups()).toEqual([]);

    await h.act(() => void seen.editContexts!.exitAll());
    await h.settle();
    await h.act(() =>
      seen.editContexts!.enter(deck as never, h.scene.textFrame),
    );
    await h.selectText(h.scene.storyId, 0, 5);
    await h.settle();
    expect(contexts(h).slice(0, 2)).toEqual(["test.deck", BAR_CONTEXT.text]);
    expect(textGroups().length).toBeGreaterThan(0);
  });
});
