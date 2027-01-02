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

// The iframe bridge's messages (plan E6): the embedding API over
// postMessage. The host sends `paged:init` with the editor's config, then
// calls the handle's methods (`paged:call`, answered by `paged:reply`); the
// editor sends `paged:ready`, events (`paged:event`) and the host actions it
// needs the host for (`paged:action`, answered by `paged:action-reply`).
//
// Whose bytes: a transfer list moves an ArrayBuffer to the other window and
// leaves the sender's array empty, so a side lists only buffers it alone
// holds. That is what a handle's method answered in the frame (`save`,
// `exportPdf`: `paged:reply`). Everything a caller handed in is copied by
// the structured clone and stays the caller's: the host's `load` bytes and
// config document, and the bytes the editor passes to the host's `save`
// action. A host that wants its own bytes moved instead says so
// (`ConnectConfig.transferBuffers`).

import type { TemplateFieldProblem } from "@paged-media/client";

import type { HostActions } from "../app/instance";
import type { EditorConfig, EditorEvent, EditorHandle } from "./create-editor";
import {
  diagnostic,
  type Diagnostic,
  type IntegrationReport,
} from "./diagnostics";
import type { EditorErrorCode } from "./errors";
import type { JobTag } from "./job";
import type { SubmitRequest } from "./submission";

/** The handle's methods a host reaches through the frame: the ones whose
 *  arguments and answers are data. */
export const BRIDGED_METHODS = [
  "load",
  // The open documents (editor ADR 1250).
  "open",
  "documents",
  "activate",
  "close",
  "newDocument",
  "save",
  "exportPdf",
  "fields",
  "fitSelection",
  "getFieldValues",
  "setFieldValues",
  "setRole",
  "setTheme",
  // The job model (editor ADR 1253).
  "verify",
  "returnTo",
  "checkProof",
  "setQuote",
  "review",
  "submission",
  "acknowledge",
  "diagnose",
] as const satisfies readonly (keyof EditorHandle)[];

export type BridgedMethod = (typeof BRIDGED_METHODS)[number];

/**
 * Runs `paged.*` script source in the framed editor and answers its console
 * output and error. Dev and demo builds only (the docs' scripting
 * playground): a production frame refuses it. It replaces the older
 * `paged:run` protocol of `playground/IframeScriptBridge.tsx`, which stays
 * for the docs site until its playground calls this.
 */
export const SCRIPT_METHOD = "runScript";

/** The host actions a frame can ask its host for. */
export const HOST_ACTIONS = [
  "save",
  "submit",
  "submitStatus",
  "close",
  "back",
  "restart",
] as const;

export type HostActionName = (typeof HOST_ACTIONS)[number];

/** What the frame's editor is made with: the config without functions, and
 *  the names of the host actions the host answers. */
export type FrameConfig = Omit<EditorConfig, "actions" | "storage"> & {
  actions?: readonly HostActionName[];
  /** A store of the host's own has functions, which a frame cannot be
   *  handed. */
  storage?: "local" | "memory" | "none";
};

export type HostToFrame =
  /** Is an editor listening? Answered with `paged:loaded`, so a host that
   *  comes after the frame loaded is heard as well as one before. */
  | { type: "paged:hello" }
  | { type: "paged:init"; config: FrameConfig }
  | {
      type: "paged:call";
      id: number;
      method: BridgedMethod | typeof SCRIPT_METHOD;
      args: unknown[];
    }
  | {
      type: "paged:action-reply";
      id: number;
      ok: boolean;
      error?: string;
      /** What the action answered (a submit's acknowledgement, a status). */
      value?: unknown;
    };

/** An error as it crosses the frame: an `EditorError` keeps its code and
 *  the fields it names. */
export interface SentError {
  error: string;
  code?: EditorErrorCode;
  problems?: readonly TemplateFieldProblem[];
}

export type FrameToHost =
  /** The frame listens: sent as it loads, and to every hello. `load` names
   *  this load of it, so a host answers each once. */
  | { type: "paged:loaded"; load?: string }
  | { type: "paged:ready" }
  | ({ type: "paged:failed" } & SentError)
  | ({
      type: "paged:reply";
      id: number;
      ok: boolean;
      value?: unknown;
      /** The job and revision the editor was at when it answered. */
      job?: JobTag | null;
    } & Partial<SentError>)
  | { type: "paged:event"; event: EditorEvent }
  | { type: "paged:diagnostic"; diagnostic: Diagnostic }
  /** The editor's set-up, sent once as it becomes ready (the brief's
   *  14.11): what the host checks before a customer starts. */
  | { type: "paged:report"; report: IntegrationReport }
  | ({
      type: "paged:action";
      id: number;
      action: HostActionName;
      /** `submit`: the request. */
      request?: SubmitRequest;
      /** `submitStatus`: the request asked about. */
      requestId?: string;
      /** `save`: the file, all that `HostActions.save` is told of it. */
    } & Partial<SavedFile>);

/** The file a host is asked to save. */
export type SavedFile = Parameters<NonNullable<HostActions["save"]>>[0];

/** The ArrayBuffers in `value`, to transfer rather than copy: the sender's
 *  arrays over them are empty afterwards, so only for a value the sender
 *  owns and no longer needs (see the note on ownership above). */
