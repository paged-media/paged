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

// The object model's doors of the engine (sheet ADR 539): what a property
// holds, what a write does, and the typed commands that need nothing but the
// workbook. The Rust crate `sheet-file` decides all of it, for the editor
// here and for the command line, scripts and jobs natively. The doors speak
// JSON text.

import type { ObjectErrorCode, ObjectValue } from "@paged-media/plugin-api";

import type { DocSwatch } from "./engine";

/** One write; an id is as its address carries it. */
export type SheetOp =
  | { op: "set"; kind: string; id: string; path: string; value: unknown }
  | { op: "create"; kind: string; props: Record<string, unknown> }
  | { op: "delete"; kind: string; id: string };

/** What the host knows of the workbook and the workbook does not. */
export interface SheetBook {
  name: string;
  /** The stored version the document names. */
  version: string | null;
  /** The dataset the workbook was made from. */
  dataSource: string | null;
}

/** One change to the comments of a sheet. */
export type ThreadEdit =
  | {
      /** Start the cell's thread, or answer it: a cell has one. */
      op: "say";
      row: number;
      col: number;
      text: string;
      author: string;
      /** The time, in ms since 1970. */
      now: number;
      /** Where the comment's id starts from. */
      seed: number;
    }
  | { op: "reword"; id: string; text: string }
  | { op: "delete"; id: string }
  | { op: "resolve"; row: number; col: number; done: boolean };

/** Cells a write changed. */
export interface TouchedCells {
  sheet: number;
  firstRow: number;
  firstCol: number;
  lastRow: number;
  lastCol: number;
}

/** A change after which sheets have other ids: an id is a sheet's place
 *  among the tabs. */
export type SheetRenumbered =
  | { change: "deleted" | "inserted"; sheet: number }
  | { change: "moved"; from: number; to: number };

/** What a write did, for what the host keeps besides the workbook. */
export interface SheetWritten {
  /** The cells it changed by name; empty for a write with another reach. */
  touched: TouchedCells[];
  /** Each with the id its sheet had before the write. */
  renamed: { sheet: number; was: string }[];
  /** The workbook's name, where the write gave it one. */
  name: string | null;
  deletedCharts: number[];
  /** What gave sheets other ids, in its order. */
  renumbered: SheetRenumbered[];
  /** The id of what each `create` made, in their order. */
  created: string[];
}

/** What the document has of the swatches and colour groups a write names. */
export interface SheetStyleRefs {
  swatches: Record<string, DocSwatch>;
  /** A colour group's swatches, in its order. */
  groups: Record<string, DocSwatch[]>;
}

/** What the `place` command puts on the page. */
export interface SheetPlace {
  sheet: number;
  ranges: string[];
  topLeft: string | null;
}

/** A saved version of the workbook, named by what it holds. */
export interface SheetVersion {
  hash: string;
  xlsx: Uint8Array;
  /** What its workbook file does not hold, as JSON text. */
  meta: string;
}

/** What a version's meta gave the workbook. */
interface Restored {
  name: string;
  /** Charts were deleted from it: a later save keeps their numbers free. */
  deletedCharts: boolean;
  /** What could not be done again. */
  refused: string[];
}

/** What a command answered and did. */
interface Ran {
  value: unknown;
  /** Null for a command that only reads. */
  written: SheetWritten | null;
}

export interface SheetEngineObjects {
  objectRead(
    book: SheetBook,
    kind: string,
    id: string,
    path: string,
  ): ObjectValue;
  /** The ids of the objects of a kind, those of the sheet `within`. */
  objectList(kind: string, within?: string, limit?: number): string[];
  /** The document's swatches and colour groups `ops` name. */
  objectNeeds(ops: readonly SheetOp[]): {
    swatches: string[];
    groups: string[];
  };
  /** Carry out `ops`. A refusal may leave the workbook half written: load
   *  the bytes it held before. */
  objectWrite(ops: readonly SheetOp[], refs: SheetStyleRefs): SheetWritten;
  /** Run a typed command; `written` is null for one that only reads. */
  objectCommand(name: string, args: unknown, activeSheet: number | null): Ran;
  /** Which sheet and ranges the `place` command's arguments mean. */
  objectPlace(args: unknown): SheetPlace;
  /** Change the comments of a sheet; false when what it names is gone. */
  editThread(sheet: number, edit: ThreadEdit): boolean;
  /** Save the workbook, the file `name`, as a version. */
  versionSave(name: string): SheetVersion;
  /** Bring the workbook just read from a version's file to what the version
   *  was. */
  versionRestore(meta: string): Restored;
}

