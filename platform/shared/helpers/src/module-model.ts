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
// A module's objects and commands as its Rust model answers them
// (`paged-module-model`, engine ADR 1582): one implementation, which the
// application host calls directly. The model holds no document. It says what
// it needs read; this file reads it through the host's doors and asks again,
// applies what the model writes as one undo step, and answers what it says
// then.

import type {
  Address,
  BundleHost,
  CollectionName,
  ElementId,
  MintedElement,
  MutationInput,
  MutationOutcome,
  ObjectErrorCode,
  ObjectKindContribution,
  ObjectOp,
  ObjectValue,
  ObjectWrite,
} from "@paged-media/plugin-sdk/api";
import {
  formatAddress,
  fromElementId,
  parseAddress,
} from "@paged-media/plugin-sdk";

import { documentStays, hostHere } from "./open-document.ts";

/** A question to the model: the module's wasm class `ModelCall`. */
export interface ModelCall {
  /** A file of the module's the model asked for. */
  file(path: string, bytes: Uint8Array): void;
  /** The file the command brings. */
  data(bytes: Uint8Array): void;
  step(request: string): string;
  /** A file it writes. */
  part(path: string): Uint8Array;
  free(): void;
}

type Read =
  | "documentLabel"
  | "tree"
  | { collection: CollectionName }
  | { part: string }
  | { geometry: ElementId[] }
  | { story: string }
  | { query: string }
  | { values: [address: string, path: string][] };

type Ask =
  | { get: { kind: string; id: string; path: string } }
  | { list: { kind: string; within: string | null } }
  | { write: { ops: unknown[] } }
  | { run: { command: string; args: object } };

type Then =
  | "applied"
  | { value: unknown }
  | { page: { name: string; kind: string } }
  | { item: string }
  | { run: { command: string; args: object } };

interface Write {
  ops: MutationInput[];
  /** The command's file belongs to the operation with room for bytes. */
  bytes?: boolean;
  /** The files to store first. */
  parts?: string[];
  then: Then;
}

type Step =
  | { read: Read[] }
  | { write: Write }
  | { done: unknown }
  | { refused: { code: ObjectErrorCode; reason: string } };

export interface ModuleModelOptions {
  pluginId: string;
  call(): Promise<ModelCall>;
  /** What the model is told besides the document: the `active` page, and
   *  what only this module knows. */
  around?(): object;
  /** What an engine refusal says to a person. */
  explain(error: unknown): string;
  /** What Undo calls the step of a command whose operations do not say. */
  stepName?(command: string): string | undefined;
}

/** Why the model does not do it, with the host's code for it. */
export class ModelRefusal extends Error {
  constructor(
    readonly code: ObjectErrorCode,
    readonly reason: string,
  ) {
    super(`${code}: ${reason}`);
  }
}

/** An object kind the model answers for. */
export interface ModelKind extends Pick<
  ObjectKindContribution,
  "title" | "schema" | "content"
> {
  /** The core object an object of this kind is hosted by, by its id. */
  hostOf(id: string): Address | null;
}

export class ModuleModel {
  constructor(
    protected readonly host: BundleHost,
    private readonly module: ModuleModelOptions,
  ) {}

  /** A property of one of the module's objects. */
  async get(kind: string, id: string, path: string): Promise<ObjectValue> {
    return (await this.ask({ get: { kind, id, path } })) as ObjectValue;
  }

  /** The ids of a kind's objects. */
  async list(kind: string, within: string | null): Promise<string[]> {
    return (await this.ask({ list: { kind, within } })) as string[];
  }

  /** The operations that carry out `ops` on the module's objects, the files
   *  they name stored. */
  async plan(ops: unknown[], here = this.host): Promise<MutationInput[]> {
    return this.with(async (call) => {
      const step = await this.step(call, here, { write: { ops } });
      if (!("write" in step)) return [];
      await store(call, here, step.write);
      return step.write.ops;
    });
  }

  /** The contribution of the kind `kind`. */
  kind(kind: string, { hostOf, ...more }: ModelKind): ObjectKindContribution {
    const { pluginId: plugin } = this.module;
    const idOf = (address: Address) => {
      const a = parseAddress(address);
      const mine = a?.kind === "plugin" && a.plugin === plugin;
      return mine && a.objectKind === kind ? a.id : null;
    };
    return {
      kind,
      ...more,
      hostOf: (address) => {
        const id = idOf(address);
        return id === null ? null : hostOf(id);
      },
      list: async (query) => {
        const ids = await this.list(kind, query.within ?? null);
        const wanted = query.limit ? ids.slice(0, query.limit) : ids;
        return wanted.map((id) =>
          formatAddress({ kind: "plugin", plugin, objectKind: kind, id }),
        );
      },
      get: async (address, path) => {
        try {
          return await this.get(kind, idOf(address) ?? "", path);
        } catch (e) {
          if (!(e instanceof ModelRefusal)) throw e;
          return { kind: "refused", code: e.code, reason: e.reason };
        }
      },
    };
  }

