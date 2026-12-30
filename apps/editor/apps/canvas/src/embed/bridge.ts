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

// The editor's side of the iframe bridge (plan E6), run by embed.html. It
// waits for the host's `paged:init`, makes the editor, and answers the
// host's calls. Only a parent on an allowed origin is heard; the first
// init fixes the origin every later message must come from. A host may come
// before the frame listens or long after: it says hello, and is told that
// the frame listens each time it asks. A later init of the same origin is a
// new connection (a page that connected twice, or again after a refusal):
// it replaces the editor of the one before. A message from
// another window (a sibling frame, the frame itself) is never heard.
//
// Editor ADR 1253: every message is checked for its type's shape before
// anything acts on it, and a malformed one is refused with a diagnostic to
// the host (`paged:diagnostic`). A reply names the job and revision the
// editor answered at. What the editor asks of the host (save, submit, its
// status, close, back, restart) has a deadline, so a host that never
// answers does not hold a request open for ever.

import { DEV_TOOLS } from "../app/build-flags";
import type { HostActions } from "../app/instance";
import type { EditorConfig, EditorHandle } from "./create-editor";
import type { Diagnostic, IntegrationReport } from "./diagnostics";
import {
  HOST_TIMEOUT_MS,
  hostTimeout,
  invalidConfig,
  isEditorError,
  notCrossOriginIsolated,
} from "./errors";
import {
  BRIDGED_METHODS,
  SCRIPT_METHOD,
  checkHostMessage,
  transferables,
  HOST_ACTIONS,
  type FrameToHost,
  type HostActionName,
  type SentError,
} from "./protocol";
import type { SubmitAck, SubmitRequest, SubmitStatus } from "./submission";

export interface BridgeOptions {
  /** Origins whose pages may drive this editor. */
  origins: readonly string[];
  /** Where the editor is mounted. */
  element: HTMLElement;
  /** The page this frame talks to (the parent window). */
  peer: Window;
  /** The frame's own window (where messages arrive). */
  self?: Window;
  /** Makes the editor; `createEditor`, loaded on the first init, unless a
   *  test gives its own. */
  create?: (
    element: HTMLElement,
    config: EditorConfig,
  ) => Promise<EditorHandle>;
}

/** An error as it is sent: an `EditorError` with its code and problems. */
function sent(error: unknown): SentError {
  if (!isEditorError(error)) return { error: String(error) };
  return {
    error: error.message,
    code: error.code,
    ...(error.problems ? { problems: error.problems } : {}),
  };
}

