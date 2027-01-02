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
import { escapeKeyEvent } from "../interaction/escape-arbiter";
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
//
// A handler is a tool's own code, a plug-in's as often as not, and its
// throw is the end of that tool, not of the editor (editor ADR 208,
// amendment of 2026-12-30): most calls come from an effect, where an
// exception takes the whole shell down. Every call therefore goes through
// `run` (or `putDown`): a tool that throws is out of the hand, its drag is
// cancelled, and `onFailure` hears its name and the error, once.

/** A mounted tool. */
interface Mounted {
  id: ToolId;
  handler: GestureHandler;
}

/** A tool whose code threw. It is no longer mounted. */
export interface ToolFailure {
  readonly id: ToolId;
  readonly error: unknown;
}

export class GestureSpine {
  private current: Mounted | null = null;
  /** Handlers a spring-load suspended, innermost last. */
  private suspended: Mounted[] = [];
  /** The tool that took the press in progress (D-09: it may have been
   *  suspended since). */
  private press: Mounted | null = null;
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

  private readonly failureListeners = new Set<(f: ToolFailure) => void>();
  /** Calls `listener` for each tool whose code threw, after it is dropped.
   *  With no listener the failure goes to the console. */
  readonly onFailure = (listener: (f: ToolFailure) => void): (() => void) => {
    this.failureListeners.add(listener);
    return () => this.failureListeners.delete(listener);
  };
  private report(id: ToolId, error: unknown): void {
    const listeners = [...this.failureListeners];
    if (listeners.length === 0) console.error(`[tool:${id}] caught:`, error);
    for (const l of listeners) l({ id, error });
  }

  /** `code` of a mounted tool: its answer, or undefined when it threw (and
   *  is dropped) or when there is no tool. */
  private run<T>(
    tool: Mounted | null,
    code: (handler: GestureHandler) => T,
  ): T | undefined {
    if (!tool) return undefined;
    try {
      return code(tool.handler);
    } catch (error) {
      this.drop(tool, error);
      return undefined;
    }
  }

  /** Put a mounted tool down; false when that threw (and it is dropped). */
  private putDown(tool: Mounted, reason: DeactivateReason): boolean {
    try {
      tool.handler.onDeactivate(reason);
      return true;
    } catch (error) {
      this.drop(tool, error, true);
      return false;
    }
  }

