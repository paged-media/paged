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

// The panel lane's ENGINE: the real engine wasm, booted headless in this
// process (plugin-sdk's `loadHeadlessEngine`, the same `CanvasWorker`
// the editor's worker drives), behind an object shaped like the Worker
// the editor's `CanvasClient` talks to.
//
// The editor's client is NOT faked: panels get the real `CanvasClient`,
// constructed with `workerFactory: () => engineWorker`, so a panel's
// request goes through the client's real seq matching, edit tracking and
// listener fan-out, and arrives here as the same `{ kind: "channel",
// msg }` envelope the editor's worker receives. This file does what
// `src/worker/worker.ts` does with it: `handleMessage` for the JSON
// channel, `loadDocumentDirect` for the binary load,
// `mutateWithBytesDirect` for a mutation with its bytes, the shaper for the
// two measure kinds, and the resolver after a load or an edit. Nothing
// renders: the GPU / tile paths answer "no image".
//
// Every channel message is RECORDED before the engine sees it. That log
// is what a panel test asserts: the exact wire payload a control sent.
// Replies are delivered on a later microtask, never inside postMessage,
// as a real worker's are.

import type {
  HeadlessCanvasWorker,
  LoadedEngine,
} from "@paged-media/plugin-sdk";
import { loadHeadlessEngine } from "@paged-media/plugin-sdk";

/** One JSON-channel message the client posted, as the engine got it. */
export interface WireMessage {
  seq: number;
  /** The document it addresses; none: the active one. */
  doc?: string;
  kind: string;
  payload?: unknown;
}

/** A FRESH engine (an empty model) for every mount. The wasm module is
 *  instantiated once per process; later calls only construct a new
 *  `CanvasWorker` over it, so a mount costs a constructor, not a boot. */
export function headlessEngine(): Promise<LoadedEngine> {
  return loadHeadlessEngine();
}

type Listener = (event: MessageEvent) => void;

/** A Worker-shaped door to the in-process engine. */
export class EngineWorker {
  /** Every JSON-channel message, in the order the client posted them. */
  readonly sent: WireMessage[] = [];
  /** The resolver's last pass (TOC, cross-references), as posted. */
  lastResolution: unknown = null;
  /** Message kinds the engine answered with a dispatch error. */
  readonly errors: Array<{ kind: string; details: string }> = [];
  private readonly listeners = new Map<string, Set<Listener>>();
  private inFlight = 0;
  private terminated = false;

  constructor(private readonly engine: HeadlessCanvasWorker) {}

  /** Messages posted and not yet answered. */
  get busy(): boolean {
    return this.inFlight > 0;
  }

  addEventListener(type: string, listener: Listener): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** The worker fails as a real one does (an uncaught error in its
   *  scope): its "error" listeners hear it, and it answers nothing more. */
  crash(message: string): void {
    const event = { message } as unknown as MessageEvent;
    for (const l of this.listeners.get("error") ?? []) l(event);
    this.terminated = true;
  }

  postMessage(data: unknown, _transfer?: unknown): void {
    if (this.terminated) return;
    this.inFlight += 1;
    queueMicrotask(() => {
      try {
        this.dispatch(data as Incoming);
      } finally {
        this.inFlight -= 1;
      }
    });
  }

  private emit(data: unknown): void {
    if (this.terminated) return;
    const event = { data } as MessageEvent;
    for (const l of this.listeners.get("message") ?? []) l(event);
  }