export function serveBridge(
  options: BridgeOptions,
): Promise<EditorHandle | null> {
  const self = options.self ?? window;
  let origin: string | null = null;
  let handle: EditorHandle | null = null;
  let deadline = HOST_TIMEOUT_MS;
  let nextAction = 1;
  /** This load of the frame: a host starts one editor in it per
   *  connection, however often it is told that the frame listens. */
  const load = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  let connection = 0;
  let making: Promise<unknown> = Promise.resolve();
  const pending = new Map<
    number,
    (r: { ok: boolean; error?: string; value?: unknown }) => void
  >();
  // `owned`: the message's bytes are the bridge's alone (what a handle's
  // method answered), so their buffers move to the host. Anything else is
  // copied: the bytes the editor hands to a host action stay the editor's.
  const post = (msg: FrameToHost, owned = false) => {
    if (origin)
      options.peer.postMessage(msg, origin, owned ? transferables(msg) : []);
  };
  const report = (d: Diagnostic) =>
    post({ type: "paged:diagnostic", diagnostic: d });
  // A framed editor's report names the page that drives it: the one
  // origin, and the one window, whose messages it hears.
  const reportOf = (h: EditorHandle): IntegrationReport | null => {
    if (typeof h.diagnose !== "function") return null;
    return {
      ...h.diagnose(),
      transport: "iframe",
      messages: "originChecked",
      ...(origin ? { parentOrigin: origin } : {}),
    };
  };
  const ask = (
    action: HostActionName,
    extra: Omit<
      Extract<FrameToHost, { type: "paged:action" }>,
      "type" | "id" | "action"
    > = {},
  ) =>
    new Promise<unknown>((resolve, reject) => {
      const id = nextAction++;
      const timer = setTimeout(() => {
        if (!pending.delete(id)) return;
        reject(hostTimeout(action, deadline));
      }, deadline);
      pending.set(id, (r) => {
        clearTimeout(timer);
        if (r.ok) resolve(r.value);
        else reject(new Error(r.error ?? `${action} failed`));
      });
      post({ type: "paged:action", id, action, ...extra });
    });
  const hostActionsFor = (names: readonly HostActionName[]): HostActions => {
    const out: HostActions = {};
    for (const name of names) {
      if (name === "save")
        out.save = (file) =>
          ask("save", {
            bytes: file.bytes,
            name: file.name,
            ...(file.jobId !== undefined ? { jobId: file.jobId } : {}),
            ...(file.revision !== undefined ? { revision: file.revision } : {}),
            ...(file.document !== undefined ? { document: file.document } : {}),
          }).then(() => undefined);
      else if (name === "submit")
        out.submit = (request?: SubmitRequest) =>
          ask("submit", request ? { request } : {}).then(
            (v) => (v ?? undefined) as SubmitAck | undefined,
          );
      else if (name === "submitStatus")
        out.submitStatus = (requestId: string) =>
          ask("submitStatus", { requestId }) as Promise<SubmitStatus>;
      else out[name] = () => void ask(name).catch(() => {});
    }
    return out;
  };

  return new Promise((resolveReady) => {
    self.addEventListener("message", (e: MessageEvent) => {
      if (e.source !== options.peer) return;
      if (origin ? e.origin !== origin : !options.origins.includes(e.origin))
        return;
      const checked = checkHostMessage(e.data);
      if (!checked.ok) {
        if (!origin && (e.data as { type?: unknown })?.type === "paged:init") {
          // The host waits for an answer to this one, and has an allowed
          // origin to be answered at.
          origin = e.origin;
          post({
            type: "paged:failed",
            ...sent(invalidConfig("config", "an object of options")),
          });
          resolveReady(null);
          return;
        }
        // Before an init there is no origin to answer to: the refusal
        // stays unsaid, as the message does.
        report(checked.diagnostic);
        return;
      }
      const msg = checked.message;
      if (msg.type === "paged:hello") {
        options.peer.postMessage(
          { type: "paged:loaded", load } satisfies FrameToHost,
          e.origin,
        );
        return;
      }
      if (msg.type === "paged:init") {
        origin = e.origin;
        const mine = ++connection;
        if (
          (self as { crossOriginIsolated?: boolean }).crossOriginIsolated ===
          false
        ) {
          const refusal = notCrossOriginIsolated("frame");
          post({ type: "paged:failed", ...sent(refusal) });
          resolveReady(null);
          return;
        }
        const { actions, ...config } = msg.config;
        // The names of the host's actions; everything else in the config is
        // checked where a direct embed's is (config.ts).
        const names = (Array.isArray(actions) ? actions : []).filter((n) =>
          HOST_ACTIONS.includes(n),
        );
        deadline =
          typeof config.hostTimeoutMs === "number" && config.hostTimeoutMs > 0
            ? Math.min(config.hostTimeoutMs, 2 ** 31 - 1)
            : HOST_TIMEOUT_MS;
        // Loaded when a host initialises: the editor's code is not needed
        // to turn a stranger away.
        const create =
          options.create ??
          ((element: HTMLElement, c: EditorConfig) =>
            import("./create-editor").then(({ createEditor }) =>
              createEditor(element, c),
            ));
        making = making
          .then(() => {
            // The editor of the connection before this one.
            handle?.dispose();
            handle = null;
            return create(options.element, {
              ...config,
              actions: hostActionsFor(names),
            });
          })
          .then(
            (h) => {
              handle = h;
              // A newer connection came while this editor was made: it
              // takes this one down, and nobody waits for it.
              if (mine !== connection) return;
              h.on((event) => post({ type: "paged:event", event }));
              // The set-up, checked before a customer starts (the brief's
              // 14.11): sent before ready, so the host has it, and has heard
              // a missing handler, by the time it is told the editor is up.
              const report = reportOf(h);
              if (report) post({ type: "paged:report", report });
              post({ type: "paged:ready" });
              resolveReady(h);
            },
            (err: unknown) => {
              if (mine !== connection) return;
              post({ type: "paged:failed", ...sent(err) });
              resolveReady(null);
            },
          );
        return;
      }
      if (msg.type === "paged:action-reply") {
        pending.get(msg.id)?.({
          ok: msg.ok,
          ...(msg.error ? { error: msg.error } : {}),
          ...(msg.value !== undefined ? { value: msg.value } : {}),
        });
        pending.delete(msg.id);
        return;
      }
      // paged:call
      // The job the answer is about: the active one as the call settles.
      const at = () => {
        const active = handle?.verify?.().active;
        return active
          ? { jobId: active.jobId, revision: active.revision }
          : null;
      };
      const reply = (
        r: { ok: boolean; value?: unknown } & Partial<SentError>,
      ) => post({ type: "paged:reply", id: msg.id, ...r, job: at() }, true);
      if (!handle)
        return reply({ ok: false, error: "the editor is not ready" });
      if (msg.method === SCRIPT_METHOD) {
        // The docs' scripting playground: dev, e2e and demo builds only.
        if (!DEV_TOOLS)
          return reply({
            ok: false,
            error: "scripts run in dev and demo builds only",
          });
        const source = String(msg.args?.[0] ?? "");
        handle.client.executeScript(source).then(
          (r) =>
            reply({ ok: true, value: { output: r.output, error: r.error } }),
          (err: unknown) => reply({ ok: false, error: String(err) }),
        );
        return;
      }
      const method = msg.method;
      if (!(BRIDGED_METHODS as readonly string[]).includes(method))
        return reply({ ok: false, error: `no method ${String(method)}` });
      if (method === "diagnose")
        return reply({ ok: true, value: reportOf(handle) });
      const fn = handle[method] as (...a: unknown[]) => unknown;
      Promise.resolve()
        .then(() => fn.apply(handle, msg.args ?? []))
        .then(
          (value) => reply({ ok: true, value }),
          (err: unknown) => reply({ ok: false, ...sent(err) }),
        );
    });
    // Tells the host the frame listens: it may send init now.
    options.peer.postMessage(
      { type: "paged:loaded", load } satisfies FrameToHost,
      "*",
    );
  });
}