  /** The end of a tool that threw. Its drag is cancelled (Escape commits
   *  nothing, INV-8) and it is put down, unless that is what threw; what
   *  it throws now is no news. The press stays its own: the release does
   *  not reach the tool that comes next (`pressOwner`). */
  private drop(tool: Mounted, error: unknown, ended = false): void {
    const last: Array<() => void> = [];
    if (this.press === tool)
      last.push(() => tool.handler.onKey?.(escapeKeyEvent()));
    if (!ended) last.push(() => tool.handler.onDeactivate("switch"));
    this.suspended = this.suspended.filter((s) => s !== tool);
    const inHand = this.current === tool;
    if (inHand) this.current = null;
    for (const step of last) {
      try {
        step();
      } catch {
        // Already named below.
      }
    }
    if (inHand) this.changed();
    this.report(tool.id, error);
  }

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
    this.swap(id, paged, reason, why);
    this.changed();
  }

  private swap(
    id: ToolId,
    paged: PagedEditor,
    reason: DeactivateReason,
    why: ActivateReason,
  ): void {
    const outgoing = this.current;
    if (outgoing && this.putDown(outgoing, reason) && reason === "suspend")
      this.suspended.push(outgoing);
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
    let handler: GestureHandler | undefined;
    try {
      handler = paged.registries.tools.get(id)?.gesture?.();
    } catch (error) {
      this.report(id, error);
    }
    if (!handler) return;
    const tool: Mounted = { id, handler };
    this.current = tool;
    this.run(tool, (h) => h.onActivate(this.live, why));
    // A handler whose code is still loading (lazy-gesture.ts) names its
    // modifiers once it is there: tell the hint strip. What was asked of it
    // meanwhile is replayed then, and may throw then.
    void gestureReady(handler)?.then(
      () => {
        if (this.current === tool) this.changed();
      },
      (error: unknown) => this.drop(tool, error),
    );
  }

  /** The handlers a spring-load holds, innermost last (diagnostics). */
  get suspendedIds(): ToolId[] {
    return this.suspended.map((s) => s.id);
  }

  /** Does the handler in hand hold something Escape would cancel (a Pen
   *  path between two clicks)? */
  busy(): boolean {
    return this.run(this.current, (h) => h.busy?.()) === true;
  }

  private held(): Mounted[] {
    return [...this.suspended, ...(this.current ? [this.current] : [])];
  }

  /** Does any handler, in hand or suspended, hold what no document has? */
  holdsWork(): boolean {
    return this.held().some((t) => this.run(t, (h) => h.busy?.()) === true);
  }

  /** Put that into the document (`GestureHandler.finish`). Rejects with the
   *  reason of the one that could not. */
  async finish(): Promise<void> {
    for (const tool of this.held()) await this.run(tool, (h) => h.finish?.());
  }

  /** Does the handler in hand declare that its drag suspends losslessly
   *  (D-09; `GestureHandler.suspendsLosslessly`)? */
  suspendsLosslessly(): boolean {
    return this.run(this.current, (h) => h.suspendsLosslessly?.()) === true;
  }

  /** The tool the press in progress belongs to: the one that took it,
   *  while it is still mounted (in hand or suspended); none once a switch
   *  has dropped it; the one in hand when no press was recorded. */
  private pressOwner(): Mounted | null {
    const owner = this.press;
    if (owner === null || owner === this.current) return this.current;
    return this.suspended.includes(owner) ? owner : null;
  }

  /** The press ends in `code` of the tool it belongs to. */
  private endPress(code: (handler: GestureHandler) => void): void {
    this.run(this.pressOwner(), code);
    this.press = null;
  }

  private dropSuspended(): void {
    const held = this.suspended;
    this.suspended = [];
    for (const s of held.reverse()) this.putDown(s, "switch");
  }

  /** Start the tool in hand over: what it was building ends, and what it
   *  holds of the document is read again. For a document that leaves the
   *  screen, and for the one that comes (editor ADR 1250). */
  renew(): void {
    const { current, latest } = this;
    if (!current || !latest) return this.dropSuspended();
    // One that throws as it is put down does not come back.
    if (this.takeDown("switch"))
      this.setEffectiveTool(current.id, latest, "switch", "document");
  }

  /** Tear down the current handler (e.g. on unmount). */
  clear(reason: DeactivateReason = "switch"): void {
    this.takeDown(reason);
  }

  /** {@link clear}; false when the tool in hand threw. */
  private takeDown(reason: DeactivateReason): boolean {
    this.press = null;
    const { current } = this;
    const well = current === null || this.putDown(current, reason);
    this.current = null;
    this.dropSuspended();
    this.changed();
    return well;
  }

  pointerDown(e: CanvasPointerEvent): void {
    this.press = this.current;
    this.run(this.current, (h) => h.onPointerDown(e));
  }
  /** A move reaches the handler in hand only: a suspended one hears none
   *  of the Hand's pan. */
  pointerMove(e: CanvasPointerEvent): void {
    this.run(this.current, (h) => h.onPointerMove(e));
  }
  /** The press's release, to the handler that took the press (D-09). */
  pointerUp(e: CanvasPointerEvent): void {
    this.endPress((h) => h.onPointerUp(e));
  }
  /** Cancel the press in progress: `escape` (an Escape key event) to the
   *  handler that took it, in hand or suspended — every handler's
   *  zero-mutation cancel (INV-8). */
  cancelPress(escape: KeyboardEvent): void {
    this.endPress((h) => h.onKey?.(escape));
  }
  key(e: KeyboardEvent): void {
    this.run(this.current, (h) => h.onKey?.(e));
  }
  cursorAt(e: CanvasPointerEvent) {
    return this.run(this.current, (h) => h.cursorAt?.(e));
  }
  /** The mounted handler's cursor while its press holds the pointer
   *  (`GestureHandler.pressCursor`), or undefined. */
  pressCursor(e: CanvasPointerEvent) {
    return this.run(this.current, (h) => h.pressCursor?.(e));
  }
}
