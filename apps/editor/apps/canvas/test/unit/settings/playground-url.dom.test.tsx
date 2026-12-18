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

// The playground's URL flags, read once when their component mounts:
//
//   · `url.script` (PlaygroundController): `?script=<id>` loads the live
//     script /scripts/<id>.js and its manifest entry into the demo guide;
//     `&embed` starts the guide collapsed to its pill; `&autoplay` plays it
//     at once.
//   · `url.embed` (IframeScriptBridge): `?embed=script` opens a blank
//     document once the editor is up, announces `paged:ready` to the
//     allowed parent origins, and runs `paged:run` messages from them —
//     re-seeded first when `&seed=<name>` names a seed prelude.

import { act, cleanup, render, waitFor } from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";

import { covers, stubGlobal, unstubAllGlobals } from "@paged-media/test-kit";
import {
  createEditorScope,
  directoryEntry,
  planReset,
} from "@paged-media/shell";

import {
  docsOriginOf,
  IframeScriptBridge,
} from "../../../src/playground/IframeScriptBridge";
import {
  PlaygroundController,
  scriptIdOf,
} from "../../../src/playground/PlaygroundController";
import { isSeedId, seedPrelude, SEEDS } from "../../../src/playground/seeds";

const DOCS = "https://docs.paged.media";

const happyDOM = (
  window as unknown as { happyDOM: { setURL(url: string): void } }
).happyDOM;
/** Where the DOM lane's window starts; put back when this file is done,
 *  because a worker's later test files share the window. */
const STARTING_URL = window.location.href;

/** Navigate the test window to the editor's origin at `search` (the
 *  realm starts at about:blank, where history cannot set a query). */
function at(search: string) {
  happyDOM.setURL(`http://localhost:5180/${search}`);
}

type CanvasStub = {
  registries: { commands: { invoke: (id: string) => Promise<unknown> } };
  client: {
    executeScript: (
      src: string,
    ) => Promise<{ output: string[]; error: string | null }>;
  };
};

/** A `window.__canvas` that records File ▸ New and every script run. */
function installCanvas() {
  const log: string[] = [];
  const canvas: CanvasStub = {
    registries: {
      commands: {
        invoke: async (id) => void log.push(`invoke ${id}`),
      },
    },
    client: {
      executeScript: async (src) => {
        log.push(`run ${src.length > 30 ? `${src.slice(0, 30)}…` : src}`);
        return { output: [`ran ${src.length}`], error: null };
      },
    },
  };
  (window as unknown as { __canvas?: CanvasStub }).__canvas = canvas;
  return log;
}

/** Every `postMessage` the bridge sends to its parent (window.parent is
 *  window itself in the test realm). */
function captureParent() {
  const sent: Array<[unknown, string]> = [];
  const original = window.postMessage.bind(window);
  window.postMessage = ((data: unknown, origin: string) =>
    void sent.push([data, origin])) as typeof window.postMessage;
  return { sent, restore: () => (window.postMessage = original) };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  delete (window as unknown as { __canvas?: unknown }).__canvas;
});
afterAll(() => happyDOM.setURL(STARTING_URL));
afterEach(() => {
  cleanup();
  unstubAllGlobals();
  at("");
  delete (window as unknown as { __canvas?: unknown }).__canvas;
});

