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
// The deck as its Rust model sees it (`slide-model`, slide ADR 729): one
// implementation of the module's objects and commands, which the application
// host calls directly. The model holds no document. It says what it needs
// read; this file reads it through the host's doors and asks again, applies
// what the model writes as one undo step, and answers what it says then.

import { bytesToBase64, hostHere } from "@paged-media/helpers";
import type {
  Address,
  BundleHost,
  CollectionName,
  ElementId,
  MutationInput,
  ObjectErrorCode,
  ObjectValue,
} from "@paged-media/plugin-api";
import {
  fromElementId,
  parseAddress,
  toElementId,
} from "@paged-media/plugin-sdk";

import { changed, edit } from "./edit.js";
import type { GalleryTheme, SlideEngine } from "./engine.js";

const PLUGIN_ID = "media.paged.slide";
const REPORT_PART = "import/report.json";

type Read =
  | "deckLabel"
  | "report"
  | "tree"
  | { collection: CollectionName }
  | { geometry: ElementId[] }
  | { story: string };

export type Ask =
  | { get: { kind: string; id: string; path: string } }
  | { list: { kind: string; within: string | null } }
  | { write: { ops: unknown[] } }
  | { run: { command: string; args: object } };

type Then =
  | "applied"
  | { value: unknown }
  | { slide: string }
  | { item: string }
  | { run: { command: string; args: object } };

interface Write {
  ops: MutationInput[];
  /** The command's file belongs to the operation with room for bytes. */
  bytes?: boolean;
  then: Then;
}

type Step =
  | { read: Read[] }
  | { write: Write }
  | { done: unknown }
  | { refused: { code: ObjectErrorCode; reason: string } };

/** What the model is told besides the document. */
interface Around {
  active: string | null;
  now: string;
  themes: readonly GalleryTheme[];
}

export interface DeckModelOptions {
  engine(): Promise<SlideEngine>;
  /** The active slide's page id, or null. */
  activePage(): string | null;
  /** The themes read from files in this session. */
  themes?(): readonly GalleryTheme[];
}

/** Why the model does not do it, with the host's code for it. */
export class DeckRefusal extends Error {
  constructor(
    readonly code: ObjectErrorCode,
    readonly reason: string,
  ) {
    super(`${code}: ${reason}`);
  }
}

export class DeckModel {
  constructor(
    private readonly host: BundleHost,
    private readonly options: DeckModelOptions,
  ) {}

  /** A property of one of the deck's objects. */
  async get(kind: string, id: string, path: string): Promise<ObjectValue> {
    return (await this.ask({ get: { kind, id, path } })) as ObjectValue;
  }

  /** The ids of a kind's objects. */
  async list(kind: string, within: string | null): Promise<string[]> {
    if (!(await this.maybeDeck())) return [];
    return (await this.ask({ list: { kind, within } })) as string[];
  }

  /** The operations that carry out `ops` on the deck's objects. */
  async plan(ops: unknown[]): Promise<MutationInput[]> {
    const step = await this.step(this.host, { write: { ops } });
    return "write" in step ? step.write.ops : [];
  }

  /**
   * Run the command `command` (its id without the module's prefix) on the
   * document on screen, or on the one `here` is kept on. `bytes` is the file
   * it brings.
   */
  async run<T>(
    command: string,
    args: object = {},
    here = hostHere(this.host),
    bytes?: Uint8Array,
  ): Promise<T> {
    return (await this.ask({ run: { command, args } }, here, bytes)) as T;
  }

  /** {@link run} for a panel: null where the model refuses, the reason
   *  logged. */
  async attempt<T>(
    command: string,
    args: object = {},
    here?: BundleHost,
    bytes?: Uint8Array,
  ): Promise<T | null> {
    try {
      return await this.run<T>(command, args, here, bytes);
    } catch (e) {
      this.host.log.warn(
        `paged.slide ${command}: ${e instanceof Error ? e.message : String(e)}`,
      );
      return null;
    }
  }

  /** Set properties of slides, in one undo step. Whether anything changed. */
  async write(
    sets: readonly { slide: string; path: string; value: unknown }[],
    here = hostHere(this.host),
  ): Promise<boolean> {
    if (sets.length === 0) return false;
    const ops = sets.map(({ slide, path, value }) => ({
      op: "set",
      address: `plugin:${PLUGIN_ID}/slide/${slide}`,
      path,
      value,
    }));
    const step = await this.step(here, { write: { ops } });
    const batch = "write" in step ? step.write.ops : [];
    if (batch.length === 0) return false;
    const mutation = { op: "batch", args: { ops: batch } } as MutationInput;
    return changed(await edit(here, batch.length === 1 ? batch[0]! : mutation));
  }

