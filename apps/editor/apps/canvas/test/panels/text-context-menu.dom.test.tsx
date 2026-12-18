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

// The text selection's context menu (the Direct Layout brief's 08.13), over
// the real engine: Shift+F10 on the selected headline opens the text menu;
// Explain formatting shows why its leading is 106 pt (a local value over
// Feature title's 112 pt); Show style visits the style and Back returns
// with all four words still selected. A customer's editor (a filler) has
// no Make text editable.

import { fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { Mutation, Role } from "@paged-media/client";
import type { ShellRegistries } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  CANVAS_CONTEXT_MENU_COMMAND,
  CANVAS_CONTEXT_MENU_KEYBINDINGS,
  CanvasContextMenuHost,
} from "../../src/commands/canvas-context-menu";
import {
  TEXT_COMMAND_IDS,
  buildTargetCommands,
  templateAuthorFeature,
} from "../../src/commands/target-commands";
import { XRayPanel } from "../../src/panels/review/xray-panel";
import { STYLES_PANELS } from "../../src/panels/styles/contributions";
import { apply, newestStory, type SceneBuilder } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

afterEach(unmountAll);

const STYLE = "ParagraphStyle/Feature title";
const HEADLINE = "Paper weights and folds";

interface Scene {
  storyId: string;
}

/** The headline in Feature title (leading 112 pt), with its own local
 *  leading of 106 pt, above a body paragraph. */
const scene: SceneBuilder<Scene> = async ({ client, handle }) => {
  const m = (mutation: unknown) => apply(client, mutation as Mutation);
  await m({
    op: "insertTextFrame",
    args: { pageId: handle.pageIds[0], bounds: [72, 72, 300, 400] },
  });
  const storyId = await newestStory(client);
  await m({
    op: "insertText",
    args: { storyId, offset: 0, text: `${HEADLINE}\nThe body text.` },
  });
  await m({
    op: "createParagraphStyle",
    args: { selfId: STYLE, name: "Feature title" },
  });
  await m({
    op: "set",
    args: {
      address: `style:paragraph/${STYLE}`,
      path: "characterLeading",
      value: { type: "length", value: 112 },
    },
  });
  await m({
    op: "applyStyle",
    args: { storyId, start: 0, end: 0, style: STYLE, scope: "paragraph" },
  });
  await m({
    op: "set",
    args: {
      address: `storyRange:${storyId}@0..${HEADLINE.length}`,
      path: "characterLeading",
      value: { type: "length", value: 106 },
    },
  });
  return { storyId };
};

/** X-Ray with the editor's context menu beside it, as the app has both. */
function XRayWithMenu() {
  return (
    <>
      <XRayPanel />
      <CanvasContextMenuHost />
    </>
  );
}

/** The registrations the app makes: the target commands, the context
 *  menu's command and keys, the role's rule for Make text editable, and
 *  X-Ray's show command (the shell derives one per panel). */
function registrations(role: Role) {
  return (r: ShellRegistries) => {
    for (const c of buildTargetCommands({
      report: () => {},
      clear: () => {},
      role: () => role,
      addressOf: (id) => `${id.kind}:${String(id.id)}`,
    }))
      r.commands.register(c);
    r.commands.register(CANVAS_CONTEXT_MENU_COMMAND);
    for (const k of CANVAS_CONTEXT_MENU_KEYBINDINGS) r.keybindings.register(k);
    r.commands.register({
      id: "paged.panel.show.paged.xray",
      title: "X-Ray",
      handler: () => {},
    });
    templateAuthorFeature(r.features, {
      get: () => role,
      subscribe: () => () => {},
    });
  };
}

type H = PanelHarness<Scene>;

const menu = () =>
  document.querySelector<HTMLElement>('[data-testid="canvas-context-menu"]');
const row = (command: string) =>
  document.querySelector<HTMLElement>(`[data-command="${command}"]`);

/** Shift+F10 on the editor: the context menu for the keyboard's target. */
async function openFromKeyboard(h: H) {
  await h.act(() => h.registries.commands.invoke("paged.edit.contextMenu"));
  await h.settle();
  expect(menu()).not.toBeNull();
}

const selected = (h: H) => {
  const sel = h.paged.contentSelection.contentSelection;
  return sel ? { storyId: sel.storyId, start: sel.start, end: sel.end } : null;
};

describe("the text selection's context menu", () => {
  test("DL-08.13 — the headline selected: Explain formatting shows its 106 pt leading over Feature title's 112 pt; back from the style, all four words are still selected; a customer's menu has no Make text editable", async () => {
    covers("command:paged.text.explainFormatting");
    const h = await mountPanel(XRayWithMenu, {
      id: "paged.xray",
      scene,
      registries: registrations("editor"),
    });
    h.registerPanel(STYLES_PANELS.styleOptions);
    const { storyId } = h.scene;
    await h.selectText(storyId, 0, HEADLINE.length);
    await h.settle();
    const words = { storyId, start: 0, end: HEADLINE.length };
    expect(selected(h)).toEqual(words);

    // The text menu: Explain formatting first, and Make text editable for
    // an editor, who may author the template.
    await openFromKeyboard(h);
    const explain = row(TEXT_COMMAND_IDS.explainFormatting)!;
    expect(explain.textContent).toBe("Explain formatting");
    expect(explain.getAttribute("data-disabled")).toBeNull();
    expect(row(TEXT_COMMAND_IDS.makeTextEditable)).not.toBeNull();
    expect(row("paged.object.delete")).toBeNull();

    await h.act(() => {
      fireEvent.click(explain);
    });
    expect(menu()).toBeNull();
    expect(h.invoked("paged.panel.show.paged.xray")).toHaveLength(1);

    // Its leading: the local 106 pt first, and the style value it
    // overrides, by the style's name.
    const leading = h.root.querySelector<HTMLElement>(
      '[data-xray-property="leading"]',
    )!;
    expect(leading.getAttribute("data-xray-value")).toBe("106 pt");
    expect(leading.getAttribute("data-xray-source")).not.toMatch(/^style:/);
    expect(leading.textContent).toContain("Feature title");
    expect(leading.textContent).toContain("112 pt");

    // The responsible style, and back: the same four words, nothing
    // written.
    const from = h.mark();
    await h.click(
      leading.querySelector('[data-xray-show-style="Feature title"]')!,
    );
    expect(h.dock().active).toBe(STYLES_PANELS.styleOptions.id);
    await h.click(h.root.querySelector("[data-xray-back]")!);
    expect(selected(h)).toEqual(words);
    expect(h.mutations(from)).toEqual([]);
    expect(h.root.querySelector("[data-xray-back]")).toBeNull();
  });

  test("DL-08.13 — a customer's editor (a filler) offers no Make text editable on the selected text; Explain formatting stays", async () => {
    covers("command:paged.template.makeTextEditable");
    const h = await mountPanel(XRayWithMenu, {
      id: "paged.xray",
      scene,
      role: "filler",
      registries: registrations("filler"),
    });
    await h.selectText(h.scene.storyId, 0, HEADLINE.length);
    await h.settle();
    await openFromKeyboard(h);
    expect(row(TEXT_COMMAND_IDS.explainFormatting)).not.toBeNull();
    expect(row(TEXT_COMMAND_IDS.makeTextEditable)).toBeNull();
    expect(
      h.registries.commands.offered?.(TEXT_COMMAND_IDS.makeTextEditable),
    ).toBe(false);
  });
});