describe("setting url.script", () => {
  function serveScripts(scripts: Record<string, string>, manifest: unknown) {
    const asked: string[] = [];
    stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      if (url === "/scripts/manifest.json")
        return new Response(JSON.stringify(manifest), { status: 200 });
      const id = url.match(/^\/scripts\/(.+)\.js$/)?.[1];
      return id && id in scripts
        ? new Response(scripts[id], { status: 200 })
        : new Response("not found", { status: 404 });
    });
    return asked;
  }

  test("DL-C-url.script — only an example script's name opens the guide: a path, a query or another site is refused before anything is fetched, and no reset touches the link", async () => {
    covers("setting:url.script");
    const entry = directoryEntry("url.script")!;
    expect([
      entry.storage,
      entry.scope,
      entry.section,
      entry.resetGroup,
    ]).toEqual(["url", "host", null, null]);
    expect(
      planReset(createEditorScope(), "all").rows.map((r) => r.entry.id),
    ).not.toContain("url.script");
    expect(scriptIdOf("?script=intro")).toBe("intro");
    expect(scriptIdOf("?script=draw-and-fill-2")).toBe("draw-and-fill-2");
    const asked = serveScripts({ intro: "const a = 1;" }, { scripts: [] });
    for (const refused of [
      "../secret",
      "intro.js",
      "https://evil.example/x",
      "intro?x=1",
      "Intro",
      "",
      "a".repeat(65),
    ]) {
      expect({
        refused,
        id: scriptIdOf(`?script=${encodeURIComponent(refused)}`),
      }).toEqual({ refused, id: null });
      at(`?script=${encodeURIComponent(refused)}`);
      const view = render(<PlaygroundController />);
      await wait(10);
      expect(view.container.innerHTML).toBe("");
      view.unmount();
    }
    expect(asked).toEqual([]);
  });

  test("absent: no playground, nothing fetched", async () => {
    covers("setting:url.script");
    const asked = serveScripts({}, { scripts: [] });
    at("");
    const { container } = render(<PlaygroundController />);
    await wait(20);
    expect(container.innerHTML).toBe("");
    expect(asked).toEqual([]);
  });

  test("?script=<id> loads the script and its manifest title, guide open", async () => {
    covers("setting:url.script");
    const asked = serveScripts(
      { intro: "const a = 1;" },
      { scripts: [{ id: "intro", title: "Introduction" }] },
    );
    at("?script=intro");
    render(<PlaygroundController />);
    await waitFor(() =>
      expect(
        document.querySelector("[data-playground-source]")?.textContent,
      ).toContain("Introduction"),
    );
    expect(asked.sort()).toEqual([
      "/scripts/intro.js",
      "/scripts/manifest.json",
    ]);
    expect(
      document
        .querySelector("[data-playground-toggle]")
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
  });

  test("&embed starts with the guide collapsed to its pill", async () => {
    covers("setting:url.script");
    serveScripts({ intro: "const a = 1;" }, { scripts: [] });
    at("?script=intro&embed");
    render(<PlaygroundController />);
    await waitFor(() =>
      expect(
        document
          .querySelector("[data-playground-toggle]")
          ?.getAttribute("aria-expanded"),
      ).toBe("false"),
    );
    expect(document.querySelector("[data-playground-source]")).toBeNull();
  });

  test("&autoplay plays the script as soon as it loads; without it the session waits", async () => {
    covers("setting:url.script");
    serveScripts({ intro: "const a = 1;" }, { scripts: [] });
    (window as unknown as { __canvas?: unknown }).__canvas = {};
    const status = () =>
      document
        .querySelector("[data-playground]")
        ?.getAttribute("data-playground-status");
    at("?script=intro");
    const idle = render(<PlaygroundController />);
    await waitFor(() => expect(status()).toBe("idle"));
    await wait(50);
    expect(status()).toBe("idle");
    idle.unmount();
    at("?script=intro&autoplay");
    render(<PlaygroundController />);
    await waitFor(() => expect(status()).not.toBe("idle"), { timeout: 3000 });
  });
});

