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

// The host's actions as commands (docs/composable-editor.md §8.3): one per
// action the host supplied, none for an action it did not, and each runs
// the host's function.

import { afterEach, describe, expect, test } from "bun:test";
import { createEditorScope, saveStateOf } from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import { hostCommands } from "../../../src/app/instance";
import { savePagedFile } from "../../../src/app/save-paged";

const realConfirm = globalThis.confirm;
afterEach(() => {
  globalThis.confirm = realConfirm;
});

describe("hostCommands", () => {
  test("one command per supplied action, each running it", async () => {
    covers(
      "command:paged.host.submit",
      "command:paged.host.close",
      "command:paged.host.back",
    );
    const calls: string[] = [];
    const commands = hostCommands({
      submit: () => void calls.push("submit"),
      close: () => void calls.push("close"),
      back: () => void calls.push("back"),
    });
    expect(commands.map((c) => c.id)).toEqual([
      "paged.host.submit",
      "paged.host.close",
      "paged.host.back",
    ]);
    for (const c of commands) await c.handler(null as never, undefined);
    expect(calls).toEqual(["submit", "close", "back"]);
  });

  test("an action the host did not supply is no command", () => {
    covers(
      "command:paged.host.submit",
      "command:paged.host.close",
      "command:paged.host.back",
    );
    expect(hostCommands({})).toEqual([]);
    expect(hostCommands({ save: () => {} })).toEqual([]);
    expect(hostCommands({ back: () => {} }).map((c) => c.id)).toEqual([
      "paged.host.back",
    ]);
  });
});

describe("leaving through the host (the brief's 14.06)", () => {
  test("DL-14.06 — saving revision 11, an edit, then the host confirms 11: revision 12 stays unsaved and Back asks about it", async () => {
    const scope = createEditorScope();
    const state = saveStateOf(scope);
    state.dispatch({
      type: "opened",
      origin: { kind: "opened", name: "Card" },
      at: 0,
    });
    // An engine client as the save sees it: the edit mark, the save mark.
    const client = {
      editMark: 11,
      savedAt: 0,
      exportPaged: async () => new Uint8Array([80, 75, 3, 4]),
      markSaved(mark?: number) {
        client.savedAt = mark ?? client.editMark;
      },
      documentMeta: async () => ({
        documentName: "Card",
        dirty: client.editMark !== client.savedAt,
      }),
    };
    state.dispatch({ type: "dirty", dirty: true });
    // The host's storage takes its time.
    const saved: number[] = [];
    let acknowledge!: () => void;
    const hostSave = (file: { revision: number }) =>
      new Promise<void>((resolve) => {
        saved.push(file.revision);
        acknowledge = resolve;
      });
    const saving = savePagedFile({
      scope,
      client,
      willSave: {
        run: async () => ({ failed: [], timedOut: [] }),
      },
      hostSave,
      sourceName: "Card",
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(saved).toEqual([11]);
    // An edit while the bytes of revision 11 are on their way.
    client.editMark = 12;
    acknowledge();
    await saving;
    // Only revision 11 is saved; 12 is not.
    expect(client.savedAt).toBe(11);
    expect((await client.documentMeta()).dirty).toBe(true);
    expect(state.get().dirty).toBe(true);

    // Back asks about the remaining edit; kept, the host is not told.
    const asked: string[] = [];
    const left: string[] = [];
    globalThis.confirm = (message?: string) => {
      asked.push(message ?? "");
      return false;
    };
    const [back, close] = hostCommands(
      {
        back: () => void left.push("back"),
        close: () => void left.push("close"),
      },
      scope,
    ).sort((a, b) => a.id.localeCompare(b.id));
    expect(back!.id).toBe("paged.host.back");
    await back!.handler({ client, scope } as never, undefined);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("unsaved edits");
    expect(asked[0]).toContain("Leaving the editor");
    expect(left).toEqual([]);
    await close!.handler({ client, scope } as never, undefined);
    expect(asked).toHaveLength(2);
    expect(left).toEqual([]);

    // Once revision 12 is saved too, Back leaves without a question.
    const again = savePagedFile({
      scope,
      client,
      willSave: { run: async () => ({ failed: [], timedOut: [] }) },
      hostSave,
      sourceName: "Card",
    });
    await new Promise((r) => setTimeout(r, 0));
    acknowledge();
    await again;
    expect(saved).toEqual([11, 12]);
    await back!.handler({ client, scope } as never, undefined);
    expect(asked).toHaveLength(2);
    expect(left).toEqual(["back"]);
  });
});
