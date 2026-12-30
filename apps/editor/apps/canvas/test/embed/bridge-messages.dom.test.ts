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

// The bridge's messages (editor ADR 1253; the brief's 14.11 and R07): each
// side checks a message's shape for its type and refuses a malformed one
// with a diagnostic, never acting on half of it. Replies and events name
// the job and revision; the host drops a stale one. What the frame asks of
// its host has a deadline. Two framed editors side by side on one page
// hear only their own frame.

import { describe, expect, test } from "bun:test";

import { resolveProfile } from "@paged-media/shell";

import { hostCommands } from "../../src/app/instance";
import { serveBridge } from "../../src/embed/bridge";
import { connectEditor } from "../../src/embed/connect";
import type {
  EditorConfig,
  EditorEvent,
  EditorHandle,
} from "../../src/embed/create-editor";
import {
  integrationReport,
  type Diagnostic,
} from "../../src/embed/diagnostics";
import { PRESETS } from "../../src/profiles/presets";
import { checkFrameMessage, checkHostMessage } from "../../src/embed/protocol";

const HOST = "https://host.example";
const FRAME = "https://editor.example";

type Posted = { type: string } & Record<string, unknown>;

/** A host page and one framed editor joined by cloning windows; `editor`
 *  stands in for the handle. The host page's window is shared, so two rigs
 *  are two sibling frames on one page. */
