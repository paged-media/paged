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

import type { ModifierHint } from "@paged-media/plugin-api";
import type { PagedEditor } from "../state/paged-editor";
import type { ToolId } from "../registries/tool";
import type {
  CanvasPointerEvent,
  ActivateReason,
  DeactivateReason,
  GestureHandler,
} from "./gesture-handler";
import { gestureReady } from "./lazy-gesture";

// Concept 1 (Phase 2) — the gesture spine. Framework-agnostic: it
// owns the mounted GestureHandler and swaps it when the effective tool
// changes, deactivating the OUTGOING handler before activating the
// INCOMING one (AC 6). The canvas app drives it via `useGestureSpine`,
// feeding pointer events already resolved to document coordinates.
//
// A spring-load (`reason: "suspend"`, holding Space for the Hand) does not
// drop the outgoing handler: it is kept on a STACK, with whatever it was
// building (a Pen path between two clicks), and the SAME handler is the
// one in hand again when the override is released — not a fresh one that
// forgot the path (the interaction contract's RegisteredGestureAdapter,
// editor ADR 1210, IC4). A permanent switch ends every suspended handler
// too. A suspension lands mid-drag only for a handler that declares it
// lossless (`suspendsLosslessly`, D-09); for any other the spring-load
// waits until the drag settles. The press's release and cancel go to the
// handler that took the press, in hand or suspended, so a drag suspended
// mid-press still ends in the handler that began it.

export class GestureSpine {
  private current: { id: ToolId; handler: GestureHandler } | null = null;
  /** Handlers a spring-load suspended, innermost last. */
  private suspended: Array<{ id: ToolId; handler: GestureHandler }> = [];
  /** The handler that took the press in progress (D-09: it may have been
   *  suspended since). */
  private press: GestureHandler | null = null;
  /** The editor handle as of the latest render. */
  private latest: PagedEditor | null = null;
  /**
   * The handle a handler is activated with: LIVE, every member read
   * from the latest render's editor. A `PagedEditor` is one render's
   * snapshot, so a handler holding the one it was activated with read
   * the selection (and camera, and settings) of the moment the tool was
   * picked: with Rotate held, a selection made in the Layers panel or
   * by Select All was ignored and the drag rotated the old one (GM-2).
   */
  private readonly live: PagedEditor = new Proxy({} as PagedEditor, {
    get: (_target, key) => {
      const editor = this.latest;
      return editor ? Reflect.get(editor, key) : undefined;
    },
    has: (_target, key) => (this.latest ? key in this.latest : false),
  });

  /** Record the latest render's editor handle; handlers see it at once. */
  setEditor(paged: PagedEditor): void {
    this.latest = paged;
  }

  get activeId(): ToolId | null {
    return this.current?.id ?? null;
  }

  private readonly listeners = new Set<() => void>();
  /** Calls `listener` when the handler in hand changes. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private changed(): void {
    for (const l of [...this.listeners]) l();
  }
  /** What the modifiers do with the handler in hand (its contract's
   *  `modifierHints`; IC10), or null when it names none. */
  readonly modifierHints = (): readonly ModifierHint[] | null =>
    this.current?.handler.modifierHints ?? null;

  hasActive(): boolean {
    return this.current !== null;
  }

  /**
   * Make `id` the effective tool. Idempotent for the same id (cheap on
   * frequent spring-load). Deactivates the outgoing handler first, then
   * activates the incoming one if it carries a `gesture()` factory;
   * tools without a handler leave the spine empty (the legacy pointer
   * path handles them).
   */
  setEffectiveTool(
    id: ToolId,
    paged: PagedEditor,
    reason: DeactivateReason,
    why: ActivateReason = "pick",
  ): void {
    this.latest = paged;
    // A permanent switch ends what every suspended handler was building.
    if (reason === "switch") this.dropSuspended();
    if (this.current?.id === id) return;
    try {
      this.swap(id, paged, reason, why);
    } finally {
      this.changed();
    }
  }

