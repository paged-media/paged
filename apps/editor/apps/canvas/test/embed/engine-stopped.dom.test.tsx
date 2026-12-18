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

// Editing stopped (Direct Layout 13.25; editor ADR 1204, amended
// 2026-12-18), two embedded editors on one page over real engines: the
// engine of one stops while a frame move is in progress, after its journal
// confirmed a recovery copy of seven edits. The notice names that copy
// (time, revision, edits) and offers the host's restart; the sibling
// editor keeps running. The restart closes the stopped editor keeping its
// copy, and the editor started in its place restores the seven edits
// without the interrupted move.

import { act, cleanup, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { ElementId, SceneTreeNode } from "@paged-media/client";
import {
  memoryFs,
  memoryLiveness,
  RecoveryJournal,
  type RecoveryCheckpoint,
  type RecoveryLiveness,
  type RepoFs,
} from "@paged-media/repository";
import {
  attachRecovery,
  mintBlankDocument,
  recoveryCloseFor,
  setEngineRestart,
  writeCheckpoint,
} from "@paged-media/shell";

import { mountShell, settle } from "./shell-fixture";
import { disposeClients } from "./template-fixture";

afterEach(() => {
  cleanup();
  disposeClients();
});

type Editor = Awaited<ReturnType<typeof mountShell>>;

/** The editor's journal session, and the copies earlier sessions left. */
async function startRecovery(
  e: Editor,
  fs: RepoFs,
  liveness: RecoveryLiveness,
) {
  const journal = new RecoveryJournal(fs, { liveness });
  const session = await journal.begin();
  const offers: { checkpoint: RecoveryCheckpoint; release(): void }[] = [];
  for (const checkpoint of await journal.orphans()) {
    const release = await journal.claim(checkpoint.session);
    if (release) offers.push({ checkpoint, release });
  }
  let close!: ReturnType<typeof attachRecovery>;
  await act(async () => {
    close = attachRecovery(e.scope, {
      journal,
      session,
      identify: () => ({ key: "t:issue-04", stable: false }),
      offers,
    });
  });
  await settle();
  return { close, offers };
}

/** Every page item's box, rounded, in a stable order. */
async function boxes(e: Editor): Promise<string[]> {
  const ids: ElementId[] = [];
  const walk = (nodes: readonly SceneTreeNode[]) => {
    for (const n of nodes) {
      if (n.id) ids.push(n.id as ElementId);
      if (n.children) walk(n.children);
    }
  };
  walk(await e.client.sceneTree());
  const geometry = await e.client.elementGeometry(ids);
  return geometry
    .map((g) =>
      (g.bounds as number[]).map((v) => Math.round(v * 100) / 100).join(","),
    )
    .sort();
}

const within = (e: Editor, sel: string) =>
  e.root.querySelector<HTMLElement>(sel);

describe("Direct Layout 13.25: Editing stopped", () => {
  test("DL-13.25 — the engine stops during a frame move after a confirmed recovery copy; restarting only that editor brings the seven saved edits back without the move", async () => {
    const fs = memoryFs();
    const liveness = memoryLiveness();
    let restarting: Promise<Editor> | null = null;
    let a = await mountShell([], {
      before: (scope) =>
        setEngineRestart(scope, () => {
          restarting = restart();
        }),
    });
    const sibling = await mountShell([]);
    const first = await startRecovery(a, fs, liveness);
    // The document opens in the running editor.
    await act(async () => {
      await mintBlankDocument(a.paged, [612, 792], {
        setStatus: () => {},
        pushWarning: () => {},
      });
    });
    await settle();

    // Seven edits: seven frames, kept as a recovery copy.
    const pages = (await a.client.collection("pages")) as Array<{
      selfId: string;
    }>;
    let last: ElementId | null = null;
    for (let i = 0; i < 7; i++) {
      const reply = await a.client.mutate({
        op: "insertFrame",
        args: {
          pageId: pages[0]!.selfId,
          bounds: [40 + i * 60, 40, 90 + i * 60, 90],
        },
      } as never);
      expect(reply.kind).toBe("mutationApplied");
      last =
        (reply as { payload?: { createdId?: ElementId } }).payload?.createdId ??
        null;
    }
    await settle();
    const saved = await boxes(a);
    expect(saved).toHaveLength(7);
    let kept: RecoveryCheckpoint | null = null;
    await act(async () => {
      kept = await writeCheckpoint(a.scope, a.client, {
        reason: "idle",
        name: "Issue 04",
        pages: 1,
        force: true,
      });
    });
    expect(kept).not.toBeNull();
    expect(kept!.edits).toBe(7);

    // A frame move begins and the engine stops before it is applied.
    const move = await a.client.beginGesture([last!], { kind: "translate" });
    await a.client.updateGesture(move, [120, 200], {
      shift: false,
      alt: false,
    });
    await act(async () => a.engine.crash("out of memory"));
    await settle();

    // The notice names the confirmed copy and offers the host's restart.
    const notice = within(a, "[data-engine-failure]");
    expect(notice).not.toBeNull();
    expect(notice!.textContent).toContain(
      "the change in progress was not applied",
    );
    const point = within(a, "[data-engine-recovery-point]")!;
    expect(point.getAttribute("data-engine-recovery-point")).toBe("confirmed");
    expect(point.textContent).toMatch(
      /^Last recovery copy: .+ · revision 7 · 7 changes$/,
    );
    expect(within(a, "[data-engine-copy-report]")?.textContent).toBe(
      "Copy report",
    );
    // The sibling editor keeps running: no notice, its engine answers.
    expect(within(sibling, "[data-engine-failure]")).toBeNull();
    expect(sibling.client.failure).toBeNull();
    expect((await sibling.client.documentMeta()).pageCount).toBe(1);

    // Restart only this editor: it closes keeping its copy (its engine
    // stopped), and an editor starts in its place.
    async function restart(): Promise<Editor> {
      await first.close(recoveryCloseFor(a.client));
      a.unmount();
      const next = await mountShell([]);
      await startRecovery(next, fs, liveness);
      return next;
    }
    await act(async () => {
      fireEvent.click(within(a, '[data-engine-recovery="restart"]')!);
    });
    expect(restarting).not.toBeNull();
    a = await restarting!;

    // The copy is offered; restored, the seven edits are back, the frame
    // where it was before the move.
    const prompt = () =>
      document.querySelector<HTMLElement>('[data-testid="recovery-dialog"]');
    expect(prompt()?.textContent).toContain(
      "The last session ended with 7 unsaved changes.",
    );
    await act(async () => {
      fireEvent.click(
        document.querySelector('[data-testid="recovery-restore"]')!,
      );
    });
    for (let i = 0; i < 50 && prompt(); i++) await settle();
    expect(prompt()).toBeNull();
    await settle();
    expect(await boxes(a)).toEqual(saved);
    expect(a.client.failure).toBeNull();
    // The sibling is untouched by either.
    expect(sibling.client.failure).toBeNull();
    expect(within(sibling, "[data-engine-failure]")).toBeNull();
  });
});
