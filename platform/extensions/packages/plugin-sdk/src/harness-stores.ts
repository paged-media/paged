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

// The headless host's backends that need no engine: the stores and hooks a
// browser would back (saves, tool options, blobs, the clipboard, secrets),
// in memory, so a bundle's tests exercise those doors without one.

import type {
  ClipboardPayload,
  ToolSettingValue,
  WillSaveEvent,
} from "@paged-media/plugin-api";

import type {
  BlobStore,
  ClipboardBackend,
  SecretStoreBackend,
  ToolSettingsBackend,
  WillSaveBackend,
} from "./host-impl.js";

/** A headless will-save registry: listeners register per plugin and
 *  `fire()` awaits them all, the way the editor's save path does — so a
 *  bundle's commit-before-save is assertable without an editor. It rejects
 *  with the first failure once all of them are done. */
export function inMemoryWillSave(): WillSaveBackend & {
  fire(event?: Partial<WillSaveEvent>): Promise<void>;
  count(): number;
} {
  const listeners = new Set<(e: WillSaveEvent) => Promise<void>>();
  return {
    register(_pluginId, listener) {
      listeners.add(listener);
      return { dispose: () => void listeners.delete(listener) };
    },
    async fire(event) {
      const done = await Promise.allSettled(
        [...listeners].map((l) => l({ format: "paged", ...event })),
      );
      const failed = done.find((r) => r.status === "rejected");
      if (failed) throw failed.reason;
    },
    count: () => listeners.size,
  };
}

/** A headless tool-options store: what the editor's tool-options UI would
 *  hold, settable from a test with `set`. */
export function inMemoryToolSettings(): ToolSettingsBackend & {
  set(toolId: string, key: string, value: ToolSettingValue): void;
} {
  const values = new Map<string, Record<string, ToolSettingValue>>();
  const subs = new Map<string, Set<() => void>>();
  return {
    get: (toolId) => ({ ...(values.get(toolId) ?? {}) }),
    subscribe(toolId, listener) {
      const set = subs.get(toolId) ?? new Set();
      set.add(listener);
      subs.set(toolId, set);
      return () => void set.delete(listener);
    },
    set(toolId, key, value) {
      values.set(toolId, { ...(values.get(toolId) ?? {}), [key]: value });
      for (const l of subs.get(toolId) ?? []) l();
    },
  };
}

/** A headless in-memory `BlobStore` — per-plugin byte maps, so the
 *  conformance harness exercises `host.blob` (K-4 / S-08) without OPFS.
 *  Default-injected so `supports("storage.blob@1")` is true headlessly. */
export function inMemoryBlobStore(): BlobStore {
  const byPlugin = new Map<string, Map<string, Uint8Array>>();
  const dir = (id: string) => {
    let d = byPlugin.get(id);
    if (!d) byPlugin.set(id, (d = new Map()));
    return d;
  };
  return {
    async write(id, key, bytes) {
      dir(id).set(key, bytes.slice());
    },
    async read(id, key) {
      const v = dir(id).get(key);
      return v ? v.slice() : null;
    },
    async delete(id, key) {
      dir(id).delete(key);
    },
    async keys(id) {
      return Array.from(dir(id).keys());
    },
    async used(id) {
      let n = 0;
      for (const v of dir(id).values()) n += v.byteLength;
      return n;
    },
  };
}

/** A headless in-memory `ClipboardBackend` — a single shared payload slot,
 *  so the conformance harness exercises `host.clipboard` (K-6 / S-14)
 *  without a real system clipboard. Default-injected so
 *  `supports("clipboard@1")` is true headlessly. Round-trips the payload
 *  by value (a fresh object on read) so a consumer test can't mutate the
 *  stored copy. */
export function inMemoryClipboard(): ClipboardBackend {
  let slot: ClipboardPayload | null = null;
  return {
    // Carries the svg half (extensions ADR 341), so `clipboard.svg@1`
    // holds headlessly.
    svg: true,
    async read() {
      if (!slot) return null;
      // Clone so the reader can't mutate the stored grid.
      return {
        ...(slot.text !== undefined ? { text: slot.text } : {}),
        ...(slot.tabular
          ? { tabular: { rows: slot.tabular.rows.map((r) => [...r]) } }
          : {}),
        ...(slot.svg !== undefined ? { svg: slot.svg } : {}),
      };
    },
    async write(payload) {
      // HOST-3: a grid copy that brings no text gets its TSV text half
      // (tabs between cells, newlines between rows), as the editor's
      // backend writes it, so a paste into a plain editor lands something.
      const text =
        payload.text ??
        payload.tabular?.rows.map((r) => r.join("\t")).join("\n");
      slot = {
        ...(text !== undefined ? { text } : {}),
        ...(payload.tabular
          ? { tabular: { rows: payload.tabular.rows.map((r) => [...r]) } }
          : {}),
        ...(payload.svg !== undefined ? { svg: payload.svg } : {}),
      };
    },
  };
}

/** A headless in-memory `SecretStoreBackend` (D-11; rfc-credential-store) —
 *  per-plugin `ref→secret` maps, so the conformance harness exercises
 *  `host.secrets` set/exists/forget without a real keychain. Default-
 *  injected so `supports("secrets@1")` is true headlessly. It STORES the
 *  secret silently (no prompt) — the prompt is the EDITOR backing's job
 *  ("via host UI only"); a headless driver has no UI. Critically there is
 *  NO read-back path here either: the map is write-only from the door's
 *  perspective (`exists` is the only observation), upholding the no-`get`
 *  trust line even in the reference backing. */
export function inMemorySecretStore(): SecretStoreBackend {
  const byPlugin = new Map<string, Set<string>>();
  const dir = (id: string) => {
    let d = byPlugin.get(id);
    if (!d) byPlugin.set(id, (d = new Set()));
    return d;
  };
  return {
    async set(id, ref, _secret) {
      // The secret value is intentionally NOT retained by the harness —
      // only the fact that the ref is "held" — so a test can never recover
      // it (the no-get invariant, end to end).
      dir(id).add(ref);
    },
    async exists(id, ref) {
      return dir(id).has(ref);
    },
    async forget(id, ref) {
      dir(id).delete(ref);
    },
  };
}
