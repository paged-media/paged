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

// Connecting to a frame (editor ADR 210, amendment of 2026-12-30): a host
// that comes a second after its iframe loaded used to wait for ever, since
// the frame said once that it listens. The host says hello and the frame
// answers each time; a page that connects again gets a new editor; an
// error keeps its code and its problems on the way.

import { afterEach, describe, expect, test } from "bun:test";

import { serveBridge } from "../../src/embed/bridge";
import {
  connectEditor,
  type RemoteEditorHandle,
} from "../../src/embed/connect";
import type { EditorConfig, EditorHandle } from "../../src/embed/create-editor";
import {
  editorError,
  isEditorError,
  type EditorError,
} from "../../src/embed/errors";

const HOST = "https://host.example";
const FRAME = "https://edit.example";

const open: RemoteEditorHandle[] = [];
afterEach(() => {
  for (const h of open.splice(0)) h.dispose();
});

/** An iframe on the host's page and the window in it, each posting to the
 *  other as the browser does: a clone, in a later task. `load` starts the
 *  frame's side. */
function page(origin = FRAME) {
  const frameSelf = new EventTarget() as unknown as Window;
  const deliver = (
    to: EventTarget,
    data: unknown,
    from: string,
    source: unknown,
  ) =>
    setTimeout(() =>
      to.dispatchEvent(
        Object.assign(new Event("message"), { data, origin: from, source }),
      ),
    );
  const parent = {
    postMessage: (data: unknown) =>
      deliver(window, structuredClone(data), origin, frameWindow),
  };
  const frameWindow = {
    postMessage: (data: unknown, target: string) => {
      if (target === "*" || target === origin)
        deliver(frameSelf, structuredClone(data), HOST, parent);
    },
  };
  const iframe = document.createElement("iframe");
  Object.defineProperty(iframe, "contentWindow", { value: frameWindow });
  const made: EditorConfig[] = [];
  const gone: EditorConfig[] = [];
  return {
    iframe,
    made,
    gone,
    load(editor: Partial<EditorHandle> = {}) {
      void serveBridge({
        element: document.createElement("div"),
        peer: parent as unknown as Window,
        self: frameSelf,
        origins: [HOST],
        async create(_element, config) {
          made.push(config);
          return {
            on: () => () => {},
            dispose: () => void gone.push(config),
            ...editor,
          } as unknown as EditorHandle;
        },
      });
    },
  };
}

const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const connect = async (
  iframe: HTMLIFrameElement,
  config: Parameters<typeof connectEditor>[1],
) => {
  const handle = await connectEditor(iframe, { timeout: 200, ...config });
  open.push(handle);
  return handle;
};

describe("a host connects before the frame has loaded, or after", () => {
  test("before: one editor, though the frame says twice that it listens", async () => {
    const p = page();
    const connecting = connect(p.iframe, { origin: FRAME, jobId: "A" });
    await wait();
    p.load();
    await connecting;
    await wait();
    expect(p.made.map((c) => c.jobId)).toEqual(["A"]);
  });

  test("long after", async () => {
    const p = page();
    p.load();
    await wait(20);
    await connect(p.iframe, { origin: FRAME, jobId: "A" });
    await wait();
    expect(p.made.map((c) => c.jobId)).toEqual(["A"]);
  });

  test("again: the new connection's editor replaces the old one", async () => {
    const p = page();
    p.load();
    const first = await connect(p.iframe, { origin: FRAME, jobId: "A" });
    first.dispose();
    await connect(p.iframe, { origin: FRAME, jobId: "B" });
    expect(p.made.map((c) => c.jobId)).toEqual(["A", "B"]);
    expect(p.gone.map((c) => c.jobId)).toEqual(["A"]);
  });

  test("the origin as an address, with a slash or a path", async () => {
    for (const origin of [`${FRAME}/`, `${FRAME}/embed.html`]) {
      const p = page();
      p.load();
      await connect(p.iframe, { origin });
      expect(p.made).toHaveLength(1);
    }
  });

  test("a wait that ends says what was heard", async () => {
    const nobody = page();
    const silent = await connect(nobody.iframe, {
      origin: FRAME,
      timeout: 20,
    }).catch((e: Error) => e.message);
    expect(silent).toContain(`no editor was heard at ${FRAME}`);
    const other = page("https://elsewhere.example");
    const wrong = connect(other.iframe, { origin: FRAME, timeout: 30 }).catch(
      (e: Error) => e.message,
    );
    await wait();
    other.load();
    expect(await wrong).toContain("https://elsewhere.example");
  });
});

describe("an error keeps its code and its problems across the frame", () => {
  const PROBLEMS = [
    { name: "name", problem: "required" },
  ] as unknown as EditorError["problems"];

  test("a call's", async () => {
    const p = page();
    p.load({
      load: async () => {
        throw editorError("invalidValues", "Job B: refused", PROBLEMS);
      },
    });
    const handle = await connect(p.iframe, { origin: FRAME });
    const refused = await handle
      .load({ bytes: new Uint8Array([1]) })
      .catch((e: unknown) => e);
    expect(isEditorError(refused)).toBe(true);
    expect(refused).toMatchObject({
      code: "invalidValues",
      message: "Job B: refused",
      problems: PROBLEMS,
    });
  });

  test("arguments a frame cannot be handed reject the call", async () => {
    const p = page();
    p.load();
    const handle = await connect(p.iframe, { origin: FRAME });
    await expect(
      handle.setFieldValues({ name: (() => {}) as never }),
    ).rejects.toThrow();
  });
});
