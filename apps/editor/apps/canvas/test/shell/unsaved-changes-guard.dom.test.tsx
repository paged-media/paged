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

// The question before the page goes away (`beforeunload`): asked while the
// document has unsaved edits, and while an edit context holds work that is
// not in the document yet (painted pixels not applied, a cell still being
// typed). Never over a clean document, with or without a context entered:
// a question that always comes is one people learn to click away.

import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import {
  documentSessionsOf,
  setToolWork,
  useEditContextStack,
  type EditContextContribution,
  type EditContextStackValue,
} from "@paged-media/shell";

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

let stack!: EditContextStackValue;
function Capture() {
  const live = useEditContextStack();
  useEffect(() => {
    stack = live;
  });
  return null;
}

/** Would the browser ask before the page goes? */
function asks(): boolean {
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  return leaving.defaultPrevented;
}

/** A context whose unfinished work is `held.work`. */
const painting = (held: { work: boolean }) =>
  ({
    type: "test.painting",
    title: "Painting",
    isDirty: () => held.work,
  }) as unknown as EditContextContribution;

async function mounted(several = false): Promise<FileShell> {
  const s = await mountFileShell({ several, children: <Capture /> });
  await s.open(s.a);
  return s;
}

const enter = async (held: { work: boolean }) => {
  await act(async () => {
    stack.enter(painting(held), { kind: "rectangle", id: "u1" });
  });
  await settle();
  expect(stack.active?.type).toBe("test.painting");
};

describe("leaving the page", () => {
  test("asks while a path is being drawn, over a clean document too", async () => {
    const s = await mounted();
    let drawing = true;
    const gone = setToolWork(s.editor().scope, {
      busy: () => drawing,
      finish: async () => undefined,
    });
    expect(asks()).toBe(true);
    drawing = false;
    expect(asks()).toBe(false);
    gone();
  });

  test("asks while the document has unsaved edits", async () => {
    const s = await mounted();
    expect(asks()).toBe(false);
    await act(async () => void (await s.edit()));
    await settle();
    expect(asks()).toBe(true);
  });

  test("asks while an edit context holds work that is not in the document, and only then", async () => {
    await mounted();
    const held = { work: false };
    await enter(held);
    expect(asks()).toBe(false);
    // Work in a context tells nobody: it is asked when it matters.
    held.work = true;
    expect(asks()).toBe(true);
    held.work = false;
    expect(asks()).toBe(false);
    held.work = true;
    await act(async () => {
      stack.exitAll();
    });
    await settle();
    expect(asks()).toBe(false);
  });

  test("with several documents, the one on screen is asked about by its own context", async () => {
    const s = await mounted(true);
    await s.open(s.b);
    expect(documentSessionsOf(s.scope).snapshot().open).toHaveLength(2);
    const held = { work: true };
    await enter(held);
    expect(asks()).toBe(true);
    held.work = false;
    expect(asks()).toBe(false);
  });
});
