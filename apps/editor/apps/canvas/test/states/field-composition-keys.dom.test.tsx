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

// The Composition state of the Direct Layout brief's ch32 matrix beyond a
// field: while an input method composes, a document command's shortcut,
// the editor's own key listeners and the command palette leave its keys
// alone, and act on them again once it has ended. The fields' side is in
// field-entry.dom.test.tsx.

import { act, fireEvent } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, test } from "bun:test";
import {
  CommandPalette,
  notifyPalette,
  useEditorKeys,
} from "@paged-media/shell";

import { textScene } from "../panels/fixtures";
import { mountPanel, unmountAll } from "../panels/harness";

afterEach(unmountAll);

/** A key of an input method's composition, as browsers report it. */
const composingKey = (el: Element, init: KeyboardEventInit) => {
  act(() => {
    fireEvent.keyDown(el, { ...init, isComposing: true });
  });
  act(() => {
    fireEvent.keyDown(el, { ...init, keyCode: 229 });
  });
};

describe("Composition (ch32)", () => {
  test("DL-S-composition — a document command's shortcut and the editor's key listeners wait until a composition ends; the palette runs nothing on its Enter", async () => {
    const ran: string[] = [];
    const heard: string[] = [];
    function Surfaces() {
      const keys = useEditorKeys();
      // A listener on the editor's keyboard, as a module's tool has one.
      useEffect(
        () => keys.listen("keydown", (e) => void heard.push(e.key)),
        [keys],
      );
      return <CommandPalette />;
    }
    const h = await mountPanel(Surfaces, {
      id: "test.composition-keys",
      scene: textScene,
      registries: (r) => {
        r.commands.register({
          id: "test.hyphenate",
          title: "Hyphenate story",
          category: "Type",
          handler: () => void ran.push("test.hyphenate"),
        });
        r.keybindings.register({ key: "h", command: "test.hyphenate" });
      },
    });

    // A document command's shortcut, typed on the page: a composing "h"
    // is the input method's; the same key after it ends runs the command.
    act(() => {
      fireEvent.keyDown(document.body, { key: "h", isComposing: true });
      fireEvent.keyDown(document.body, { key: "h", keyCode: 229 });
      fireEvent.keyDown(document.body, { key: "Process" });
    });
    await h.settle();
    expect(ran).toEqual([]);
    expect(heard).toEqual([]);
    act(() => {
      fireEvent.keyDown(document.body, { key: "h" });
    });
    await h.settle();
    expect(ran).toEqual(["test.hyphenate"]);
    expect(heard).toEqual(["h"]);

    // The palette: Enter inside a composition completes it and runs
    // nothing; once it has ended, Enter runs the chosen command.
    await act(async () => {
      notifyPalette(h.scope, "open");
    });
    await h.settle();
    const query =
      document.body.querySelector<HTMLInputElement>("[cmdk-input]")!;
    act(() => {
      fireEvent.change(query, { target: { value: "Hyphenate story" } });
    });
    await h.settle();
    act(() => {
      fireEvent.compositionStart(query);
    });
    composingKey(query, { key: "Enter" });
    act(() => {
      fireEvent.compositionEnd(query);
    });
    expect(ran).toEqual(["test.hyphenate"]);
    expect(document.body.querySelector("[cmdk-input]")).not.toBe(null);
    // The palette's settle window after a composition ends.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
    act(() => {
      fireEvent.keyDown(query, { key: "Enter" });
    });
    await h.settle();
    expect(ran).toEqual(["test.hyphenate", "test.hyphenate"]);
  });
});