  private swap(
    id: ToolId,
    paged: PagedEditor,
    reason: DeactivateReason,
    why: ActivateReason,
  ): void {
    if (this.current) {
      this.current.handler.onDeactivate(reason);
      if (reason === "suspend") this.suspended.push(this.current);
    }
    this.current = null;
    // A released override hands back the handler it suspended.
    if (reason === "suspend") {
      let at = this.suspended.length - 1;
      while (at >= 0 && this.suspended[at]!.id !== id) at--;
      if (at >= 0) {
        this.current = this.suspended[at]!;
        this.suspended.splice(at, 1);
        return;
      }
    }
    const handler = paged.registries.tools.get(id)?.gesture?.();
    if (handler) {
      handler.onActivate(this.live, why);
      this.current = { id, handler };
      // A handler whose code is still loading (lazy-gesture.ts) names its
      // modifiers once it is there: tell the hint strip.
      void gestureReady(handler)?.then(() => {
        if (this.current?.handler === handler) this.changed();
      });
    }
  }

  /** The handlers a spring-load holds, innermost last (diagnostics). */
  get suspendedIds(): ToolId[] {
    return this.suspended.map((s) => s.id);
  }

  /** Does the handler in hand hold something Escape would cancel (a Pen
   *  path between two clicks)? */
  busy(): boolean {
    return this.current?.handler.busy?.() === true;
  }

  /** Does the handler in hand declare that its drag suspends losslessly
   *  (D-09; `GestureHandler.suspendsLosslessly`)? */
  suspendsLosslessly(): boolean {
    return this.current?.handler.suspendsLosslessly?.() === true;
  }

  /** The handler the press in progress belongs to: the one that took it,
   *  while it is still mounted (in hand or suspended); none once a switch
   *  has dropped it; the one in hand when no press was recorded. Clears
   *  the press. */
  private takePress(): GestureHandler | null {
    const owner = this.press;
    this.press = null;
    const inHand = this.current?.handler ?? null;
    if (owner === null || owner === inHand) return inHand;
    return this.suspended.some((s) => s.handler === owner) ? owner : null;
  }

  private dropSuspended(): void {
    const held = this.suspended;
    this.suspended = [];
    for (const s of held.reverse()) s.handler.onDeactivate("switch");
  }

  /** Start the tool in hand over: what it was building ends, and what it
   *  holds of the document is read again. For a document that leaves the
   *  screen, and for the one that comes (editor ADR 1250). */
  renew(): void {
    const { current, latest } = this;
    if (!current || !latest) return this.dropSuspended();
    this.clear("switch");
    this.setEffectiveTool(current.id, latest, "switch", "document");
  }

  /** Tear down the current handler (e.g. on unmount). */
  clear(reason: DeactivateReason = "switch"): void {
    this.press = null;
    if (this.current) {
      this.current.handler.onDeactivate(reason);
      this.current = null;
    }
    this.dropSuspended();
    this.changed();
  }

  pointerDown(e: CanvasPointerEvent): void {
    this.press = this.current?.handler ?? null;
    this.current?.handler.onPointerDown(e);
  }
  /** A move reaches the handler in hand only: a suspended one hears none
   *  of the Hand's pan. */
  pointerMove(e: CanvasPointerEvent): void {
    this.current?.handler.onPointerMove(e);
  }
  /** The press's release, to the handler that took the press (D-09). */
  pointerUp(e: CanvasPointerEvent): void {
    this.takePress()?.onPointerUp(e);
  }
  /** Cancel the press in progress: `escape` (an Escape key event) to the
   *  handler that took it, in hand or suspended — every handler's
   *  zero-mutation cancel (INV-8). */
  cancelPress(escape: KeyboardEvent): void {
    this.takePress()?.onKey?.(escape);
  }
  key(e: KeyboardEvent): void {
    this.current?.handler.onKey?.(e);
  }
  cursorAt(e: CanvasPointerEvent) {
    return this.current?.handler.cursorAt?.(e);
  }
  /** The mounted handler's cursor while its press holds the pointer
   *  (`GestureHandler.pressCursor`), or undefined. */
  pressCursor(e: CanvasPointerEvent) {
    return this.current?.handler.pressCursor?.(e);
  }
}