  private dispatch(data: Incoming): void {
    switch (data.kind) {
      case "cameraSab":
      case "gestureSab":
      case "attachCanvas":
      case "resizeCanvas":
        return;
      case "journalDrain":
        this.emit({
          kind: "journalDrainReply",
          seq: data.seq,
          entries: [],
          ledger: [],
          epochWallMs: 0,
        });
        return;
      case "renderPageVelloPng":
        this.emit({ kind: "velloPngReply", seq: data.seq, pngBytes: null });
        return;
      case "direct": {
        // A mutation with its bytes beside it (Relink, a placed file): the
        // engine's binary door, as src/worker/worker.ts calls it.
        const direct = this.engine as unknown as {
          mutateWithBytesDirect?(
            seq: number,
            mutationJson: string,
            bytes: Uint8Array,
            doc?: string,
          ): string;
          amendWithBytesDirect?(
            seq: number,
            appliedSeq: number,
            mutationJson: string,
            bytes: Uint8Array,
            doc?: string,
          ): string;
        };
        if (data.op === "mutateWithBytes" && direct.mutateWithBytesDirect) {
          const reply = JSON.parse(
            direct.mutateWithBytesDirect(
              data.seq,
              data.mutationJson!,
              data.bytes!,
              data.doc ?? undefined,
            ),
          ) as { kind: string };
          this.emit(reply);
          if (reply.kind === "mutationApplied") this.resolve();
          return;
        }
        // A bundle's container part (host.parts), as the real worker writes
        // and reads it.
        const parts = this.engine as unknown as {
          writePagedPartDirect?(
            seq: number,
            path: string,
            caller: string | undefined,
            bytes: Uint8Array,
            doc?: string,
          ): string;
          readPagedPartDirect?(
            path: string,
            doc?: string,
          ): Uint8Array | undefined;
        };
        if (data.op === "writePagedPart" && parts.writePagedPartDirect) {
          this.emit(
            JSON.parse(
              parts.writePagedPartDirect(
                data.seq,
                data.path!,
                data.caller ?? undefined,
                data.bytes!,
                data.doc ?? undefined,
              ),
            ),
          );
          return;
        }
        if (data.op === "readPagedPart" && parts.readPagedPartDirect) {
          const bytes =
            parts.readPagedPartDirect(data.path!, data.doc ?? undefined) ??
            null;
          this.emit({ kind: "directBytesReply", seq: data.seq, bytes });
          return;
        }
        // A frame's placed picture, as the real worker reads it.
        const pictures = this.engine as unknown as {
          placedAssetBytesDirect?(elementId: string): unknown;
          pictureInfoDirect?(bytes: Uint8Array, page?: number): unknown;
        };
        if (data.op === "placedAssetBytes" && pictures.placedAssetBytesDirect) {
          const asset = pictures.placedAssetBytesDirect(data.elementId!);
          this.emit({
            kind: "directBytesReply",
            seq: data.seq,
            asset: asset ?? null,
          });
          return;
        }
        // What a file is as a picture (engine ADR 1537).
        if (data.op === "pictureInfo" && pictures.pictureInfoDirect) {
          this.emit({
            kind: "directBytesReply",
            seq: data.seq,
            asset:
              pictures.pictureInfoDirect(data.bytes!, data.page ?? undefined) ??
              null,
          });
          return;
        }
        // The same, applied into the undo step `appliedSeq` names.
        if (data.op === "amendWithBytes" && direct.amendWithBytesDirect) {
          const reply = JSON.parse(
            direct.amendWithBytesDirect(
              data.seq,
              data.appliedSeq!,
              data.mutationJson!,
              data.bytes!,
              data.doc ?? undefined,
            ),
          ) as { kind: string };
          this.emit(reply);
          if (reply.kind === "mutationApplied") this.resolve();
          return;
        }
        // A face, as bytes (editor ADR 1250, decision 5).
        const faces = this.engine as unknown as {
          registerFontDirect?(
            seq: number,
            family: string,
            style: string | undefined,
            bytes: Uint8Array,
            scope: string | undefined,
            doc: string | undefined,
          ): string;
        };
        if (data.op === "registerFont" && faces.registerFontDirect) {
          this.emit(
            JSON.parse(
              faces.registerFontDirect(
                data.seq,
                data.family!,
                data.style ?? undefined,
                data.bytes!,
                data.scope ?? undefined,
                data.doc ?? undefined,
              ),
            ),
          );
          return;
        }
        this.emit({ kind: "directBytesReply", seq: data.seq, bytes: null });
        return;
      }
      case "loadDocumentBinary": {
        // With the document it replaces, or `add` beside the open ones
        // (engine ADR 1396), which the headless engine's type leaves out.
        const load = this.engine as unknown as {
          loadDocumentDirect(
            seq: number,
            bytes: Uint8Array,
            font?: Uint8Array,
            cmykIccProfile?: Uint8Array,
            firstPages?: Uint32Array,
            doc?: string,
            open?: string,
          ): string;
        };
        const replyJson = load.loadDocumentDirect(
          data.seq,
          data.bytes,
          data.font ?? undefined,
          data.cmykIccProfile ?? undefined,
          // Composed whole: nothing here runs the worker's composition loop.
          undefined,
          data.doc ?? undefined,
          data.open ?? undefined,
        );
        this.emit({
          kind: "loadDocumentBinaryReply",
          seq: data.seq,
          replyJson,
        });
        this.resolve();
        return;
      }
      case "channel":
        this.channel(data.msg);
        return;
    }
  }