  /** Whether the document can be a deck at all: every other one is told so
   *  without the module's engine. */
  private async maybeDeck(): Promise<boolean> {
    const { document, parts } = this.host;
    if (await document.getDocumentMetadata().catch(() => null)) return true;
    type Row = { pluginMetadata?: { key: string }[] };
    const pages = await document.collection<Row>("pages");
    const own = `x-paged:${PLUGIN_ID}`;
    if (pages.some((p) => p.pluginMetadata?.some((m) => m.key === own)))
      return true;
    if (!this.host.supports("storage.parts@1")) return false;
    return (await parts.read(REPORT_PART).catch(() => null)) !== null;
  }

  private async ask(
    ask: Ask,
    here = this.host,
    bytes?: Uint8Array,
  ): Promise<unknown> {
    const step = await this.step(here, ask);
    if ("done" in step) return step.done;
    const { ops, then, bytes: wantsBytes } = step.write;
    if (ops.length === 0)
      return then === "applied" ? { applied: false } : this.after(then, here);
    const named = typeof then === "object" && "item" in then;
    const mutation =
      ops.length === 1 && !named && !wantsBytes
        ? ops[0]!
        : ({ op: "batch", args: { ops } } as MutationInput);
    const out = await edit(here, mutation, wantsBytes ? bytes : undefined);
    if (then === "applied") return { applied: changed(out) };
    if ("slide" in then) {
      const page = out.createdPages?.[0];
      if (!page) throw new DeckRefusal("failed", "the engine made no page");
      return { [then.slide]: `plugin:${PLUGIN_ID}/slide/${page}` as Address };
    }
    if ("item" in then) {
      const item = out.minted?.[0]?.element ?? out.createdId;
      if (!item) throw new DeckRefusal("failed", "the engine made no item");
      return { [then.item]: fromElementId(item as ElementId) };
    }
    return this.after(then, here);
  }

  private after(then: Then, here: BundleHost): unknown {
    if (typeof then !== "object") return {};
    if ("value" in then) return then.value;
    return "run" in then ? this.ask({ run: then.run }, here) : {};
  }

  /** The model's answer, once it has read what it asks for. */
  private async step(
    here: BundleHost,
    ask: Ask,
  ): Promise<{ write: Write } | { done: unknown }> {
    const around: Around = {
      active: this.options.activePage(),
      now: new Date().toISOString(),
      themes: this.options.themes?.() ?? [],
    };
    const engine = await this.options.engine();
    const reads: [Read, unknown][] = [];
    for (;;) {
      const step = engine.model<Step>({ ask, around, reads });
      if ("refused" in step)
        throw new DeckRefusal(step.refused.code, step.refused.reason);
      if (!("read" in step)) return step;
      for (const wanted of step.read)
        reads.push([wanted, await readDocument(here, wanted)]);
    }
  }
}

async function readDocument(host: BundleHost, read: Read): Promise<unknown> {
  const { document } = host;
  if (read === "deckLabel") {
    const label = await document.getDocumentMetadata().catch(() => null);
    return label === null ? null : JSON.stringify(label);
  }
  if (read === "report") return readReport(host);
  if (read === "tree") return document.tree();
  if ("collection" in read) return document.collection(read.collection);
  if ("geometry" in read) return document.elementGeometry(read.geometry);
  return document.storyContent(read.story);
}

/** The import report an older deck keeps, or null. */
async function readReport(host: BundleHost): Promise<unknown> {
  if (!host.supports("storage.parts@1")) return null;
  try {
    const bytes = await host.parts.read(REPORT_PART);
    return bytes && JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/** What of a picture file the model needs to know its format and size. */
export const pictureHead = (bytes: Uint8Array): string =>
  bytesToBase64(bytes.subarray(0, 64 * 1024));

/** The page item `address` names. */
export function itemOf(address: string): ElementId {
  const at = parseAddress(address);
  const id = at && toElementId(at);
  if (!id) throw new Error(`unknownAddress: ${address} is no page item`);
  return id;
}

/** The page the slide `address` is. */
export const pageOfSlide = (address: string): string =>
  address.slice(address.lastIndexOf("/") + 1);
