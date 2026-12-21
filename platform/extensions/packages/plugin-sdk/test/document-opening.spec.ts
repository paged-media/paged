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

// `host.document.whileOpening` (editor ADR 1203, amendment 3): a module's
// writes while a document opens (a migration) leave a document that read as
// its file reading so after them; an edit of the user's, or another
// bundle's write, in the meantime leaves it reading edited.

import { describe, expect, it } from "bun:test";

import type {
  ElementId,
  PagedClient,
  PagedEditor,
  PluginManifest,
  WorkerToMain,
} from "@paged-media/plugin-api";

import { createBundleHost } from "../src";
import { createFakeEditor } from "../src/fake-editor";

import { silentConsole as silent } from "../src/testing";

const manifest = (id = "media.paged.test"): PluginManifest => ({
  id,
  name: "test",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: { document: { read: "broad", write: "broad" } },
});

const RECT = { kind: "rectangle", id: "urect" } as ElementId;

const opacity = (value: number) =>
  ({
    op: "setElementProperty",
    args: {
      elementId: RECT,
      path: "frameOpacity",
      value: { type: "length", value },
    },
  }) as never;

/** The fake editor with the editor client's edit count and save point
 *  (`CanvasClient.editMark` / `markSaved`), folded into `dirty` as the
 *  editor's `documentMeta` folds it. */
function savingEditor(options: { savePoint?: boolean } = {}) {
  const fake = createFakeEditor();
  const base = fake.editor.client;
  let edits = 0;
  let savedAt = 0;
  let saves = 0;
  const count = (reply: WorkerToMain) => {
    if (reply.kind === "mutationApplied") edits += 1;
    return reply;
  };
  const client = Object.assign(Object.create(base), {
    mutate: (m: never, o?: never) => base.mutate(m, o).then(count),
    send: (m: never) => base.send(m).then(count),
    documentMeta: async () => ({
      ...(await base.documentMeta()),
      dirty: edits !== savedAt,
    }),
  }) as PagedClient;
  if (options.savePoint !== false)
    Object.defineProperties(client, {
      editMark: { get: () => edits },
      markSaved: {
        value: () => {
          savedAt = edits;
          saves += 1;
        },
      },
    });
  const editor: PagedEditor = Object.assign(Object.create(fake.editor), {
    client,
  });
  return {
    editor,
    /** A user's edit, through the editor, not a bundle's door. */
    userEdit: () => client.mutate(opacity(5)),
    dirty: () => edits !== savedAt,
    saves: () => saves,
  };
}

const hostOf = (editor: PagedEditor, id?: string) =>
  createBundleHost(() => editor, manifest(id), {
    console: silent,
    capabilityMode: "enforce",
  }).host;

describe("host.document.whileOpening", () => {
  it("leaves a document that read as its file reading so after a migration", async () => {
    const e = savingEditor();
    const host = hostOf(e.editor);
    expect(host.supports("document.opening@1")).toBe(true);
    const out = await host.document.whileOpening!(async () => {
      const first = await host.document.mutate(opacity(50));
      if (!first.applied) throw new Error("refused");
      await host.document.mutate(opacity(20), { amend: first.appliedSeq });
      return "moved";
    });
    expect(out).toBe("moved");
    expect(e.saves()).toBe(1);
    expect(e.dirty()).toBe(false);
    // The step stays: undoing it is an edit of the user's.
    await e.userEdit();
    expect(e.dirty()).toBe(true);
  });

  it("keeps a document edited before reading edited", async () => {
    const e = savingEditor();
    await e.userEdit();
    const host = hostOf(e.editor);
    await host.document.whileOpening!(() => host.document.mutate(opacity(50)));
    expect(e.saves()).toBe(0);
    expect(e.dirty()).toBe(true);
  });

  it("does not take in an edit made while the migration ran", async () => {
    const e = savingEditor();
    const host = hostOf(e.editor);
    await host.document.whileOpening!(async () => {
      await host.document.mutate(opacity(50));
      await e.userEdit();
    });
    expect(e.saves()).toBe(0);
    expect(e.dirty()).toBe(true);
  });

  it("does not take in another bundle's write outside a scope", async () => {
    const e = savingEditor();
    const host = hostOf(e.editor);
    const other = hostOf(e.editor, "media.paged.other");
    await host.document.whileOpening!(async () => {
      await host.document.mutate(opacity(50));
      await other.document.mutate(opacity(30));
    });
    expect(e.saves()).toBe(0);
  });

  it("counts the scopes of several bundles together, and marks once when the last ends", async () => {
    const e = savingEditor();
    const a = hostOf(e.editor, "media.paged.a");
    const b = hostOf(e.editor, "media.paged.b");
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const first = a.document.whileOpening!(async () => {
      await a.document.mutate(opacity(50));
      await held;
    });
    const second = b.document.whileOpening!(() =>
      b.document.mutate(opacity(40)),
    );
    await second;
    expect(e.saves()).toBe(0);
    release();
    await first;
    expect(e.saves()).toBe(1);
    expect(e.dirty()).toBe(false);
  });

  it("runs the writes plainly on a client without a save point", async () => {
    const e = savingEditor({ savePoint: false });
    const host = hostOf(e.editor);
    const out = await host.document.whileOpening!(() =>
      host.document.mutate(opacity(50)),
    );
    expect(out.applied).toBe(true);
    expect(e.dirty()).toBe(true);
  });

  it("rejects as its writes do; what landed before counts as part of opening", async () => {
    const e = savingEditor();
    const host = hostOf(e.editor);
    await expect(
      host.document.whileOpening!(async () => {
        await host.document.mutate(opacity(50));
        throw new Error("stopped");
      }),
    ).rejects.toThrow("stopped");
    // What landed before the failure was the migration's alone.
    expect(e.saves()).toBe(1);
  });
});
