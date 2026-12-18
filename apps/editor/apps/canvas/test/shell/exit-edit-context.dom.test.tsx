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

// A bundle's own way out of its context with work pending
// (`host.shell.exitEditContext({ commit, pending })`): the host asks first,
// through the context-exit prompt, with the bundle's sentence, the way out
// and Cancel; Cancel keeps the context (the Direct Layout brief's 08.12).

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import {
  ContextExitPrompt,
  EditorScopeProvider,
  createEditorScope,
} from "@paged-media/shell";

import {
  exitEditContextAsked,
  type ExitStack,
} from "../../src/app/exit-edit-context";

afterEach(() => cleanup());

function stack(): ExitStack & { calls: string[] } {
  const calls: string[] = [];
  const s = {
    calls,
    active: { type: "rasterImage", label: "Image" } as ExitStack["active"],
    commit() {
      calls.push("commit");
      s.active = null;
    },
    cancel() {
      calls.push("cancel");
      s.active = null;
    },
  };
  return s;
}

const PENDING = "Your unsaved pixel edits are committed to the picture.";
const q = (id: string) =>
  document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

async function mount() {
  const scope = createEditorScope();
  await act(async () => {
    render(
      <EditorScopeProvider scope={scope}>
        <ContextExitPrompt />
      </EditorScopeProvider>,
    );
  });
  return scope;
}

describe("exitEditContext with work pending", () => {
  test("asks with the bundle's sentence, offers the way out and Cancel, and Cancel keeps the context", async () => {
    const scope = await mount();
    const s = stack();
    let left: Promise<boolean> | null = null;
    await act(async () => {
      left = exitEditContextAsked(scope, () => s, "rasterImage", {
        commit: true,
        pending: PENDING,
      });
    });
    expect(q("context-exit-dialog")).not.toBeNull();
    expect(q("context-exit-body")?.textContent).toBe(PENDING);
    expect(q("context-exit-dialog")?.textContent).toContain("Leave Image?");
    // The way out (it commits) and Cancel; the image cannot discard here.
    expect(q("context-exit-commit")).not.toBeNull();
    expect(q("context-exit-discard")).toBeNull();
    await act(async () => {
      fireEvent.click(q("context-exit-cancel")!);
    });
    expect(await left!).toBe(false);
    expect(s.calls).toEqual([]);
    expect(s.active?.type).toBe("rasterImage");
  });

  test("the way out leaves: Keep changes commits", async () => {
    const scope = await mount();
    const s = stack();
    let left: Promise<boolean> | null = null;
    await act(async () => {
      left = exitEditContextAsked(scope, () => s, "rasterImage", {
        commit: true,
        pending: PENDING,
      });
    });
    await act(async () => {
      fireEvent.click(q("context-exit-commit")!);
    });
    expect(await left!).toBe(true);
    expect(s.calls).toEqual(["commit"]);
  });

  test("nothing pending, or another type active: no question", async () => {
    const scope = await mount();
    const s = stack();
    expect(
      await exitEditContextAsked(scope, () => s, "webFrame", { commit: true }),
    ).toBe(false);
    expect(
      await exitEditContextAsked(scope, () => s, "rasterImage", {
        commit: false,
      }),
    ).toBe(true);
    expect(q("context-exit-dialog")).toBeNull();
    expect(s.calls).toEqual(["cancel"]);
  });
});