function frame(
  editor: Partial<EditorHandle> & {
    events?: (emit: (e: EditorEvent) => void) => void;
  },
  config: Parameters<typeof connectEditor>[1] = {},
) {
  const frameSelf = new EventTarget();
  const deliver = (
    target: EventTarget,
    msg: unknown,
    origin: string,
    source: unknown,
  ) => {
    const data = structuredClone(msg);
    queueMicrotask(() =>
      target.dispatchEvent(
        Object.assign(new Event("message"), { data, origin, source }),
      ),
    );
  };
  const toHost: Posted[] = [];
  const frameWindow = {
    postMessage: (msg: unknown) => deliver(frameSelf, msg, HOST, parent),
  };
  const parent = {
    postMessage: ((msg: unknown) => {
      toHost.push(msg as Posted);
      deliver(window, msg, FRAME, frameWindow);
    }) as Window["postMessage"],
  };
  const iframe = {
    src: `${FRAME}/embed.html`,
    contentWindow: frameWindow,
    getAttribute: () => null,
    setAttribute: () => {},
  } as unknown as HTMLIFrameElement;
  const made: EditorConfig[] = [];
  let emit: (e: EditorEvent) => void = () => {};
  const connected = connectEditor(iframe, { timeout: 2000, ...config });
  const served = serveBridge({
    element: document.createElement("div"),
    peer: parent as Window,
    self: frameSelf as unknown as Window,
    origins: [HOST],
    create: async (_element, c) => {
      made.push(c);
      return {
        on: (l: (e: EditorEvent) => void) => {
          emit = l;
          return () => {};
        },
        verify: () => ({
          requested: null,
          active: null,
          submission: { open: false, reason: "noJob" },
        }),
        ...editor,
      } as unknown as EditorHandle;
    },
  });
  /** A message as the frame would post it, straight to the host page. */
  const fromFrame = (data: unknown) =>
    window.dispatchEvent(
      Object.assign(new Event("message"), {
        data,
        origin: FRAME,
        source: frameWindow,
      }),
    );
  /** A message as the host would post it, straight to the frame. */
  const fromHost = (data: unknown) =>
    frameSelf.dispatchEvent(
      Object.assign(new Event("message"), {
        data,
        origin: HOST,
        source: parent,
      }),
    );
  return {
    connected,
    served,
    made,
    toHost,
    fromFrame,
    fromHost,
    emit: (e: EditorEvent) => emit(e),
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("the bridge's message shapes", () => {
  test("each type's shape is checked; a wrong field, a missing type and an unknown type are refused with a diagnostic", () => {
    expect(
      checkHostMessage({ type: "paged:call", id: 1, method: "save", args: [] })
        .ok,
    ).toBe(true);
    const wrongId = checkHostMessage({
      type: "paged:call",
      id: "1",
      method: "save",
    });
    expect(wrongId).toMatchObject({
      ok: false,
      diagnostic: {
        code: "malformedMessage",
        scope: "host",
        detail: { type: "paged:call", field: "id" },
      },
    });
    expect(checkHostMessage("paged:init")).toMatchObject({
      ok: false,
      diagnostic: { code: "malformedMessage" },
    });
    expect(checkHostMessage({ type: "paged:eval" })).toMatchObject({
      ok: false,
      diagnostic: { code: "unknownMessage", detail: { type: "paged:eval" } },
    });
    // What a config holds is `createEditor`'s to refuse or report
    // (wrong-options.dom.test.ts): a refused init is answered, not dropped.
    expect(
      checkHostMessage({ type: "paged:init", config: { role: "admin" } }).ok,
    ).toBe(true);
    expect(
      checkHostMessage({ type: "paged:init", config: null }),
    ).toMatchObject({ ok: false, diagnostic: { detail: { field: "config" } } });
    expect(
      checkFrameMessage({
        type: "paged:action",
        id: 3,
        action: "deleteEverything",
      }),
    ).toMatchObject({ ok: false, diagnostic: { detail: { field: "action" } } });
    expect(
      checkFrameMessage({
        type: "paged:reply",
        id: 2,
        ok: true,
        job: { jobId: 7 },
      }).ok,
    ).toBe(false);
    // `__proto__` and friends are not message types.
    expect(checkFrameMessage({ type: "constructor" }).ok).toBe(false);
  });

  test("a malformed call reaches no method; the host hears why", async () => {
    let saves = 0;
    const r = frame({ save: async () => ((saves += 1), new Uint8Array()) });
    const handle = await r.connected;
    const heard: Diagnostic[] = [];
    handle.onDiagnostic((d) => void heard.push(d));
    r.fromHost({ type: "paged:call", id: "x", method: "save", args: [] });
    await tick();
    await tick();
    expect(saves).toBe(0);
    expect(heard).toMatchObject([
      { code: "malformedMessage", detail: { type: "paged:call", field: "id" } },
    ]);
    // A frame message the host cannot read is refused on the host's side.
    r.fromFrame({ type: "paged:event", event: "ready" });
    expect(heard.at(-1)).toMatchObject({
      code: "malformedMessage",
      detail: { type: "paged:event", field: "event" },
    });
    handle.dispose();
  });

  test("replies name the job; an event of an older revision, or of a job the editor replaced, is dropped", async () => {
    const active = { jobId: "A", revision: 4 };
    const r = frame({
      verify: () => ({
        requested: null,
        active: {
          ...active,
          product: null,
          active: true,
          docId: "d",
          gates: {} as never,
        },
        submission: { open: true },
      }),
      fields: async () => [],
    });
    const handle = await r.connected;
    await handle.fields();
    expect(r.toHost.find((m) => m.type === "paged:reply")).toMatchObject({
      job: active,
    });
    expect(handle.job()).toEqual(active);
    const seen: EditorEvent[] = [];
    handle.on((e) => void seen.push(e));
    r.emit({ type: "change", job: { jobId: "A", revision: 5 } });
    r.emit({ type: "change", job: { jobId: "A", revision: 3 } });
    // The editor says B is now active: A's late events are stale.
    r.emit({
      type: "jobStatus",
      job: { jobId: "B", revision: 0 },
      verification: {
        requested: null,
        active: {
          jobId: "B",
          revision: 0,
          product: null,
          active: true,
          docId: "e",
          gates: {} as never,
        },
        submission: { open: true },
      },
    });
    r.emit({ type: "change", job: { jobId: "A", revision: 6 } });
    r.emit({ type: "change", job: { jobId: "B", revision: 1 } });
    await tick();
    await tick();
    expect(seen.map((e) => [e.type, e.job?.jobId, e.job?.revision])).toEqual([
      ["change", "A", 5],
      ["jobStatus", "B", 0],
      ["change", "B", 1],
    ]);
    handle.dispose();
  });

  test("a host action the host never answers times out in the frame, with a typed error", async () => {
    let save!: (file: { bytes: Uint8Array; name: string }) => Promise<void>;
    const r = frame(
      {},
      {
        hostTimeoutMs: 30,
        actions: { save: () => new Promise<void>(() => {}) },
      },
    );
    await r.connected;
    save = r.made[0]!.actions!.save! as typeof save;
    const failed = await save({ bytes: new Uint8Array([1]), name: "a.paged" })
      .then(() => null)
      .catch((e: unknown) => e);
    expect(failed).toMatchObject({ name: "EditorError", code: "hostTimeout" });
    expect(r.made[0]!.hostTimeoutMs).toBe(30);
  });

  test("submit carries the request across, and the host's acknowledgement comes back", async () => {
    const requests: unknown[] = [];
    const r = frame(
      {},
      {
        actions: {
          submit: (request) => {
            requests.push(request);
            return { requestId: request!.requestId, accepted: true };
          },
          submitStatus: (requestId) => ({ requestId, state: "unknown" }),
        },
      },
    );
    await r.connected;
    const actions = r.made[0]!.actions!;
    const request = {
      jobId: "A",
      requestId: "req-1",
      proofId: "proof:d/r1/v0/p0/-",
      quoteId: "q1",
      idempotencyKey: "idem-1",
      revision: 1,
    };
    expect(await actions.submit!(request)).toEqual({
      requestId: "req-1",
      accepted: true,
    });
    expect(requests).toEqual([request]);
    expect(await actions.submitStatus!("req-1")).toEqual({
      requestId: "req-1",
      state: "unknown",
    });
  });
});

describe("two framed editors on one page", () => {
  test("sibling frames stay isolated: each host handle hears its own frame only", async () => {
    const a = frame({
      fields: async () => [{ field: { name: "a" } } as never],
    });
    const b = frame({
      fields: async () => [{ field: { name: "b" } } as never],
    });
    const [ha, hb] = [await a.connected, await b.connected];
    const heardA: EditorEvent[] = [];
    const heardB: EditorEvent[] = [];
    ha.on((e) => void heardA.push(e));
    hb.on((e) => void heardB.push(e));
    a.emit({ type: "change", job: { jobId: "A", revision: 1 } });
    b.emit({ type: "change", job: { jobId: "B", revision: 1 } });
    await tick();
    await tick();
    expect(heardA.map((e) => e.job?.jobId)).toEqual(["A"]);
    expect(heardB.map((e) => e.job?.jobId)).toEqual(["B"]);
    expect(
      (await ha.fields()).map(
        (f) => (f as { field: { name: string } }).field.name,
      ),
    ).toEqual(["a"]);
    expect(
      (await hb.fields()).map(
        (f) => (f as { field: { name: string } }).field.name,
      ),
    ).toEqual(["b"]);
    // What B's frame posts never reaches A's listeners, whatever it says.
    b.fromFrame({ type: "paged:event", event: { type: "change", job: null } });
    await tick();
    expect(heardA).toHaveLength(1);
    ha.dispose();
    hb.dispose();
  });
});

/** A card shop's profile: the form, with the customer's completion action
 *  (`paged.host.submit`) on the actions bar, as the business-card demo
 *  places it. */
const SHOP_PROFILE = {
  extends: "template-fill",
  regions: {
    "actions-bar": { items: [{ kind: "spacer" }, "paged.host.submit"] },
  },
} as const;

/** A framed card-shop editor: its report is the real one, over the shop's
 *  resolved profile and the actions its host gave, and its customer's
 *  Review is the real completion action (`paged.host.submit`), which asks
 *  the host through the bridge. */
function shopFrame(config: Parameters<typeof connectEditor>[1]) {
  const { profile } = resolveProfile(SHOP_PROFILE as never, PRESETS);
  let rig!: ReturnType<typeof frame>;
  const actions = () => rig.made[0]?.actions ?? {};
  rig = frame(
    {
      diagnose: () =>
        integrationReport({
          framed: true,
          crossOriginIsolated: true,
          engineFailed: false,
          profile: "template-fill",
          role: profile.role,
          storage: "memory",
          regions: profile.regions,
          actions: actions() as Record<string, unknown>,
          permissions: [],
        }),
    },
    { profile: SHOP_PROFILE as never, ...config },
  );
  return {
    ...rig,
    /** The customer presses the actions bar's completion button. */
    async review() {
      const submit = hostCommands(actions()).find(
        (c) => c.id === "paged.host.submit",
      );
      if (!submit) throw new Error("no completion action");
      await submit.handler(null as never, undefined);
    },
  };
}

describe("testing a host integration", () => {
  test("DL-14.11 — a missing Review handler is reported before launch; connected, a message from another frame on the same origin is ignored and one Review reaches its own parent", async () => {
    // Without a handler: the frame reports, before the host is told it is
    // ready, that customers cannot finish. The report names the parent it
    // hears and says its messages are origin checked.
    const early: Diagnostic[] = [];
    const before = shopFrame({ onDiagnostic: (d) => void early.push(d) });
    const unready = await before.connected;
    expect(early).toEqual([
      expect.objectContaining({
        code: "missingHandler",
        scope: "host",
        severity: "error",
        message: expect.stringMatching(
          /^Submit has no host handler: .*Customers cannot finish this configuration\.$/,
        ),
      }),
    ]);
    const report = unready.report()!;
    expect(report.transport).toBe("iframe");
    expect(report.messages).toBe("originChecked");
    expect(report.parentOrigin).toBe(HOST);
    expect(report.handlers.submit).toBe(false);
    expect(await unready.diagnose()).toEqual(report);
    unready.dispose();

    // The handler connected: two shop frames side by side on one page,
    // each with its own parent handler. Nothing needs attention.
    const sent = { a: 0, b: 0 };
    const reports: Diagnostic[] = [];
    const a = shopFrame({ actions: { submit: () => void (sent.a += 1) } });
    const b = shopFrame({
      actions: { submit: () => void (sent.b += 1) },
      onDiagnostic: (d) => void reports.push(d),
    });
    const [ha, hb] = [await a.connected, await b.connected];
    expect(hb.report()?.handlers.submit).toBe(true);
    expect(hb.report()?.diagnostics).toEqual([]);
    expect(reports).toEqual([]);

    // A message from a different frame on the same origin, dressed as a
    // request for Review: no parent answers it, and nothing is reported.
    window.dispatchEvent(
      Object.assign(new Event("message"), {
        data: { type: "paged:action", id: 1, action: "submit" },
        origin: FRAME,
        source: { postMessage: () => {} },
      }),
    );
    await tick();
    await tick();
    expect(sent).toEqual({ a: 0, b: 0 });
    expect(reports).toEqual([]);

    // The customer's Review in B: one request, to B's parent only.
    await b.review();
    await tick();
    expect(sent).toEqual({ a: 0, b: 1 });
    expect(b.toHost.filter((m) => m.type === "paged:action")).toHaveLength(1);
    expect(a.toHost.filter((m) => m.type === "paged:action")).toHaveLength(0);
    ha.dispose();
    hb.dispose();
  });

  test("the report reaches the host before it is told the editor is ready", async () => {
    const early: Diagnostic[] = [];
    const r = shopFrame({ onDiagnostic: (d) => void early.push(d) });
    let atReady = -1;
    const handle = await r.connected.then((h) => {
      atReady = early.length;
      return h;
    });
    expect(atReady).toBe(1);
    // Loaded: said as the frame loads, and to the host's hello.
    expect(r.toHost.map((m) => m.type).slice(0, 4)).toEqual([
      "paged:loaded",
      "paged:loaded",
      "paged:report",
      "paged:ready",
    ]);
    // A report that does not fit its shape is refused like any message.
    const refused: Diagnostic[] = [];
    handle.onDiagnostic((d) => void refused.push(d));
    r.fromFrame({ type: "paged:report", report: { transport: "iframe" } });
    await tick();
    expect(refused.map((d) => d.code)).toEqual(["malformedMessage"]);
    expect(handle.report()?.diagnostics).toHaveLength(1);
    handle.dispose();
  });
});
