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

import type { GestureHandler } from "./gesture-handler";

// A tool whose gesture handler loads on demand (Direct Layout BUD-2).
//
// A tool registers as data: its id, title, icon, shortcut, rail slot and
// options. The handler that turns pointer events into edits is code the
// first paint does not need, so a built-in tool's `gesture` can be
// `lazyGesture(() => import("./handlers/pen-tool").then(…))`: the
// contract's synchronous factory, whose code is fetched when the tool is
// first armed (or when the pointer or the focus first comes to its rail
// slot, `preloadToolGesture`).
//
// Arming never waits and loses nothing. Until the code is there, the
// factory returns a STAND-IN that records every call the spine makes
// (activate, the press, its moves and release, keys, a suspension, the
// switch away) and, once the code has loaded, makes the real handler and
// replays them to it in order: a press made right after arming lands as
// if the handler had been there. Once loaded, the factory returns the
// real handler directly. While it waits the stand-in answers the
// questions as a handler with nothing in hand would (no cursor of its
// own, no lossless suspension), except that it is busy once it holds a
// press: Escape then reaches the press it is about to replay.

/** The contract's synchronous handler factory. */
export type GestureFactory = () => GestureHandler;

/** A `gesture` factory whose handler code loads on demand. */
export interface LazyGestureFactory extends GestureFactory {
  /** Fetch the handler's code now; resolves once it is there, or once the
   *  load has failed (the next arming tries again and says why). */
  preload(): Promise<void>;
}

const LAZY = Symbol("paged.lazyGesture");
const READY = Symbol("paged.lazyGesture.ready");

type Call = (handler: GestureHandler) => void;

/**
 * A `gesture` factory over `load`, which resolves to the real factory (a
 * dynamic `import()` of the handler's module). `load` runs once; a load
 * that fails is retried at the next arming.
 */
export function lazyGesture(
  load: () => Promise<GestureFactory>,
): LazyGestureFactory {
  let factory: GestureFactory | null = null;
  let pending: Promise<GestureFactory> | null = null;
  const fetch = (): Promise<GestureFactory> => {
    pending ??= load().then(
      (loaded) => {
        factory = loaded;
        return loaded;
      },
      (error: unknown) => {
        pending = null;
        throw error;
      },
    );
    return pending;
  };
  const gesture = (() =>
    factory ? factory() : standIn(fetch())) as LazyGestureFactory;
  gesture.preload = () =>
    fetch().then(
      () => undefined,
      () => undefined,
    );
  Object.defineProperty(gesture, LAZY, { value: true });
  return gesture;
}

/** Is `gesture` a factory whose code loads on demand? */
export function isLazyGesture(
  gesture: GestureFactory | undefined,
): gesture is LazyGestureFactory {
  return gesture != null && LAZY in gesture;
}

/** Fetch a tool's handler code now, if it loads on demand (the rail slot's
 *  hover and focus). Resolves once it is there; a tool whose handler is
 *  already code resolves at once. */
export function preloadToolGesture(tool: {
  gesture?: GestureFactory;
}): Promise<void> {
  return isLazyGesture(tool.gesture)
    ? tool.gesture.preload()
    : Promise.resolve();
}

/** Fetch the handler code of every tool in `tools` (tests, and a host
 *  that wants every handler ready). */
export async function preloadToolGestures(
  tools: Iterable<{ gesture?: GestureFactory }>,
): Promise<void> {
  await Promise.all([...tools].map(preloadToolGesture));
}

/** The promise a stand-in handler settles with once its real handler has
 *  taken over (the spine re-reads the handler's `modifierHints` then), or
 *  null for a handler that is its own code. */
export function gestureReady(handler: GestureHandler): Promise<void> | null {
  return (handler as { [READY]?: Promise<void> })[READY] ?? null;
}

function standIn(loading: Promise<GestureFactory>): GestureHandler {
  let real: GestureHandler | null = null;
  let calls: Call[] | null = [];
  // A press recorded and not yet replayed: Escape belongs to it.
  let pressed = false;
  // Only activate (and a suspension) recorded: a switch away before the
  // code came need not make the handler at all.
  let acted = false;
  const forward = (call: Call) => {
    if (real) call(real);
    else calls?.push(call);
  };
  const handler: GestureHandler = {
    onActivate: (paged, reason) => forward((h) => h.onActivate(paged, reason)),
    onDeactivate: (reason) => {
      if (!real && !acted && reason === "switch") {
        calls = null;
        return;
      }
      forward((h) => h.onDeactivate(reason));
    },
    onPointerDown: (e) => {
      acted = true;
      if (!real) pressed = true;
      forward((h) => h.onPointerDown(e));
    },
    onPointerMove: (e) => {
      if (!real && !acted) return;
      forward((h) => h.onPointerMove(e));
    },
    onPointerUp: (e) => forward((h) => h.onPointerUp(e)),
    onKey: (e) => {
      acted = true;
      forward((h) => h.onKey?.(e));
    },
    cursorAt: (e) => real?.cursorAt?.(e),
    pressCursor: (e) => real?.pressCursor?.(e),
    renderOverlay: (ctx) => real?.renderOverlay?.(ctx),
    busy: () => (real ? real.busy?.() === true : pressed),
    finish: async () => {
      await ready;
      await real?.finish?.();
    },
    suspendsLosslessly: () => real?.suspendsLosslessly?.() === true,
    hints: (state) => real?.hints?.(state) ?? [],
    get modifierHints() {
      return real?.modifierHints;
    },
  };
  const ready = loading.then(
    (factory) => {
      const queued = calls;
      calls = null;
      if (!queued) return;
      real = factory();
      pressed = false;
      for (const call of queued) call(real);
    },
    (error: unknown) => {
      calls = null;
      pressed = false;
      console.error("paged: a tool's gesture handler failed to load", error);
    },
  );
  Object.defineProperty(handler, READY, { value: ready });
  return handler;
}