  private channel(msg: WireMessage & { protocol?: number }): void {
    this.sent.push({
      seq: msg.seq,
      ...(msg.doc ? { doc: msg.doc } : {}),
      kind: msg.kind,
      payload: msg.payload,
    });
    const protocol = this.engine.protocolVersion;
    if (msg.kind === "requestMeasureText") {
      const p = msg.payload as MeasurePayload;
      const m = this.engine.measureText?.(
        p.family,
        p.style ?? null,
        p.text,
        p.sizePt,
      );
      this.emit({
        seq: msg.seq,
        protocol,
        kind: "measureTextResult",
        payload: m ?? { advance: 0, ascender: 0, descender: 0 },
      });
      return;
    }
    if (msg.kind === "requestMeasureTextBatch") {
      const p = msg.payload as MeasurePayload & { texts: string[] };
      const zero = { advance: 0, ascender: 0, descender: 0 };
      const metrics = p.texts.map(
        (t) =>
          this.engine.measureText?.(p.family, p.style ?? null, t, p.sizePt) ??
          zero,
      );
      this.emit({
        seq: msg.seq,
        protocol,
        kind: "measureTextBatchResult",
        payload: { metrics },
      });
      return;
    }
    let replyJson: string;
    try {
      replyJson = this.engine.handleMessage(JSON.stringify(msg));
    } catch (err) {
      const details = `channel: ${String(err)}`;
      this.errors.push({ kind: msg.kind, details });
      this.emit({
        seq: msg.seq,
        protocol,
        kind: "warning",
        payload: { kind: "dispatchError", details },
      });
      return;
    }
    if (!replyJson) return;
    const reply = JSON.parse(replyJson) as { kind: string };
    this.emit(reply);
    if (
      reply.kind === "documentLoaded" ||
      reply.kind === "mutationApplied" ||
      reply.kind === "undoApplied" ||
      reply.kind === "redoApplied" ||
      reply.kind === "scriptResult"
    ) {
      this.resolve();
    }
  }

  /** The worker's resolver pass (TOC, cross-references) after a change. */
  private resolve(): void {
    const json = this.engine.runResolveJson();
    if (!json) return;
    this.lastResolution = JSON.parse(json) as unknown;
    this.emit({
      seq: null,
      protocol: this.engine.protocolVersion,
      kind: "resolutionDone",
      // The resolver reads the active document (engine ADR 1396).
      ...(this.activeDoc ? { doc: this.activeDoc } : {}),
      payload: this.lastResolution,
    });
  }

  private get activeDoc(): string | undefined {
    return (
      this.engine as unknown as { activeDocument?(): string | undefined }
    ).activeDocument?.();
  }
}

interface MeasurePayload {
  family: string;
  style?: string | null;
  text: string;
  sizePt: number;
}

type Incoming =
  | { kind: "cameraSab" | "gestureSab" | "attachCanvas" | "resizeCanvas" }
  | { kind: "journalDrain" | "renderPageVelloPng"; seq: number }
  | {
      kind: "direct";
      seq: number;
      op?: string;
      appliedSeq?: number;
      mutationJson?: string;
      bytes?: Uint8Array;
      path?: string;
      caller?: string | null;
      elementId?: string;
      page?: number | null;
      family?: string;
      style?: string | null;
      scope?: string | null;
      doc?: string | null;
    }
  | {
      kind: "loadDocumentBinary";
      seq: number;
      bytes: Uint8Array;
      font: Uint8Array | null;
      cmykIccProfile: Uint8Array | null;
      doc?: string | null;
      open?: "add" | null;
    }
  | { kind: "channel"; msg: WireMessage & { protocol?: number } };