describe("setting url.embed", () => {
  test("DL-C-url.embed — the bridge answers only the configured documentation host, a configured value that is not an origin is refused for the default, and an unknown mode opens no bridge", async () => {
    covers("setting:url.embed");
    const entry = directoryEntry("url.embed")!;
    expect([
      entry.storage,
      entry.scope,
      entry.section,
      entry.resetGroup,
    ]).toEqual(["url", "host", null, null]);
    expect(
      planReset(createEditorScope(), "all").rows.map((r) => r.entry.id),
    ).not.toContain("url.embed");
    expect(docsOriginOf(undefined)).toBe(DOCS);
    expect(docsOriginOf("https://docs.example.org")).toBe(
      "https://docs.example.org",
    );
    expect(docsOriginOf("http://localhost:4000")).toBe("http://localhost:4000");
    for (const refused of [
      "*",
      "docs.example.org",
      "http://docs.example.org",
      "https://docs.example.org/scripting/",
      "javascript:alert(1)",
    ])
      expect({ refused, origin: docsOriginOf(refused) }).toEqual({
        refused,
        origin: DOCS,
      });
    const log = installCanvas();
    const parent = captureParent();
    try {
      at("?embed=scripts");
      const view = render(<IframeScriptBridge />);
      await wait(300);
      expect({ log, sent: parent.sent }).toEqual({ log: [], sent: [] });
      view.unmount();
    } finally {
      parent.restore();
    }
  });

  test("absent, or not `script`: no bridge — no document, no ready message", async () => {
    covers("setting:url.embed");
    for (const search of ["", "?embed", "?embed=frame"]) {
      const log = installCanvas();
      const parent = captureParent();
      try {
        at(search);
        const view = render(<IframeScriptBridge />);
        await wait(400);
        expect({ search, log, sent: parent.sent }).toEqual({
          search,
          log: [],
          sent: [],
        });
        view.unmount();
      } finally {
        parent.restore();
      }
    }
  });

  test("?embed=script: once the editor is up, a blank document and one paged:ready per allowed origin", async () => {
    covers("setting:url.embed");
    const parent = captureParent();
    try {
      at("?embed=script");
      render(<IframeScriptBridge />);
      await wait(200);
      // Not up yet: nothing happens until window.__canvas has a client.
      expect(parent.sent).toEqual([]);
      const log = installCanvas();
      await waitFor(() => expect(parent.sent).toHaveLength(1));
      expect(log).toEqual(["invoke paged.file.new"]);
      expect(parent.sent[0]).toEqual([{ type: "paged:ready" }, DOCS]);
      await wait(400);
      expect(parent.sent).toHaveLength(1);
    } finally {
      parent.restore();
    }
  });

  test("&seed=<name> runs the seed after File > New, and again before each run", async () => {
    covers("setting:url.embed");
    const name = "two-frames";
    const prelude = seedPrelude(name);
    expect(prelude.length).toBeGreaterThan(0);
    const parent = captureParent();
    try {
      const log = installCanvas();
      at(`?embed=script&seed=${name}`);
      render(<IframeScriptBridge />);
      await waitFor(() => expect(parent.sent).toHaveLength(1));
      const seedRun = `run ${prelude.slice(0, 30)}…`;
      expect(log).toEqual(["invoke paged.file.new", seedRun]);
      const replies: unknown[] = [];
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { type: "paged:run", id: 7, source: "paged.pages()" },
            origin: DOCS,
            source: { postMessage: (m: unknown) => replies.push(m) } as never,
          }),
        );
        await wait(20);
      });
      expect(log.slice(2)).toEqual([
        "invoke paged.file.new",
        seedRun,
        "run paged.pages()",
      ]);
      expect(replies).toEqual([
        { type: "paged:result", id: 7, output: ["ran 13"], error: null },
      ]);
    } finally {
      parent.restore();
    }
  });

  test("&seed= and the embedding API's config.seed read one registry; an unknown name seeds nothing", () => {
    covers("setting:url.embed");
    // createEditor({ seed }) refuses a name isSeedId does not know (editor
    // ADR 212, amendment 1); the URL flag seeds nothing for it.
    for (const name of Object.keys(SEEDS)) {
      expect(isSeedId(name)).toBe(true);
      expect(seedPrelude(name)).toBe(SEEDS[name as keyof typeof SEEDS].prelude);
    }
    for (const name of ["", "nope", "toString", "__proto__"]) {
      expect(isSeedId(name)).toBe(false);
      expect(seedPrelude(name)).toBe("");
    }
  });

  test("a run from an origin that is not allowed is ignored", async () => {
    covers("setting:url.embed");
    const parent = captureParent();
    try {
      const log = installCanvas();
      at("?embed=script");
      render(<IframeScriptBridge />);
      await waitFor(() => expect(parent.sent).toHaveLength(1));
      const replies: unknown[] = [];
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { type: "paged:run", id: 1, source: "paged.pages()" },
            origin: "https://evil.example",
            source: { postMessage: (m: unknown) => replies.push(m) } as never,
          }),
        );
        await wait(20);
      });
      expect(log).toEqual(["invoke paged.file.new"]);
      expect(replies).toEqual([]);
    } finally {
      parent.restore();
    }
  });
});
