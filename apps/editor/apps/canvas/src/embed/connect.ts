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

// The host's side of the iframe bridge (plan E6): `connectEditor(iframe,
// config)` resolves to the same handle `createEditor` gives, every method
// answering a promise. The editor's engine needs a cross-origin isolated
// page, and a frame is isolated only when its top page is: the host page
// sends `Cross-Origin-Opener-Policy: same-origin` and
// `Cross-Origin-Embedder-Policy: credentialless` (which, unlike
// `require-corp`, asks nothing of the host's other resources), and the frame
// is allowed `cross-origin-isolated`, which connectEditor sets.

import type { EditorEvent, EditorHandle } from "./create-editor";
import type { HostActions } from "../app/instance";
import type { Diagnostic, IntegrationReport } from "./diagnostics";
import { editorError, invalidConfig } from "./editor-error";
import type { JobTag } from "./job";
import {
  BRIDGED_METHODS,
  HOST_ACTIONS,
  SCRIPT_METHOD,
  checkFrameMessage,
  transferables,
  type BridgedMethod,
  type FrameConfig,
  type HostToFrame,
  type SentError,
} from "./protocol";

type Async<F> = F extends (...a: infer A) => infer R
  ? (...a: A) => Promise<Awaited<R>>
  : never;

/** The handle over the frame: the data methods of `EditorHandle`, async. */
export type RemoteEditorHandle = {
  [M in BridgedMethod]: Async<EditorHandle[M]>;
} & {
  /** Runs `paged.*` script source in the frame (dev and demo builds of the
   *  editor only; a production frame refuses it). */
  runScript(
    source: string,
  ): Promise<{ output: string[]; error: string | null }>;
  on(listener: (event: EditorEvent) => void): () => void;
  /** What the bridge refused or the editor reported (editor ADR 1253):
   *  malformed messages either way, missing handlers, an acknowledgement
   *  of another request. The integrator's, never the customer's. */
  onDiagnostic(listener: (diagnostic: Diagnostic) => void): () => void;
  /** The job and revision of the editor's latest answer or event. */
  job(): JobTag | null;
  /** The editor's set-up as the frame reported it when it became ready
   *  (the brief's 14.11): transport, isolation, engine, profile and role,
   *  storage, the host actions it has, and what needs the integrator's
   *  attention. Null from a frame that sent none. */
  report(): IntegrationReport | null;
  dispose(): void;
};

export interface ConnectConfig extends Omit<FrameConfig, "actions"> {
  actions?: HostActions;
  /** Hears what the bridge refused or the editor reported for the
   *  integrator from the start: the report's findings (a missing handler,
   *  an unknown permission) arrive before `connectEditor` resolves. */
  onDiagnostic?: (diagnostic: Diagnostic) => void;
  /** The frame's origin; else the iframe's `src` origin. */
  origin?: string;
  /** How long to wait for the frame, in ms (default 60 s). */
  timeout?: number;
  /**
   * Move the bytes the host passes (`document`, `load`) into the frame
   * instead of copying them. Off by default: the bridge copies, and the
   * host's arrays stay whole. When on, a `Uint8Array` that spans its whole
   * buffer is empty (`byteLength` 0) once it has been passed, as is every
   * other view on that buffer: for a host that hands over a large document
   * and does not read it again.
   */
  transferBuffers?: boolean;
}

/** The origin in what a host gave: an address, with or without a path or
 *  the slash a copied one ends with. */
function originOf(address: string): string {
  try {
    const { origin } = new URL(address, location.href);
    return origin === "null" ? address : origin;
  } catch {
    return address;
  }
}

/** An error of the frame, as it was there: code, problems and words. */
function received(sent: Partial<SentError>, lead = ""): Error {
  const message = `${lead}${sent.error ?? "the call failed"}`;
  return sent.code
    ? editorError(sent.code, message, sent.problems)
    : new Error(message);
}

/** The option of `config` a frame cannot be handed: a function, or an
 *  object that holds one. A document is not copied to find out. */
function uncloneable(config: object): string | null {
  for (const [name, value] of Object.entries(config))
    try {
      if (name !== "document") structuredClone(value);
    } catch {
      return name;
    }
  return null;
}

