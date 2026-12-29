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

// A picture dropped on a locked frame (editor ADR 1205): the lock is the
// element's real one, so the frame and what it holds stay as they are and
// the picture is placed in a frame of its own.

import { act, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { docToViewport, type ElementId } from "@paged-media/client";
import { dropTargetAt, placementDestinationAt } from "@paged-media/shell";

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

/** The client point of the middle of the frame `s.edit()` inserts. */
function onFrame(s: FileShell): { clientX: number; clientY: number } {
  const [clientX, clientY] = docToViewport(s.editor().camera.camera, 50, 50);
  return { clientX, clientY };
}

const lock = (s: FileShell, elementId: ElementId, on: boolean) =>
  act(async () => {
    const reply = await s.live().client.mutate({
      op: "setElementProperty",
      args: {
        elementId,
        path: "elementLocked",
        value: { type: "bool", value: on },
      },
    } as never);
    expect(reply.kind).toBe("mutationApplied");
  });

describe("a picture dropped on a locked frame", () => {
  test("is placed in a new frame, and fills it once it is unlocked", async () => {
    const s = await mountFileShell();
    await s.open(s.a);
    let frame!: ElementId;
    await act(async () => {
      frame = (await s.edit())!;
    });
    await settle();
    const files = [{ name: "photo.png", type: "image/png" }];
    const at = onFrame(s);
    const destination = async () =>
      (await placementDestinationAt(s.editor(), files, at)).destination.intent;

    expect((await destination()).intent).toBe("place-in-frame");
    await lock(s, frame, true);
    const { target } = await dropTargetAt(s.editor(), at.clientX, at.clientY);
    expect(target).toMatchObject({ kind: "frame", locked: true });
    const intent = await destination();
    expect(intent.intent).toBe("place");
    expect(intent.frame).toBeUndefined();
    await lock(s, frame, false);
    expect((await destination()).intent).toBe("place-in-frame");
  });
});