interface WasmVersion {
  readonly hash: string;
  readonly meta: string;
  into_xlsx(): Uint8Array;
}

export interface SheetWasmEngineObjects {
  object_read?(book: string, kind: string, id: string, path: string): string;
  object_list?(kind: string, within?: string, limit?: number): string[];
  object_needs?(ops: string): string;
  object_write?(ops: string, refs: string): string;
  object_command?(name: string, args: string, activeSheet?: number): string;
  object_place?(args: string): string;
  edit_thread?(sheet: number, edit: string): boolean;
  version_save?(name: string): WasmVersion;
  version_restore?(meta: string): string;
}

/** The engine did not do what it was asked. The message names the code, as
 *  every refusal of the object model does. */
export class SheetRefusal extends Error {
  constructor(
    readonly code: ObjectErrorCode,
    readonly reason: string,
    /** The workbook is half written: the host goes back to what it held. */
    readonly halfDone: boolean,
  ) {
    super(`${code}: ${reason}`);
  }
}

type Need = <K extends keyof SheetWasmEngineObjects>(
  k: K,
) => (...a: unknown[]) => unknown;

interface Refused {
  code: "unknownAddress" | "unknownPath" | "failed";
  reason: string;
  halfDone: boolean;
}

/** The object doors over a booted wasm engine. `need` throws a "rebuild the
 *  wasm" error for a door the loaded artifact predates; `tick` marks a
 *  workbook-changing call. */
export function wrapObjects(need: Need, tick: () => void): SheetEngineObjects {
  const call = <R>(k: keyof SheetWasmEngineObjects, ...a: unknown[]): R => {
    try {
      return need(k)(...a) as R;
    } catch (err) {
      throw err instanceof Error ? err : new Error(String(err));
    }
  };
  const ask = <R>(k: keyof SheetWasmEngineObjects, ...a: unknown[]): R =>
    JSON.parse(call<string>(k, ...a)) as R;
  const done = <R extends object>(answer: R | Refused): R => {
    if ("code" in answer && "reason" in answer)
      throw new SheetRefusal(answer.code, answer.reason, answer.halfDone);
    return answer as R;
  };
  return {
    objectRead(book, kind, id, path) {
      const held = ask<ObjectValue | Refused>(
        "object_read",
        JSON.stringify(book),
        kind,
        id,
        path,
      );
      return "kind" in held
        ? held
        : { kind: "refused", code: held.code, reason: held.reason };
    },
    objectList: (kind, within, limit) =>
      call<string[]>("object_list", kind, within, limit),
    objectNeeds: (ops) => ask("object_needs", JSON.stringify(ops)),
    objectWrite(ops, refs) {
      tick();
      return done(
        ask<SheetWritten | Refused>(
          "object_write",
          JSON.stringify(ops),
          JSON.stringify(refs),
        ),
      );
    },
    objectCommand(name, args, activeSheet) {
      tick();
      return done(
        ask<Ran | Refused>(
          "object_command",
          name,
          JSON.stringify(args),
          activeSheet ?? undefined,
        ),
      );
    },
    objectPlace: (args) => ask("object_place", JSON.stringify(args)),
    editThread(sheet, edit) {
      tick();
      return call("edit_thread", sheet, JSON.stringify(edit));
    },
    versionSave(name) {
      const v = call<WasmVersion>("version_save", name);
      const { hash, meta } = v;
      return { hash, meta, xlsx: v.into_xlsx() };
    },
    versionRestore(meta) {
      tick();
      return ask("version_restore", meta);
    },
  };
}
