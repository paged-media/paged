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

// The handles of a selected object follow what the session may do to it
// (editor ADR 274, amendment of 2026-12-30): an editor has them, a viewer
// none, and who fills a template in only those the engine answers for that
// object. Nobody but who lays the document out threads frames.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect, type ComponentProps } from "react";

import type {
  CanvasClient,
  ElementGeometryItem,
  Role,
} from "@paged-media/client";

import { resizeHandlesContribution } from "../../src/overlays/resize-handles";
import { rotateHandleContribution } from "../../src/overlays/rotate-handle";
import { threadingPortsContribution } from "../../src/overlays/threading-ports";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import { DocumentProvider } from "../../src/state/document-context";
import {
  SelectionProvider,
  useSelection,
} from "../../src/state/selection-context";
import { SessionPolicyProvider } from "../../src/state/session-role";
import { ThreadingProvider } from "../../src/state/threading-context";

afterEach(cleanup);

const ITEM = {
  id: { kind: "textFrame", id: "t1" },
  pageId: "p1",
  bounds: [100, 100, 260, 320],
  itemTransform: null,
} as unknown as ElementGeometryItem;

const EVERYTHING = [
  "item.move",
  "item.resize",
  "item.rotate",
  "item.delete",
] as const;

const Resize = resizeHandlesContribution.render;
const Rotate = rotateHandleContribution.render;
const Ports = threadingPortsContribution.render;

/** The selected frame's overlays for `role`, where the engine denies the
 *  role `denied` on it. */
async function mount(role: Role, denied: readonly string[] = []) {
  let asked = 0;
  const client = {
    subscribe: () => () => {},
    onGestureGeometry: () => () => {},
    collection: async () => [],
    setSessionPolicy: async () => {},
    elementProperties: async () => ({ entries: [] }),
    explain: async () => {
      asked += 1;
      return {
        lock: {
          locked: denied.length > 0,
          reasons: denied.length > 0 ? [{ kind: "role", role, denied }] : [],
        },
      };
    },
  } as unknown as CanvasClient;
  function Seed() {
    const { setElementSelection, setElementGeometry } = useSelection();
    useEffect(() => {
      setElementSelection([ITEM.id]);
      setElementGeometry([ITEM]);
    }, [setElementSelection, setElementGeometry]);
    return null;
  }
  const props = {
    camera: { scale: 1, tx: 0, ty: 0, rotation: 0 },
    pageRects: new Map([["p1", { x: 0, y: 0, w: 612, h: 792 }]]),
  } as unknown as ComponentProps<typeof Resize>;
  const { container } = render(
    <CanvasClientProvider client={client}>
      <SessionPolicyProvider policy={{ role }}>
        <DocumentProvider>
          <SelectionProvider>
            <ThreadingProvider>
              <Seed />
              <svg>
                <g data-test-resize>
                  <Resize {...props} />
                </g>
                <g data-test-rotate>
                  <Rotate {...props} />
                </g>
                <Ports {...props} />
              </svg>
            </ThreadingProvider>
          </SelectionProvider>
        </DocumentProvider>
      </SessionPolicyProvider>
    </CanvasClientProvider>,
  );
  await act(async () => {});
  const count = (selector: string) =>
    container.querySelectorAll(selector).length;
  return {
    asked: () => asked,
    resize: count("[data-selection-handle]"),
    bands: count("[data-rotate-band]"),
    rotate: count('[data-test-rotate] [data-handle="rotate"]'),
    ports: count("[data-thread-port]"),
  };
}

describe("a selected frame's handles follow the session's role", () => {
  test("an editor and an author have every handle and the ports, and the engine is not asked", async () => {
    for (const role of ["editor", "author"] as const) {
      const on = await mount(role);
      expect(on.resize).toBe(8);
      expect(on.bands).toBe(4);
      expect(on.rotate).toBeGreaterThan(0);
      expect(on.ports).toBe(2);
      expect(on.asked()).toBe(0);
      cleanup();
    }
  });

  test("a viewer has none", async () => {
    const on = await mount("viewer");
    expect(on).toMatchObject({ resize: 0, bands: 0, rotate: 0, ports: 0 });
  });

  test("a filler of an ordinary field has none", async () => {
    const on = await mount("filler", EVERYTHING);
    expect(on).toMatchObject({ resize: 0, bands: 0, rotate: 0, ports: 0 });
  });

  test("where the author lets a filler resize, the frame has its resize handles and no way to turn it", async () => {
    const on = await mount("filler", ["item.rotate", "item.delete"]);
    expect(on).toMatchObject({ resize: 8, bands: 0, rotate: 0, ports: 0 });
  });

  test("where the author lets a filler rotate, the frame has the handle to turn it alone", async () => {
    const on = await mount("filler", ["item.resize", "item.delete"]);
    expect(on.resize).toBe(0);
    expect(on.rotate).toBeGreaterThan(0);
    expect(on.ports).toBe(0);
  });
});
