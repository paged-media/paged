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

// Navigation history (UXI-CAM-016; editor ADR "Navigation history and one
// current page"): a browser's Back and Forward over camera places, pushed
// only by explicit navigations.

import { describe, expect, test } from "bun:test";

import { covers } from "@paged-media/test-kit";

import {
  createNavigationHistory,
  sameView,
  type Arrival,
  type Location,
  type LocationDoor,
  type NavigationEntry,
} from "../../src/state/navigation-history";

const at = (tx: number, ty = 0, scale = 1, rotation = 0) => ({
  scale,
  tx,
  ty,
  rotation,
});

describe("navigation history", () => {
  test("Back returns where the last navigation started, Forward undoes it", () => {
    covers(
      "command:paged.view.navigateBack",
      "command:paged.view.navigateForward",
    );
    const h = createNavigationHistory();
    expect(h.state()).toEqual({ back: 0, forward: 0 });
    // A at 0 → navigate to B at 100 → navigate to C at 200.
    h.record(at(0), at(100));
    h.record(at(100), at(200));
    expect(h.state()).toEqual({ back: 2, forward: 0 });
    // The user panned around C (free moves record nothing) to 250.
    expect(h.back(at(250))).toEqual(at(100));
    expect(h.back(at(100))).toEqual(at(0));
    expect(h.back(at(0))).toBeNull();
    expect(h.state()).toEqual({ back: 0, forward: 2 });
    // Forward comes back through B to where the user left C (250).
    expect(h.forward(at(0))).toEqual(at(100));
    expect(h.forward(at(100))).toEqual(at(250));
    expect(h.forward(at(250))).toBeNull();
  });

  test("the places are one document's: another that takes its place starts with none, the same one keeps its own", () => {
    const h = createNavigationHistory();
    h.belongTo("a");
    h.record(at(0), at(100));
    h.belongTo("a");
    expect(h.state().back).toBe(1);
    h.belongTo("b");
    expect(h.state().back).toBe(0);
  });

  test("a new navigation forgets the forward places", () => {
    const h = createNavigationHistory();
    h.record(at(0), at(100));
    h.back(at(100));
    expect(h.state().forward).toBe(1);
    h.record(at(0), at(300));
    expect(h.state()).toEqual({ back: 1, forward: 0 });
    expect(h.forward(at(300))).toBeNull();
  });

  test("a navigation that does not move the view, or repeats the last place, records nothing", () => {
    const h = createNavigationHistory();
    h.record(at(0), at(0.2));
    expect(h.state().back).toBe(0);
    h.record(at(0), at(100));
    h.record(at(0.3), at(200));
    expect(h.state().back).toBe(1);
    // Back skips a place the user is already at.
    expect(h.back(at(0))).toBeNull();
  });

  test("zoom and rotation are part of a place", () => {
    expect(sameView(at(0, 0, 1), at(0, 0, 1.5))).toBe(false);
    expect(sameView(at(0, 0, 1, 0), at(0, 0, 1, Math.PI / 12))).toBe(false);
    expect(sameView(at(0, 0, 1), at(0.4, -0.4, 1.00005))).toBe(true);
  });

  test("it holds a bounded number of places and can be emptied", () => {
    const h = createNavigationHistory(3);
    for (let i = 0; i < 6; i++) h.record(at(i * 100), at(i * 100 + 50));
    expect(h.state().back).toBe(3);
    expect(h.back(at(9999))).toEqual(at(500));
    h.clear();
    expect(h.state()).toEqual({ back: 0, forward: 0 });
  });

  test("subscribers hear a change, and the state is stable between changes", () => {
    const h = createNavigationHistory();
    let calls = 0;
    const off = h.subscribe(() => calls++);
    const s0 = h.state();
    expect(h.state()).toBe(s0);
    h.record(at(0), at(10));
    expect(calls).toBe(1);
    expect(h.state()).not.toBe(s0);
    h.back(at(10));
    expect(calls).toBe(2);
    off();
    h.clear();
    expect(calls).toBe(2);
  });
});

/** A door over a fake editor: the camera is `cam.current`, a location
 *  is the camera's x and the selection now. */
function rig() {
  const cam = { current: at(0) };
  const editor = { selection: [] as string[] };
  const restored: NavigationEntry[] = [];
  const door: LocationDoor = {
    camera: () => cam.current,
    capture: (c, arrival: Arrival | null): Location => ({
      docId: "d1",
      pageId: `p${Math.floor(c.tx / 100)}`,
      pageIndex: Math.floor(c.tx / 100),
      pageIds: arrival?.pageIds ?? [`p${Math.floor(c.tx / 100)}`],
      zoomStrategy: arrival?.strategy ?? "manual",
      zoom: c.scale,
      anchor: null,
      scope: null,
      selection: {
        elements: editor.selection.map((id) => ({ kind: "textFrame", id })),
        cell: null,
      },
      query: arrival?.query ?? null,
      label: editor.selection.join(","),
    }),
    restore: (entry) => {
      restored.push(entry);
      cam.current = { rotation: 0, ...entry.camera };
      editor.selection =
        entry.location?.selection.elements.map((e) => String(e.id)) ?? [];
    },
  };
  return { cam, editor, door, restored };
}

