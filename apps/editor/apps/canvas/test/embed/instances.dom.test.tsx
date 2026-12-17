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

// Two editors on one page and an input method (the brief's R10 and embed
// rule 5; editor ADR 1253): a composition finishes in the field it began
// in, Enter while composing (or the Enter that ends a composition) runs no
// command, command search keeps the keyboard in the editor it opened in,
// shortcuts reach only the editor they were typed in, and Escape that
// closes the editor's own panel leaves the host's dialog open.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { notifyPalette } from "@paged-media/shell";

import { mountShell, settle } from "./shell-fixture";
import { disposeClients } from "./template-fixture";

afterEach(() => {
  cleanup();
  disposeClients();
});

/** An editor with a field to type into, a command bound to Enter and one
 *  bound to a shortcut, and a record of what ran in it. */
async function instance(name: string, container?: HTMLElement) {
  const m = await mountShell([], {
    children: <input data-test-field={name} />,
    ...(container ? { container } : {}),
  });
  const ran: string[] = [];
  m.registries.commands.observe((e) => {
    if (e.phase === "started") ran.push(e.invocation.id);
  });
  await act(async () => {
    m.registries.commands.register({
      id: `test.${name}.enter`,
      title: `Stray ${name}`,
      handler: () => {},
    });
    m.registries.keybindings.register({
      key: "enter",
      command: `test.${name}.enter`,
    });
  });
  await settle();
  const field = m.root.querySelector<HTMLInputElement>(
    `[data-test-field="${name}"]`,
  )!;
  return { ...m, ran, field };
}

const key = (
  target: EventTarget,
  init: KeyboardEventInit & { keyCode?: number },
) =>
  act(async () => {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    if (init.keyCode !== undefined)
      Object.defineProperty(event, "keyCode", { value: init.keyCode });
    target.dispatchEvent(event);
  });

/** A composition in `field`: start, update, the composing Enter, end. */
async function compose(field: HTMLInputElement, text: string) {
  await act(async () => {
    field.focus();
    field.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
    );
    field.dispatchEvent(
      new CompositionEvent("compositionupdate", { bubbles: true, data: text }),
    );
  });
  // Enter chooses the candidate: the input method's key, not the editor's.
  await key(field, { key: "Enter", isComposing: true, keyCode: 229 });
  await act(async () => {
    field.value = text;
    field.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true, data: text }),
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // Safari's keydown after the composition ended, still keyCode 229.
  await key(field, { key: "Enter", isComposing: false, keyCode: 229 });
}

describe("two editors and an input method (R10)", () => {
  test("DL-R10 — a composition finishes in its own field, Enter runs no stray command, search keeps focus in its editor, and shortcuts reach only the editor they were typed in", async () => {
    const a = await instance("a");
    const b = await instance("b");

    // A formula or complex-script text composed in A's field.
    await compose(a.field, "مرحبا = ∑x");
    expect(a.field.value).toBe("مرحبا = ∑x");
    expect(b.field.value).toBe("");
    expect(document.activeElement).toBe(a.field);
    // No Enter-bound command ran, in either editor.
    expect(a.ran).toEqual([]);
    expect(b.ran).toEqual([]);
    // The same Enter after the composition is the editor's again: the
    // binding is live, only the input method's keys were kept from it.
    await key(a.field, { key: "Enter" });
    expect(a.ran).toEqual(["test.a.enter"]);
    expect(b.ran).toEqual([]);

    // Command search in A: it opens in A, and the keyboard stays there.
    await key(a.root.querySelector("[data-test-canvas]")!, {
      key: "k",
      metaKey: true,
    });
    await settle();
    expect(a.ran).toEqual(["test.a.enter", "paged.palette.toggle"]);
    expect(b.ran).toEqual([]);
    const searchA = a.root.querySelector<HTMLInputElement>("[cmdk-input]");
    expect(searchA).not.toBeNull();
    expect(b.root.querySelector("[cmdk-input]")).toBeNull();
    expect(a.root.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(searchA);
    // A composition in the search field: its Enter runs nothing.
    await act(async () => {
      searchA!.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
      );
      fireEvent.change(searchA!, { target: { value: "かな" } });
    });
    await key(searchA!, { key: "Enter", isComposing: true, keyCode: 229 });
    await settle();
    expect(a.ran).toEqual(["test.a.enter", "paged.palette.toggle"]);
    expect(a.root.querySelector("[cmdk-input]")).not.toBeNull();
    expect(a.root.contains(document.activeElement)).toBe(true);
    await act(async () => notifyPalette(a.scope, "close"));
    await settle();

    // Focus changes to B: its shortcuts are B's, A hears nothing.
    await act(async () => {
      b.root
        .querySelector("[data-test-canvas]")!
        .dispatchEvent(new Event("pointerdown", { bubbles: true }));
      b.field.focus();
    });
    await compose(b.field, "ß∂");
    expect(b.field.value).toBe("ß∂");
    expect(a.field.value).toBe("مرحبا = ∑x");
    await key(b.root.querySelector("[data-test-canvas]")!, {
      key: "k",
      metaKey: true,
    });
    await settle();
    expect(b.ran).toEqual(["paged.palette.toggle"]);
    expect(a.ran).toEqual(["test.a.enter", "paged.palette.toggle"]);
    expect(b.root.contains(document.activeElement)).toBe(true);
    // A plain Enter in B's field is B's command, never A's.
    await act(async () => notifyPalette(b.scope, "close"));
    await settle();
    await key(b.field, { key: "Enter" });
    expect(b.ran).toEqual(["paged.palette.toggle", "test.b.enter"]);
    expect(a.ran).toEqual(["test.a.enter", "paged.palette.toggle"]);
    a.unmount();
    b.unmount();
  });

  test("Escape that closes the editor's own panel leaves the host's dialog open; with nothing open, the dialog's Escape is the host's", async () => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(dialog);
    // The host closes its dialog on an Escape that reaches it unhandled.
    let hostClosed = 0;
    dialog.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        hostClosed += 1;
        dialog.removeAttribute("open");
      }
    });
    const a = await instance("a", dialog);
    await act(async () => notifyPalette(a.scope, "open"));
    await settle();
    const search = a.root.querySelector<HTMLInputElement>("[cmdk-input]")!;
    expect(search).not.toBeNull();
    await key(search, { key: "Escape" });
    await settle();
    // The panel closed; the dialog did not.
    expect(a.root.querySelector("[cmdk-input]")).toBeNull();
    expect(hostClosed).toBe(0);
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(a.root.isConnected).toBe(true);
    // Nothing of the editor's is open: this Escape is the host's.
    await key(a.root.querySelector("[data-test-canvas]")!, { key: "Escape" });
    expect(hostClosed).toBe(1);
    a.unmount();
    dialog.remove();
  });
});
