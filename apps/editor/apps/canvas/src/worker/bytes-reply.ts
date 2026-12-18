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

// Bytes the worker answers with, as a typed array whose buffer moves to the
// main thread. A `postMessage` transfer list takes the whole ArrayBuffer of
// each entry and leaves it detached here, so only a buffer the reply alone
// owns may be listed: a view onto wasm memory (which cannot be transferred
// at all), onto shared memory, or onto part of a larger buffer is copied
// out once first.
//
// No imports: the worker loads this without the shell or React.

/** `bytes` on an ArrayBuffer of exactly its own extent: itself when it
 *  already spans one, else a copy. The result's buffer is safe to
 *  transfer when the caller does not use `bytes` afterwards. */
export function ownedBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const whole =
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength;
  return whole ? (bytes as Uint8Array<ArrayBuffer>) : bytes.slice();
}

/** The reply to `renderPageVelloPng`, as the client's `requestVelloPng`
 *  reads it. */
export interface VelloPngReply {
  kind: "velloPngReply";
  seq: number;
  pngBytes: Uint8Array | null;
}

/** The `velloPngReply` for `png` (the readback's PNG, absent when the GPU
 *  gave none) and the transfer list to post it with: the bytes cross as a
 *  `Uint8Array` on a moved buffer, never as a `number[]`. */
export function velloPngReply(
  seq: number,
  png: Uint8Array | null | undefined,
): { message: VelloPngReply; transfer: Transferable[] } {
  const pngBytes = png ? ownedBytes(png) : null;
  return {
    message: { kind: "velloPngReply", seq, pngBytes },
    transfer: pngBytes ? [pngBytes.buffer] : [],
  };
}

/** The requests whose reply carries a file the worker hands over as bytes:
 *  the exports. (A snapshot's `pngBytes` stays a `number[]`: its callers
 *  read the reply's own shape.) */
export const DETACHED_REPLY_KINDS: ReadonlySet<string> = new Set([
  "exportPdfFinish",
  "exportIdml",
  "exportPaged",
  "exportSwatchLibrary",
  // v92 — a package's files, one buffer.
  "requestPackagePlan",
]);

/** The part of the engine the detached door needs. The two detached
 *  methods are optional: a wasm without them answers through
 *  `handleMessage`, bytes inline. */
export interface DetachedDoor {
  handleMessage(messageJson: string): string;
  /** `handleMessage`, but an export's bytes stay behind: the reply's byte
   *  field is empty and `detached` names it and its length. */
  handleMessageDetached?(messageJson: string): string;
  /** The bytes of the last detached reply, once. */
  takeDetachedBytes?(): Uint8Array | undefined;
}

/** A reply envelope as parsed JSON, with the door's `detached` note. */
interface DetachedEnvelope {
  kind: string;
  payload?: Record<string, unknown>;
  detached?: { field: string; len: number };
}

/**
 * Answer `messageJson` (one of `DETACHED_REPLY_KINDS`) with the export's
 * bytes as a `Uint8Array` in the reply's own byte field (`pdfBytes`,
 * `idmlBytes`, `bytes`, `aseBytes`) and its buffer in the transfer list:
 * the file never becomes JSON text, where a `number[]` costs several times
 * its size and a large PDF passes the string limit. `reply` is the same
 * envelope `handleMessage` answers otherwise; `null` when the engine
 * answered nothing. Throws when the door names bytes it does not hand out
 * (the reply would be a file with nothing in it).
 */
export function answerDetached(
  door: DetachedDoor,
  messageJson: string,
): { reply: unknown; transfer: Transferable[] } | null {
  if (!door.handleMessageDetached || !door.takeDetachedBytes) {
    const replyJson = door.handleMessage(messageJson);
    return replyJson ? { reply: JSON.parse(replyJson), transfer: [] } : null;
  }
  const replyJson = door.handleMessageDetached(messageJson);
  if (!replyJson) return null;
  const reply = JSON.parse(replyJson) as DetachedEnvelope;
  const note = reply.detached;
  if (!note) return { reply, transfer: [] };
  delete reply.detached;
  const taken = door.takeDetachedBytes();
  if (!taken || taken.byteLength !== note.len || !reply.payload) {
    throw new Error(
      `detached reply ${reply.kind}: ${note.len} bytes of ${note.field} named, ${taken?.byteLength ?? "none"} handed out`,
    );
  }
  const bytes = ownedBytes(taken);
  reply.payload[note.field] = bytes;
  return { reply, transfer: [bytes.buffer] };
}