describe("the location trail (DL-07.10, ADR 1211 amendment)", () => {
  test("a place keeps its selection, zoom strategy and pages; travel restores them", () => {
    const h = createNavigationHistory();
    const r = rig();
    h.attach(r.door);
    // At B3 (x 0) with "b3" selected; a reveal selects the frame and fits
    // it: the navigation records where it left.
    r.editor.selection = ["b3"];
    h.record(at(0), at(900), { strategy: "fitSelection" });
    r.cam.current = at(900);
    r.editor.selection = ["frame"];
    // Then spread 6–7.
    h.record(at(900), at(600, 0, 0.61), {
      strategy: "fitSpread",
      pageIds: ["p6", "p7"],
    });
    r.cam.current = at(600, 0, 0.61);
    const trail = h.trail();
    expect(trail.back.map((e) => e.location?.label)).toEqual(["frame", "b3"]);
    // The frame's place was arrived at by Fit selection.
    expect(trail.back[0]!.location?.zoomStrategy).toBe("fitSelection");
    expect(trail.back[1]!.location?.zoomStrategy).toBe("manual");
    // Where the user is now: the spread, as its navigation said.
    expect(h.here()?.zoomStrategy).toBe("fitSpread");
    expect(h.here()?.pageIds).toEqual(["p6", "p7"]);
    // Back twice: B3 at its camera, with its selection.
    h.travel(-1);
    h.travel(-1);
    expect(r.cam.current).toEqual(at(0));
    expect(r.editor.selection).toEqual(["b3"]);
    // Forward: the frame again, selected.
    h.travel(1);
    expect(r.cam.current).toEqual(at(900));
    expect(r.editor.selection).toEqual(["frame"]);
    expect(r.restored).toHaveLength(3);
  });

  test("a multi-step travel keeps every place it passes for the way back", () => {
    const h = createNavigationHistory();
    const r = rig();
    h.attach(r.door);
    h.record(at(0), at(100));
    h.record(at(100), at(200));
    h.record(at(200), at(300));
    r.cam.current = at(300);
    // Straight to the first place (the popover's row).
    expect(h.travel(-3)?.camera).toEqual(at(0));
    expect(h.state()).toEqual({ back: 0, forward: 3 });
    expect(h.trail().forward.map((e) => e.camera.tx)).toEqual([100, 200, 300]);
    expect(h.travel(2)?.camera).toEqual(at(200));
    expect(h.state()).toEqual({ back: 2, forward: 1 });
  });

  test("camera drags and zoom ticks between two navigations are one return point", () => {
    const h = createNavigationHistory();
    const r = rig();
    h.attach(r.door);
    h.record(at(0), at(100));
    // Free moves: a drag and three zoom ticks, none of them recorded.
    for (const c of [at(120), at(140), at(140, 0, 1.25), at(140, 0, 1.5)])
      r.cam.current = c;
    expect(h.state()).toEqual({ back: 1, forward: 0 });
    // Back keeps where they ended as ONE forward place.
    h.travel(-1);
    expect(h.trail().forward.map((e) => e.camera)).toEqual([at(140, 0, 1.5)]);
    // Or, the next navigation leaves that one place.
    h.travel(1);
    h.record(r.cam.current, at(500));
    expect(h.trail().back.map((e) => e.camera)).toEqual([
      at(140, 0, 1.5),
      at(0),
    ]);
  });

  test("without a door, travel does nothing and the camera API is unchanged", () => {
    const h = createNavigationHistory();
    h.record(at(0), at(100));
    expect(h.attached()).toBe(false);
    expect(h.travel(-1)).toBeNull();
    expect(h.here()).toBeNull();
    expect(h.state()).toEqual({ back: 1, forward: 0 });
    expect(h.trail().back[0]).toEqual({ camera: at(0), location: null });
    const r = rig();
    const detach = h.attach(r.door);
    expect(h.attached()).toBe(true);
    detach();
    expect(h.attached()).toBe(false);
  });

  test("the trail snapshot is stable between changes", () => {
    const h = createNavigationHistory();
    const t0 = h.trail();
    expect(h.trail()).toBe(t0);
    h.record(at(0), at(100));
    const t1 = h.trail();
    expect(t1).not.toBe(t0);
    expect(h.trail()).toBe(t1);
    // A Back with nothing to return to changes nothing.
    h.back(at(0));
    h.back(at(0));
    expect(h.state()).toEqual({ back: 0, forward: 0 });
  });
});
