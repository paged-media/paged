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

// Publication setup's Apply step (Direct Layout 18.05, 18.11): a section's
// fields read and write a DRAFT of the object model. A write stages its
// value, a read sees the staged value over the document's, and nothing
// reaches the document until Apply writes every staged value as ONE batch
// through the real model: one undo step. Cancel drops the draft. The fields
// themselves are the ordinary schema fields; only the model under them
// changes (`ObjectModelProvider`).

import { useState, useSyncExternalStore } from "react";

import {
  useObjectModel,
  type ShellObjectModelHost,
  type ShellObjectOp,
  type ShellObjectsSurface,
  type ShellObjectWriteResult,
} from "@paged-media/shell";

/** One staged value: the address and path it will write. */
export interface StagedValue {
  address: string;
  path: string;
  value: unknown;
}

export interface DraftObjects {
  /** The model the section's fields read and write. */
  readonly host: ShellObjectModelHost;
  /** The staged values, in the order they were first staged. */
  staged(): readonly StagedValue[];
  subscribe(listener: () => void): () => void;
  /** Drop every staged value. */
  clear(): void;
  /** Move the values staged for addresses `from` to each address of `to`
   *  (a target the user chose again after the old one left the document:
   *  Direct Layout 12.25). Values staged elsewhere stay. */
  retarget(from: readonly string[], to: readonly string[]): void;
  /** Write every staged value as one batch (one undo step); a write
   *  the document applied clears the draft, a refused one keeps it. */
  apply(label: string): Promise<ShellObjectWriteResult>;
}

const NOTHING: readonly StagedValue[] = [];
const key = (address: string, path: string) => `${address}\u0000${path}`;

export function createDraftObjects(base: ShellObjectModelHost): DraftObjects {
  const staged = new Map<string, StagedValue>();
  let snapshot = NOTHING;
  const listeners = new Set<() => void>();
  const changes = new Set<
    (e: { addresses: readonly string[]; origin: string }) => void
  >();
  const emit = (addresses: readonly string[]) => {
    snapshot = staged.size === 0 ? NOTHING : [...staged.values()];
    for (const l of listeners) l();
    for (const l of changes) l({ addresses, origin: "draft" });
  };
  const stage = (
    ops: readonly { address: string; path: string; value: unknown }[],
  ): ShellObjectWriteResult => {
    for (const o of ops)
      staged.set(key(o.address, o.path), {
        address: o.address,
        path: o.path,
        value: o.value,
      });
    emit(ops.map((o) => o.address));
    return { applied: true, undoSteps: 0 };
  };
  const real = base.objects;
  const objects: ShellObjectsSurface = {
    query: (selector, opts) => real.query(selector, opts),
    get: async (address, path) => {
      const s = staged.get(key(address, path));
      return s ? { kind: "value", value: s.value } : real.get(address, path);
    },
    set: async (address, path, value) => stage([{ address, path, value }]),
    batch: async (ops, opts) =>
      ops.every((o) => o.op === "set")
        ? stage(ops as Extract<ShellObjectOp, { op: "set" }>[])
        : real.batch(ops, opts),
    schema: (kind) => real.schema(kind),
    commands: () => real.commands(),
    invoke: (command, args) => real.invoke(command, args),
    onDidChange: (listener) => {
      changes.add(listener);
      const d = real.onDidChange(listener);
      return {
        dispose() {
          changes.delete(listener);
          d.dispose();
        },
      };
    },
  };
  // No `editValue`: a list edit then goes through the field's own commit,
  // an ordinary staged `set`.
  const host: ShellObjectModelHost = {
    objects,
    addressOf: (id) => base.addressOf(id),
  };
  if (base.isInferred) host.isInferred = (row) => base.isInferred!(row);
  if (base.wireOf) host.wireOf = (path) => base.wireOf!(path);
  if (base.elementIdOf) host.elementIdOf = (a) => base.elementIdOf!(a);
  return {
    host,
    staged: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    clear() {
      if (staged.size === 0) return;
      const addresses = [...staged.values()].map((s) => s.address);
      staged.clear();
      emit(addresses);
    },
    retarget(from, to) {
      const gone = new Set(from);
      const moving = [...staged.values()].filter((s) => gone.has(s.address));
      if (moving.length === 0) return;
      for (const s of moving) staged.delete(key(s.address, s.path));
      stage(
        to.flatMap((address) =>
          moving.map((s) => ({ address, path: s.path, value: s.value })),
        ),
      );
    },
    async apply(label) {
      const ops = snapshot.map((s): ShellObjectOp => ({
        op: "set",
        address: s.address,
        path: s.path,
        value: s.value,
      }));
      if (ops.length === 0) return { applied: true, undoSteps: 0 };
      const r = await real.batch(ops, { label });
      if (r.applied) {
        staged.clear();
        emit(ops.map((o) => (o as { address: string }).address));
      }
      return r;
    },
  };
}

/** A draft over the app's object model, for as long as that model stays
 *  the same (a new model starts a new draft), and its staged values. */
export function useDraftObjects(): {
  draft: DraftObjects | null;
  staged: readonly StagedValue[];
} {
  const base = useObjectModel();
  const [held, setHeld] = useState(() => ({
    base,
    draft: base ? createDraftObjects(base) : null,
  }));
  let current = held;
  if (held.base !== base) {
    current = { base, draft: base ? createDraftObjects(base) : null };
    setHeld(current);
  }
  const draft = current.draft;
  const staged = useSyncExternalStore(
    draft ? draft.subscribe : noSubscribe,
    draft ? draft.staged : noStaged,
  );
  return { draft, staged };
}

const noSubscribe = () => () => {};
const noStaged = () => NOTHING;
