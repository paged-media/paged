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

// Editor ADR 1204 (amendment 5) — a built-in's edit context whose work is a
// draft (extensions ADR 1116) lets the editor keep a copy of it beside the
// document's recovery copy, and takes it back after a restart. The document
// never has the draft before it is applied.
//
// Built-ins only: the contract knows nothing of it. The copy travels on the
// context's own contribution under a symbol, which the SDK's host carries
// along with the rest of it.

/** What a context answers about the draft it holds. */
export interface DraftCopy {
  /** 0 while nothing waits to be applied; another number after each edit. */
  revision(): number;
  /** The draft as bytes only this context reads, or null while it cannot be
   *  written out (another edit is open inside it). */
  take(): Promise<Uint8Array | null>;
  /** Entered on the element the draft was made on: put it back, waiting to
   *  be applied as it did. False when that is not possible. */
  restore(bytes: Uint8Array): Promise<boolean>;
  /** Hear that `revision` may have changed. */
  onDidChange(listener: () => void): { dispose(): void };
}

const DRAFT_COPY = Symbol("paged.draftCopy");

/** `contribution` with its draft's copy, to be registered as it is. */
export function withDraftCopy<T extends object>(
  contribution: T,
  copy: DraftCopy,
): T {
  return { ...contribution, [DRAFT_COPY]: copy };
}

/** The copy the context of `contribution` keeps, or null. */
export function draftCopyOf(
  contribution: object | null | undefined,
): DraftCopy | null {
  const held = contribution as { [DRAFT_COPY]?: DraftCopy } | null | undefined;
  return held?.[DRAFT_COPY] ?? null;
}

const MAGIC = 0x50445246; // "PDRF"

/** Several byte runs as one: their number and lengths, then the runs. */
export function packRuns(runs: readonly Uint8Array[]): Uint8Array {
  const head = 8 + runs.length * 4;
  const out = new Uint8Array(runs.reduce((n, r) => n + r.length, head));
  const view = new DataView(out.buffer);
  view.setUint32(0, MAGIC);
  view.setUint32(4, runs.length);
  let at = head;
  runs.forEach((run, i) => {
    view.setUint32(8 + i * 4, run.length);
    out.set(run, at);
    at += run.length;
  });
  return out;
}

/** What `packRuns` packed, or null when the bytes are not that. */
export function unpackRuns(bytes: Uint8Array): Uint8Array[] | null {
  if (bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const count = view.getUint32(4);
  let at = 8 + count * 4;
  if (view.getUint32(0) !== MAGIC || at > bytes.length) return null;
  const out: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const length = view.getUint32(8 + i * 4);
    if (at + length > bytes.length) return null;
    out.push(bytes.slice(at, at + length));
    at += length;
  }
  return at === bytes.length ? out : null;
}
