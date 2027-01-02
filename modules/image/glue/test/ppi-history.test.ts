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

import { describe, expect, test } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import type { LayerHistory } from "../src/engine";
import { markOwnPicture } from "../src/own-picture";
import { createPpiHistory } from "../src/ppi-history";

/** The engine's journal, as far as its readout goes. */
function journal() {
  let undo: number[] = [];
  let redo: number[] = [];
  let seq = 0;
  return {
    edit: () => {
      undo.push(++seq);
      redo = [];
    },
    /** What the session does on an undo or a redo the engine answers. */
    move(back: boolean) {
      const id = back ? undo.pop() : redo.shift();
      if (id === undefined) return undefined;
      if (back) redo.unshift(id);
      else undo.push(id);
      return id;
    },
    read: () =>
      ({
        canUndo: undo.length > 0,
        canRedo: redo.length > 0,
        undoIds: [...undo],
        undoSteps: undo.map((id) => `edit ${id}`),
        redoIds: [...redo],
        redoSteps: redo.map((id) => `edit ${id}`),
      }) as unknown as LayerHistory,
  };
}

function picture(steps = true) {
  const state = { ppi: 300 as number | null };
  const engine = journal();
  const host = {} as BundleHost;
  if (steps) markOwnPicture(host);
  const ppi = createPpiHistory(state, engine.read, host);
  const walk = (undo: boolean) => {
    if (!ppi.step(undo)) ppi.followed(undo, engine.move(undo));
    return state.ppi;
  };
  return {
    state,
    engine,
    ppi,
    undo: () => walk(true),
    redo: () => walk(false),
  };
}

describe("the resolution in the history", () => {
  test("is a step between the edits before and after it", () => {
    const { engine, ppi, undo, redo } = picture();
    engine.edit();
    ppi.set(72);
    engine.edit();
    expect(ppi.readout()!.undoSteps).toEqual([
      "edit 1",
      "Resolution",
      "edit 2",
    ]);
    expect(undo()).toBe(72);
    expect(undo()).toBe(300);
    expect(ppi.readout()!.undoSteps).toEqual(["edit 1"]);
    expect(ppi.readout()!.redoSteps).toEqual(["Resolution", "edit 2"]);
    expect(undo()).toBe(300);
    expect(ppi.readout()!.redoSteps).toEqual([
      "edit 1",
      "Resolution",
      "edit 2",
    ]);
    expect(redo()).toBe(300);
    expect(redo()).toBe(72);
    expect(redo()).toBe(72);
    expect(ppi.readout()!.canRedo).toBe(false);
  });

  test("is undone first where nothing was edited before it", () => {
    const { ppi, undo, redo } = picture();
    ppi.set(72);
    ppi.set(150);
    expect(ppi.readout()!.canUndo).toBe(true);
    expect(undo()).toBe(72);
    expect(undo()).toBe(300);
    expect(ppi.readout()!.canUndo).toBe(false);
    expect(redo()).toBe(72);
    expect(redo()).toBe(150);
  });

  test("goes with the step it was made in", () => {
    const { engine, ppi, undo, redo } = picture();
    engine.edit();
    ppi.set(72, true);
    expect(ppi.readout()!.undoSteps).toEqual(["edit 1"]);
    expect(undo()).toBe(300);
    expect(redo()).toBe(72);
  });

  test("is no longer redone after another edit", () => {
    const { engine, ppi, undo, redo } = picture();
    engine.edit();
    ppi.set(72);
    undo();
    engine.edit();
    expect(ppi.readout()!.canRedo).toBe(false);
    undo();
    undo();
    redo();
    expect(redo()).toBe(300);
  });

  test("is no step for a picture on a page", () => {
    const { state, ppi } = picture(false);
    ppi.set(72);
    expect(state.ppi).toBe(72);
    expect(ppi.readout()!.canUndo).toBe(false);
  });

  test("the same resolution is no step", () => {
    const { ppi } = picture();
    ppi.set(300);
    expect(ppi.readout()!.canUndo).toBe(false);
  });
});
