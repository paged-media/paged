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

// The checkpoint timeline: Remove asks before it takes a checkpoint off.

import { afterEach, expect, test } from "bun:test";

import type { CheckpointEntry, DocumentEntry } from "@paged-media/repository";

import { CheckpointTimeline } from "../../src/checkpoints/timeline";
import { mountPanel, unmountAll } from "./harness";

afterEach(() => unmountAll());

const doc: DocumentEntry = {
  id: "doc-1",
  name: "Brochure",
  createdAt: 0,
  updatedAt: 0,
  head: "a".repeat(64),
};
const pass: CheckpointEntry = {
  id: "c1",
  name: "Typography pass",
  kind: "named",
  auto: false,
  commit: "b".repeat(64),
  ts: 1,
};

test("Remove asks, names the checkpoint, and runs only once confirmed", async () => {
  let kept = [pass];
  const library = {
    checkpoints: async () => [...kept],
    removeCheckpoint: async (_doc: string, id: string) => {
      kept = kept.filter((c) => c.id !== id);
    },
  };
  const Timeline = () => (
    <CheckpointTimeline library={library as never} doc={doc} version={0} />
  );
  const h = await mountPanel(Timeline, { id: "paged.test-timeline" });
  await h.settle();
  const press = async (selector: string) => {
    await h.user.click(h.root.querySelector(selector)!);
    await h.settle();
  };
  await h.user.click(h.view.getByRole("button", { name: "Typography pass" }));
  await press("[data-checkpoint-remove]");
  expect(h.root.querySelector("[data-confirm-dialog]")?.textContent).toContain(
    "Remove the checkpoint Typography pass?",
  );
  await press("[data-confirm-cancel]");
  expect(kept).toHaveLength(1);
  await press("[data-checkpoint-remove]");
  await press("[data-confirm-action]");
  expect(kept).toEqual([]);
  expect(h.root.textContent).toContain("No checkpoints yet");
});