/**
 * Drive the editor in `iframe`; resolves once it is ready. The frame may
 * have loaded long before: the host says hello, and the frame answers.
 *
 * Bytes cross the frame boundary by copy: what the host passes (the
 * config's `document`, `load`) stays the host's, whole and reusable, unless
 * `transferBuffers` asks for a move. What the handle answers (`save`,
 * `exportPdf`) and what a host action receives (`actions.save`) are the
 * host's own arrays, shared with nothing in the frame.
 */
export function connectEditor(
  iframe: HTMLIFrameElement,
  config: ConnectConfig = {},
): Promise<RemoteEditorHandle> {
  const {
    actions = {},
    origin: given,
    timeout = 60_000,
    transferBuffers = false,
    onDiagnostic,
    ...rest
  } = config;
  const functions = uncloneable(rest);
  if (functions !== null)
    return Promise.reject(
      invalidConfig(
        functions,
        "data only in a framed editor: no function, and no object that holds one",
      ),
    );
  const origin = originOf(given ?? iframe.src);
  const allow = new Set(
    (iframe.getAttribute("allow") ?? "")
      .split(";")
      .map((p) => p.trim())
      .filter(Boolean),
  );
  if (![...allow].some((p) => p.startsWith("cross-origin-isolated"))) {
    allow.add("cross-origin-isolated");
    // Set before the frame loads; a frame already loaded keeps its policy.
    iframe.setAttribute("allow", [...allow].join("; "));
  }
  const frame = () => iframe.contentWindow;
  // The host's bytes are the host's: copied by the structured clone,
  // moved only when the host asked (`transferBuffers`).
  const send = (msg: HostToFrame) =>
    frame()?.postMessage(
      msg,
      origin,
      transferBuffers ? transferables(msg) : [],
    );
  let nextCall = 1;
  const calls = new Map<
    number,
    { resolve(v: unknown): void; reject(e: Error): void }
  >();
  const listeners = new Set<(event: EditorEvent) => void>();
  const diagnosticListeners = new Set<(d: Diagnostic) => void>();
  if (onDiagnostic) diagnosticListeners.add(onDiagnostic);
  const diagnose = (d: Diagnostic) => {
    for (const l of [...diagnosticListeners]) l(d);
  };
  let report: IntegrationReport | null = null;
  // The newest job and revision the editor has named. An event about an
  // older revision of the same job, or about a job the editor has since
  // replaced, is stale and dropped (editor ADR 1253).
  let latest: JobTag | null = null;
  let activeJob: string | null = null;
  const stale = (event: EditorEvent): boolean => {
    const tag = event.job;
    if (event.type === "jobStatus") {
      activeJob = event.verification.active?.jobId ?? activeJob;
      return false;
    }
    if (!tag) return false;
    if (activeJob !== null && tag.jobId !== activeJob) return true;
    if (latest && latest.jobId === tag.jobId && tag.revision < latest.revision)
      return true;
    latest = tag;
    return false;
  };

  return new Promise((resolve, reject) => {
    /** What the frame was heard to do, for a host left waiting. */
    let started = false;
    let elsewhere: string | null = null;
    const answered = new Set<string>();
    const end = (error: Error) => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      reject(error);
    };
    const timer = setTimeout(
      () =>
        end(
          new Error(
            `connectEditor: the frame did not become ready in ${timeout} ms: ${
              started
                ? "it was sent the config and did not answer. Its deployment must allow this page's origin (VITE_EMBED_ORIGINS)."
                : elsewhere
                  ? `its editor is at ${elsewhere}, not at ${origin} (the option "origin").`
                  : `no editor was heard at ${origin}. The iframe's src must be an editor's embed.html.`
            }`,
          ),
        ),
      timeout,
    );
    const onMessage = (e: MessageEvent) => {
      // Only this iframe's window on its origin: a sibling frame on the
      // same origin is not this editor.
      if (e.source !== frame()) return;
      if (e.origin !== origin) {
        if ((e.data as { type?: unknown })?.type === "paged:loaded")
          elsewhere = e.origin;
        return;
      }
      const checked = checkFrameMessage(e.data);
      if (!checked.ok) {
        diagnose(checked.diagnostic);
        return;
      }
      const msg = checked.message;
      switch (msg.type) {
        case "paged:loaded": {
          // Said as the frame loads and again to the hello: one init each
          // load. A frame that names no load says it once.
          if (msg.load !== undefined) {
            if (answered.has(msg.load)) return;
            answered.add(msg.load);
          }
          started = true;
          try {
            send({
              type: "paged:init",
              config: {
                ...rest,
                actions: HOST_ACTIONS.filter(
                  (k) => typeof actions[k] === "function",
                ),
              },
            });
          } catch (error) {
            // A document whose bytes were moved away already.
            end(new Error(`connectEditor: ${String(error)}`));
          }
          return;
        }
        case "paged:ready":
          clearTimeout(timer);
          resolve(handle);
          return;
        case "paged:failed":
          // A refusal the editor names keeps its code (EditorError).
          end(received(msg, "connectEditor: "));
          return;
        case "paged:reply": {
          const call = calls.get(msg.id);
          calls.delete(msg.id);
          if (msg.job) latest = msg.job;
          if (msg.ok) call?.resolve(msg.value);
          else call?.reject(received(msg));
          return;
        }
        case "paged:event":
          if (stale(msg.event)) return;
          if (msg.event.type === "diagnostic") diagnose(msg.event.diagnostic);
          for (const l of [...listeners]) l(msg.event);
          return;
        case "paged:diagnostic":
          diagnose(msg.diagnostic);
          return;
        case "paged:report":
          report = msg.report;
          for (const d of msg.report.diagnostics) diagnose(d);
          return;
        case "paged:action": {
          const answer = () => {
            switch (msg.action) {
              case "save": {
                const { bytes, name, jobId, revision, document, format } = msg;
                return actions.save?.({
                  bytes: bytes ?? new Uint8Array(),
                  name: name ?? "document.paged",
                  ...(jobId !== undefined ? { jobId } : {}),
                  ...(revision !== undefined ? { revision } : {}),
                  ...(document !== undefined ? { document } : {}),
                  ...(format !== undefined ? { format } : {}),
                });
              }
              case "submit":
                return actions.submit?.(msg.request);
              case "submitStatus":
                return actions.submitStatus?.(msg.requestId ?? "");
              default:
                return actions[msg.action]?.();
            }
          };
          Promise.resolve()
            .then(answer)
            .then(
              (value) =>
                send({
                  type: "paged:action-reply",
                  id: msg.id,
                  ok: true,
                  ...(value !== undefined ? { value } : {}),
                }),
              (err: unknown) =>
                send({
                  type: "paged:action-reply",
                  id: msg.id,
                  ok: false,
                  error: String(err),
                }),
            );
          return;
        }
      }
    };
    window.addEventListener("message", onMessage);
    // A frame that loaded already says so now; one that has not yet, as it
    // loads. To any origin: it says nothing but hello, and a frame that is
    // still a blank page would make the browser log an error.
    frame()?.postMessage({ type: "paged:hello" } satisfies HostToFrame, "*");

    const call =
      (method: BridgedMethod | typeof SCRIPT_METHOD) =>
      (...args: unknown[]) =>
        new Promise((res, rej) => {
          const id = nextCall++;
          // First, so that arguments a frame cannot be handed reject.
          send({ type: "paged:call", id, method, args });
          calls.set(id, { resolve: res, reject: rej });
        });
    const handle = {
      ...Object.fromEntries(BRIDGED_METHODS.map((m) => [m, call(m)])),
      runScript: call(SCRIPT_METHOD),
      on(listener: (event: EditorEvent) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      onDiagnostic(listener: (d: Diagnostic) => void) {
        diagnosticListeners.add(listener);
        return () => diagnosticListeners.delete(listener);
      },
      job: () => latest,
      report: () => report,
      dispose() {
        window.removeEventListener("message", onMessage);
        listeners.clear();
        diagnosticListeners.clear();
        for (const c of calls.values()) c.reject(new Error("disposed"));
        calls.clear();
      },
    } as unknown as RemoteEditorHandle;
  });
}