export function transferables(value: unknown): Transferable[] {
  const out: Transferable[] = [];
  const walk = (v: unknown) => {
    if (v instanceof Uint8Array) {
      if (v.byteOffset === 0 && v.byteLength === v.buffer.byteLength)
        out.push(v.buffer as ArrayBuffer);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(value);
  return [...new Set(out)];
}

/** Origins allowed to drive an embedded editor: the deploy's list
 *  (`VITE_EMBED_ORIGINS`, comma-separated) and the editor's own origin. */
export function embedOrigins(
  configured: string | undefined,
  self: string,
): string[] {
  const list = (configured ?? "")
    .split(",")
    .map((o) => o.trim().replace(/\/$/, ""))
    .filter(Boolean);
  return [...new Set([self, ...list])];
}

// ── Message shapes (editor ADR 1253; the brief's 14.11) ───────────────────
// Each side checks a message's shape for its type before acting on it, and
// refuses a malformed one with a diagnostic instead of half-acting on it.

/** A message as checked: the message, or why it was refused. */
export type Checked<T> =
  | { readonly ok: true; readonly message: T }
  | { readonly ok: false; readonly diagnostic: Diagnostic };

type Shape = Record<string, (v: unknown) => boolean>;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isString = (v: unknown) => typeof v === "string";
const isBoolean = (v: unknown) => typeof v === "boolean";
const isId = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v > 0;
const optional =
  (check: (v: unknown) => boolean) =>
  (v: unknown): boolean =>
    v === undefined || check(v);
const isBytes = (v: unknown) => v instanceof Uint8Array;
const isJobTag = (v: unknown) =>
  v === null ||
  (isObject(v) && isString(v.jobId) && typeof v.revision === "number");
const oneOf =
  (values: readonly string[]) =>
  (v: unknown): boolean =>
    typeof v === "string" && values.includes(v);
const HOST_TO_FRAME: Record<HostToFrame["type"], Shape> = {
  "paged:hello": {},
  // What the config holds is `createEditor`'s to check (config.ts), so a
  // framed editor refuses and reports exactly what a direct one does.
  "paged:init": { config: isObject },
  "paged:call": {
    id: isId,
    method: isString,
    args: optional(Array.isArray),
  },
  "paged:action-reply": {
    id: isId,
    ok: isBoolean,
    error: optional(isString),
    value: () => true,
  },
};

const FRAME_TO_HOST: Record<FrameToHost["type"], Shape> = {
  "paged:loaded": { load: optional(isString) },
  "paged:ready": {},
  "paged:failed": {
    error: isString,
    code: optional(isString),
    problems: optional(Array.isArray),
  },
  "paged:reply": {
    id: isId,
    ok: isBoolean,
    value: () => true,
    error: optional(isString),
    code: optional(isString),
    problems: optional(Array.isArray),
    job: optional(isJobTag),
  },
  "paged:event": {
    event: (v) => isObject(v) && isString(v.type),
  },
  "paged:diagnostic": {
    diagnostic: (v) => isObject(v) && isString(v.code) && isString(v.message),
  },
  "paged:report": {
    report: (v) =>
      isObject(v) &&
      isString(v.transport) &&
      isObject(v.handlers) &&
      Array.isArray(v.diagnostics),
  },
  "paged:action": {
    id: isId,
    action: oneOf(HOST_ACTIONS),
    bytes: optional(isBytes),
    name: optional(isString),
    jobId: optional(isString),
    revision: optional((v) => typeof v === "number"),
    document: optional(isString),
    format: optional(
      (v) =>
        isObject(v) &&
        isString(v.id) &&
        isString(v.extension) &&
        isString(v.mimeType),
    ),
    request: optional(
      (v) =>
        isObject(v) &&
        isString(v.jobId) &&
        isString(v.requestId) &&
        isString(v.idempotencyKey),
    ),
    requestId: optional(isString),
  },
};

function check<T extends { type: string }>(
  data: unknown,
  shapes: Record<string, Shape>,
): Checked<T> {
  if (!isObject(data) || !isString(data.type))
    return {
      ok: false,
      diagnostic: diagnostic(
        "malformedMessage",
        "A message without a type was refused.",
      ),
    };
  const type = data.type as string;
  const shape = Object.hasOwn(shapes, type) ? shapes[type] : undefined;
  if (!shape)
    return {
      ok: false,
      diagnostic: diagnostic(
        "unknownMessage",
        `A message of an unknown type was refused: ${type}.`,
        { type },
      ),
    };
  const bad = Object.entries(shape).find(([key, ok]) => !ok(data[key]));
  if (bad)
    return {
      ok: false,
      diagnostic: diagnostic(
        "malformedMessage",
        `A ${type} message was refused: its "${bad[0]}" does not fit.`,
        { type, field: bad[0] },
      ),
    };
  return { ok: true, message: data as unknown as T };
}

/** A message from the host, as the frame checks it. */
export function checkHostMessage(data: unknown): Checked<HostToFrame> {
  return check<HostToFrame>(data, HOST_TO_FRAME);
}

/** A message from the frame, as the host checks it. */
export function checkFrameMessage(data: unknown): Checked<FrameToHost> {
  return check<FrameToHost>(data, FRAME_TO_HOST);
}
