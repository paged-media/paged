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

// A picture edited and not applied when the editor stopped (editor ADR
// 1204, amendment 5): the next start opens the document as it was, enters
// the picture again and gives it its edits back, still to be applied.

import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useLayoutEffect } from "react";

import type { ElementId } from "@paged-media/client";
import { withDraftCopy } from "@paged-media/helpers";
import type { EditContextContribution } from "@paged-media/plugin-api";
import {
  memoryFs,
  memoryLiveness,
  RecoveryJournal,
  type RecoveryLiveness,
  type RepoFs,
} from "@paged-media/repository";
import {
  attachRecovery,
  useEditContextStack,
  type EditContextStackValue,
} from "@paged-media/shell";

import {
  disposeFileShell,
  mountFileShell,
  settle,
  type FileShell,
} from "./support/file-shell";

afterEach(() => {
  disposeFileShell();
  cleanup();
});

const EDITS = new Uint8Array([4, 2, 4, 2]);

/** A module's picture context, its draft held here. */
function pictureModule(takes = true) {
  const listeners = new Set<() => void>();
  const state = { revision: 0, bytes: null as Uint8Array | null };
  const set = (bytes: Uint8Array | null) => {
    state.revision = bytes ? state.revision + 1 : 0;
    state.bytes = bytes;
    for (const l of [...listeners]) l();
  };
  const contribution = withDraftCopy(
    {
      type: "rasterImage",
      label: "Image",
      entry: "doubleClick",
      matches: () => false,
      exitPolicy: "draft",
      isDirty: () => state.revision !== 0,
      onCancel: () => set(null),
      toolIds: [],
      panelIds: [],
    } as EditContextContribution,
    {
      revision: () => state.revision,
      take: async () => state.bytes,
      async restore(bytes) {
        if (takes) set(bytes);
        return takes;
      },
      onDidChange(listener) {
        listeners.add(listener);
        return { dispose: () => void listeners.delete(listener) };
      },
    },
  );
  return { contribution, state, set };
}

/** The contexts of the document on screen, as its components have them. */
let contexts!: EditContextStackValue;
const show = (stack: EditContextStackValue) => {
  contexts = stack;
};
function Contexts() {
  const stack = useEditContextStack();
  useLayoutEffect(() => show(stack));
  return null;
}

/** An editor over `fs` with the module here and what its journal finds. */
async function start(
  fs: RepoFs,
  liveness: RecoveryLiveness,
  module = pictureModule(),
) {
  const s = await mountFileShell({ children: <Contexts /> });
  s.registries.editContexts.register(module.contribution);
  const journal = new RecoveryJournal(fs, { liveness });
  const session = await journal.begin();
  const offers: Parameters<typeof attachRecovery>[1]["offers"][number][] = [];
  for (const checkpoint of await journal.orphans()) {
    const release = await journal.claim(checkpoint.session);
    if (release) offers.push({ checkpoint, release });
  }
  await act(async () => {
    attachRecovery(s.scope, {
      journal,
      session,
      identify: () => ({ key: "t:open", stable: false }),
      offers,
    });
  });
  await settle();
  return { s, journal, session, module };
}

/** The page is hidden: what is unsaved is kept now. */
async function hide() {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: "hidden",
  });
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  delete (document as { visibilityState?: unknown }).visibilityState;
  await settle();
}

/** A document whose work is saved, one of its frames entered. */
async function enterSaved(s: FileShell, module: { contribution: object }) {
  const frame = (await s.edit())!;
  await act(async () => {
    s.client.markSaved();
    s.probe.select([frame]);
  });
  await settle();
  await act(async () => {
    contexts.enter(module.contribution as EditContextContribution, frame);
  });
  await settle();
  return frame;
}

/** Another editor's locks: it went without letting its work go. */
function crashing() {
  const base = memoryLiveness();
  const held: (() => void)[] = [];
  const liveness: RecoveryLiveness = {
    async hold(name) {
      const release = await base.hold(name);
      held.push(release);
      return release;
    },
    tryHold: (name) => base.tryHold(name),
    held: () => base.held(),
  };
  return { liveness, crash: () => held.splice(0).forEach((r) => r()) };
}

describe("a picture edited and not applied", () => {
  test("comes back after a crash: the picture entered, its edits waiting to be applied", async () => {
    const fs = memoryFs();
    const { liveness, crash } = crashing();
    const first = await start(fs, liveness);
    const frame = await enterSaved(first.s, first.module);
    expect(first.session.latest()).toBeNull();
    await act(async () => first.module.set(EDITS));
    await hide();
    const kept = first.session.latest()!;
    expect(kept.draft).toMatchObject({
      context: "rasterImage",
      element: frame,
    });
    crash();
    disposeFileShell();
    cleanup();

    const next = await start(fs, liveness);
    await next.s.click("recovery-restore");
    await settle();
    expect(next.s.query("recovery-dialog")).toBeNull();
    expect(contexts.active?.type).toBe("rasterImage");
    expect(contexts.active?.scopeRoot).toEqual(frame as ElementId);
    expect(next.module.state.bytes).toEqual(EDITS);
    // Kept again with its edits, and only then is the old copy forgotten.
    const again = next.session.latest()!;
    expect(await next.journal.readDraft(again)).toEqual(EDITS);
    expect(await fs.list(kept.session)).toEqual([]);
  });

  test("given up, its copy goes with it", async () => {
    const { s, session, module } = await start(memoryFs(), memoryLiveness());
    await enterSaved(s, module);
    await act(async () => module.set(EDITS));
    await hide();
    expect(session.latest()?.draft).toBeDefined();
    await act(async () => void contexts.cancel());
    await settle();
    expect(session.latest()).toBeNull();
  });

  test("a module that cannot take it back: the document opens, and the copy stays for the next start", async () => {
    const fs = memoryFs();
    const { liveness, crash } = crashing();
    const first = await start(fs, liveness);
    await enterSaved(first.s, first.module);
    await act(async () => first.module.set(EDITS));
    await hide();
    const kept = first.session.latest()!;
    crash();
    disposeFileShell();
    cleanup();

    const next = await start(fs, liveness, pictureModule(false));
    await next.s.click("recovery-restore");
    await settle();
    expect(await next.s.pageCount()).toBe(1);
    expect(next.module.state.bytes).toBeNull();
    expect(await next.journal.readDraft(kept)).toEqual(EDITS);
  });
});