  /** What a batch on the module's objects writes to the document on screen,
   *  which the host applies its answer to. */
  async answerBatch(ops: readonly ObjectOp[]): Promise<ObjectWrite> {
    const stays = documentStays(this.host);
    try {
      const writes = ops.filter((op) => op.op !== "invoke");
      const mutations = await this.plan(writes, hostHere(this.host));
      if (stays()) return { kind: "mutations", mutations };
      const reason = "another document is on screen now";
      return { kind: "rejected", reason };
    } catch (e) {
      if (!(e instanceof ModelRefusal)) throw e;
      return { kind: "rejected", code: e.code, reason: e.reason };
    }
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
        `${this.module.pluginId} ${command}: ${e instanceof Error ? e.message : String(e)}`,
      );
      return null;
    }
  }

  private async with<T>(use: (call: ModelCall) => Promise<T>): Promise<T> {
    const call = await this.module.call();
    try {
      return await use(call);
    } finally {
      call.free();
    }
  }

  private ask(
    ask: Ask,
    here = this.host,
    bytes?: Uint8Array,
  ): Promise<unknown> {
    return this.with(async (call) => {
      if (bytes) call.data(bytes);
      const step = await this.step(call, here, ask);
      if ("done" in step) return step.done;
      await store(call, here, step.write);
      const { ops, then, bytes: wantsBytes } = step.write;
      if (ops.length === 0)
        return then === "applied" ? { applied: false } : this.then(then, here);
      // Only a batch answers what it made.
      const makes =
        typeof then === "object" && ("item" in then || "run" in then);
      const label =
        "run" in ask ? this.module.stepName?.(ask.run.command) : undefined;
      const mutation =
        ops.length === 1 && !makes && !wantsBytes && !label
          ? ops[0]!
          : ({ op: "batch", args: { ops, label } } as MutationInput);
      const { document } = here;
      const out = await (wantsBytes && bytes
        ? document.mutateWithBytes(mutation, bytes)
        : document.mutate(mutation));
      if (!out.applied)
        throw new ModelRefusal("failed", this.module.explain(out.error));
      if (then === "applied") return { applied: out.changedIds?.length !== 0 };
      return this.then(then, here, out);
    });
  }

  /** What a write answers, once `out` is what it did. */
  private then(
    then: Then,
    here: BundleHost,
    out?: Extract<MutationOutcome, { applied: true }>,
  ): unknown {
    if (typeof then !== "object") return {};
    if ("value" in then) return then.value;
    const pages = out?.createdPages ?? [];
    const items: MintedElement[] = out?.minted ?? [];
    if ("page" in then) {
      const { name, kind } = then.page;
      if (!pages[0])
        throw new ModelRefusal("failed", "the engine made no page");
      const made = `plugin:${this.module.pluginId}/${kind}/${pages[0]}`;
      return { [name]: made as Address };
    }
    if ("item" in then) {
      const item = items[0]?.element ?? out?.createdId;
      if (!item) throw new ModelRefusal("failed", "the engine made no item");
      return { [then.item]: fromElementId(item as ElementId) };
    }
    const { command, args } = then.run;
    const made = { pages, items };
    return this.ask({ run: { command, args: { ...args, made } } }, here);
  }

  /** The model's answer, once it has read what it asks for. */
  protected async step(
    call: ModelCall,
    here: BundleHost,
    ask: Ask,
  ): Promise<{ write: Write } | { done: unknown }> {
    const around = { now: new Date().toISOString(), ...this.module.around?.() };
    const reads: [Read, unknown][] = [];
    for (;;) {
      const step = JSON.parse(
        call.step(JSON.stringify({ ask, around, reads })),
      ) as Step;
      if ("refused" in step)
        throw new ModelRefusal(step.refused.code, step.refused.reason);
      if (!("read" in step)) return step;
      for (const wanted of step.read)
        reads.push([wanted, await readDocument(call, here, wanted)]);
    }
  }
}

/** Store the files a write names. A path names its content, so one whose
 *  write is refused does no harm. */
async function store(
  call: ModelCall,
  here: BundleHost,
  { parts = [] }: Write,
): Promise<void> {
  for (const path of parts) await here.parts.write(path, call.part(path));
}

async function readPart(
  host: BundleHost,
  path: string,
): Promise<Uint8Array | null> {
  if (!host.supports("storage.parts@1")) return null;
  try {
    return await host.parts.read(path);
  } catch {
    return null;
  }
}

async function readDocument(
  call: ModelCall,
  host: BundleHost,
  read: Read,
): Promise<unknown> {
  const { document, objects } = host;
  if (read === "documentLabel") {
    const label = await document.getDocumentMetadata().catch(() => null);
    return label === null ? null : JSON.stringify(label);
  }
  if (read === "tree") return document.tree();
  if ("collection" in read) return document.collection(read.collection);
  if ("part" in read) {
    const bytes = await readPart(host, read.part);
    if (bytes) call.file(read.part, bytes);
    return bytes !== null;
  }
  if ("geometry" in read) return document.elementGeometry(read.geometry);
  if ("story" in read) return document.storyContent(read.story);
  if ("query" in read) return objects.query(read.query);
  return Promise.all(
    read.values.map(async ([address, path]) => {
      const found = await objects.get(address, path);
      return found.kind === "value" ? found.value : null;
    }),
  );
}
