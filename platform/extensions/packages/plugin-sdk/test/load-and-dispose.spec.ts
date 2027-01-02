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

// What a bundle leaves behind (ADR 304): a start that fails is said out
// loud, a bundle switched off takes everything it registered or showed with
// it, and a contribution the host has no place for is said once instead of
// vanishing.

import { describe, expect, it, spyOn } from "bun:test";

import type {
  BundleHost,
  Diagnostic,
  DataProviderRegistration,
  PagedBundle,
  PagedEditor,
  PluginManifest,
  ProviderRecordSet,
  ToolPreviewShape,
} from "@paged-media/plugin-api";

import {
  createDataProviderRegistry,
  createFakeEditor,
  createHeadlessHost,
  loadBundle,
  type CreateBundleHostOptions,
  type DiagnosticsSink,
} from "../src";
import { silentConsole } from "../src/testing";

const ID = "com.example.leaver";
const MANIFEST: PluginManifest = {
  id: ID,
  name: "Leaver",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: {
    rendering: ["overlay"],
    dataProviders: { publish: ["dataset"] },
  },
  contributes: {
    commands: [`${ID}.command.go`],
    importers: [`${ID}.importer.a`, `${ID}.importer.b`],
    exporters: [`${ID}.exporter.a`, `${ID}.exporter.b`],
    documentKinds: [`${ID}.documentKind.a`, `${ID}.documentKind.b`],
  },
};

const bundleOf = (activate: (host: BundleHost) => void): PagedBundle => ({
  manifest: MANIFEST,
  activate(host) {
    activate(host);
    return { dispose() {} };
  },
});

/** A console that keeps what it is told, one line per call. */
function listening() {
  const lines: { level: string; text: string; args: unknown[] }[] = [];
  const at =
    (level: string) =>
    (text: string, ...args: unknown[]) =>
      void lines.push({ level, text, args });
  return {
    lines,
    of: (level: string) => lines.filter((l) => l.level === level),
    console: {
      debug: at("debug"),
      info: at("info"),
      warn: at("warn"),
      error: at("error"),
    },
  };
}

/** A Problems list: the rows by bundle and key. */
function problems() {
  const rows = new Map<string, Diagnostic[]>();
  const sink: DiagnosticsSink = {
    publish: (id, key, items) => void rows.set(`${id} ${key}`, items),
    clear(id, key) {
      for (const k of [...rows.keys()])
        if (key === undefined ? k.startsWith(`${id} `) : k === `${id} ${key}`)
          rows.delete(k);
    },
  };
  return { sink, keys: () => [...rows.keys()] };
}

const RECORDS: ProviderRecordSet = {
  schema: { fields: [{ name: "sku", ty: "text" }] },
  columns: [["A-1"]],
  rowCount: 1,
};
const provider = (id: string, revision = "r1"): DataProviderRegistration => ({
  id,
  category: "dataset",
  schema: RECORDS.schema,
  revision,
  getSnapshot: () => RECORDS,
});

describe("a bundle whose activate() throws", () => {
  const boom = new TypeError("no layout engine");
  const broken = bundleOf(() => {
    throw boom;
  });

  it("is named with its error on the host's console, with no sink given", () => {
    const heard = listening();
    loadBundle(() => createFakeEditor().editor, broken, {
      console: heard.console,
    });
    expect(heard.of("error")).toHaveLength(1);
    const [line] = heard.of("error");
    expect(line!.text).toContain(ID);
    expect(line!.args).toContain(boom);
  });

  it("is named on the global console when the host gives none", () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      loadBundle(() => createFakeEditor().editor, broken);
      expect(error).toHaveBeenCalledTimes(1);
      expect(String(error.mock.calls[0]![0])).toContain(ID);
      expect(error.mock.calls[0]).toContain(boom);
    } finally {
      error.mockRestore();
    }
  });

  it("keeps the row that says so, and none of the rows it set on the way", () => {
    const shown = problems();
    loadBundle(
      () => createFakeEditor().editor,
      bundleOf((host) => {
        host.diagnostics.set("half-way", [
          { severity: "warning", message: "still loading" },
        ]);
        throw boom;
      }),
      { console: silentConsole, diagnosticsSink: shown.sink },
    );
    expect(shown.keys()).toEqual([`${ID} activation`]);
  });
});

const line: ToolPreviewShape = {
  pageId: "p1",
  points: [
    [0, 0],
    [10, 10],
  ],
};

describe("a bundle switched off", () => {
  const loaded = (
    activate: (host: BundleHost) => void,
    options: CreateBundleHostOptions = {},
  ) => {
    const fake = createFakeEditor();
    const bundle = loadBundle(() => fake.editor, bundleOf(activate), {
      console: silentConsole,
      ...options,
    });
    if (!bundle.active) throw bundle.activationError;
    return { fake, bundle };
  };

  it("takes its data providers with it", () => {
    const dataProviders = createDataProviderRegistry();
    const { bundle } = loaded(
      (host) => void host.dataProviders.register(provider("prices")),
      { dataProviders },
    );
    expect(dataProviders.discover().map((p) => p.id)).toEqual(["prices"]);
    bundle.dispose();
    expect(dataProviders.discover()).toEqual([]);
  });

  it("takes its rows out of Problems, and no other bundle's or the editor's", () => {
    const shown = problems();
    shown.sink.publish(ID, "drag-to-place", [
      { severity: "warning", message: "the editor's own row about it" },
    ]);
    shown.sink.publish("com.example.other", "html", [
      { severity: "error", message: "not this bundle's" },
    ]);
    const { bundle } = loaded(
      (host) =>
        host.diagnostics.set("html", [
          { severity: "error", message: "unclosed tag" },
        ]),
      { diagnosticsSink: shown.sink },
    );
    expect(shown.keys()).toContain(`${ID} html`);
    bundle.dispose();
    expect(shown.keys().sort()).toEqual([
      `${ID} drag-to-place`,
      "com.example.other html",
    ]);
  });

  it("takes its tool preview off the page", () => {
    for (const show of [
      (host: BundleHost) => host.overlay.setToolPreview(line),
      (host: BundleHost) => host.overlay.setToolPreviews([line, line]),
    ]) {
      const { fake, bundle } = loaded(show);
      expect(fake.currentPreview()).not.toBeNull();
      bundle.dispose();
      expect(fake.currentPreview()).toBeNull();
    }
  });

  it("reports and draws nothing after: its late answers have nowhere to go", () => {
    const shown = problems();
    let kept!: BundleHost;
    const { fake, bundle } = loaded((host) => void (kept = host), {
      diagnosticsSink: shown.sink,
    });
    bundle.dispose();
    kept.diagnostics.set("html", [{ severity: "error", message: "late" }]);
    kept.overlay.setToolPreview(line);
    expect(shown.keys()).toEqual([]);
    expect(fake.currentPreview()).toBeNull();
  });

  it("leaves the preview alone when it shows none: the slot is another tool's", () => {
    const { fake, bundle } = loaded((host) => {
      host.overlay.setToolPreview(line);
      host.overlay.setToolPreview(null);
    });
    fake.editor.overlaySignals.setToolPreview(line);
    bundle.dispose();
    expect(fake.currentPreview()).toEqual(line);
  });
});

describe("data provider ids", () => {
  it("one taken is refused, by name, and the first provider stays", async () => {
    const registry = createDataProviderRegistry();
    registry.register(provider("prices", "first"));
    expect(() => registry.register(provider("prices", "second"))).toThrow(
      /data provider "prices" is already registered/,
    );
    expect((await registry.get("prices"))?.revision).toBe("first");
  });

  it("a handle disposed twice, or used after, does not touch its successor", async () => {
    const registry = createDataProviderRegistry();
    const first = registry.register(provider("prices", "first"));
    first.dispose();
    registry.register(provider("prices", "second"));
    const heard: string[] = [];
    registry.onDidChange("prices", (r) => heard.push(r));
    first.dispose();
    first.update("stale");
    expect((await registry.get("prices"))?.revision).toBe("second");
    expect(heard).toEqual([]);
  });
});

describe("a contribution the host has no place for", () => {
  /** The fake editor without the registries named. */
  const without = (...names: string[]): PagedEditor => {
    const { editor } = createFakeEditor();
    return {
      ...editor,
      registries: Object.fromEntries(
        Object.entries(editor.registries).filter(([n]) => !names.includes(n)),
      ),
    } as unknown as PagedEditor;
  };
  const noop = () => {};

  it.each([
    [
      "contribute.menu",
      "menus",
      (host: BundleHost) => {
        host.contribute.command({
          id: `${ID}.command.go`,
          title: "Go",
          handler: noop,
        });
        for (const path of ["Object/Go", "Object/Go again"])
          host.contribute.menu({ path, command: `${ID}.command.go` });
      },
    ],
    [
      "contribute.importer",
      "importers",
      (host: BundleHost) => {
        for (const x of ["a", "b"])
          host.contribute.importer({
            id: `${ID}.importer.${x}`,
            title: x,
            extensions: [`.${x}`],
            import: noop,
          });
      },
    ],
    [
      "contribute.exporter",
      "exporters",
      (host: BundleHost) => {
        for (const x of ["a", "b"])
          host.contribute.exporter({
            id: `${ID}.exporter.${x}`,
            title: x,
            extension: `.${x}`,
            export: async () => null,
          });
      },
    ],
    [
      "contribute.documentKind",
      "documentKinds",
      (host: BundleHost) => {
        for (const x of ["a", "b"])
          host.contribute.documentKind({
            id: `${ID}.documentKind.${x}`,
            title: x,
            formats: [],
            newDocument: async () => {},
            open: async () => {},
            finishEdit: async () => {},
            serialize: async () => ({ bytes: new Uint8Array(), losses: [] }),
          });
      },
    ],
    [
      "contribute.commentAnchor",
      "",
      (host: BundleHost) => {
        for (const x of ["a", "b"])
          host.contribute.commentAnchor({
            id: `${ID}.anchor.${x}`,
            parse: () => null,
            resolve: async () => null,
          } as unknown as Parameters<
            BundleHost["contribute"]["commentAnchor"]
          >[0]);
      },
    ],
    [
      "contribute.workbookEditor",
      "",
      (host: BundleHost) => {
        for (const x of ["a", "b"])
          host.contribute.workbookEditor({
            id: `${ID}.workbook.${x}`,
            open: async () => null,
          } as unknown as Parameters<
            BundleHost["contribute"]["workbookEditor"]
          >[0]);
      },
    ],
  ] as const)(
    "%s says so once, and the bundle still loads",
    (door, name, run) => {
      const heard = listening();
      const bundle = loadBundle(() => without(name), bundleOf(run), {
        console: heard.console,
      });
      expect(bundle.activationError).toBeUndefined();
      expect(bundle.active).toBe(true);
      const said = heard.of("warn").filter((l) => l.text.includes(door));
      expect(said).toHaveLength(1);
      expect(said[0]!.text).toContain(ID);
      expect(said[0]!.text).toContain("registered nothing");
    },
  );

  it("the headless host records menu entries, and refuses a taken path", async () => {
    const h = await createHeadlessHost({ console: silentConsole });
    try {
      const at = (path: string) =>
        bundleOf((host) => {
          host.contribute.command({
            id: `${ID}.command.go`,
            title: "Go",
            handler: noop,
          });
          host.contribute.menu({
            path: "Object/Go",
            command: `${ID}.command.go`,
          });
          host.contribute.menu({ path, command: `${ID}.command.go` });
        });
      const menus = () =>
        h.contributions.filter((c) => c.kind === "menu").map((c) => c.id);
      const loaded = h.loadBundle(at("Object/Go again"));
      expect(menus()).toEqual(["Object/Go", "Object/Go again"]);
      loaded.dispose();
      expect(menus()).toEqual([]);
      expect(() => h.loadBundle(at("Object/Go"))).toThrow(
        /path "Object\/Go" already registered/,
      );
    } finally {
      h.dispose();
    }
  });

  it("supports() answers for menus", () => {
    const answers: boolean[] = [];
    const ask = bundleOf(
      (host) => void answers.push(host.supports("contribute.menu@1")),
    );
    const options = { console: silentConsole };
    loadBundle(() => createFakeEditor().editor, ask, options);
    loadBundle(() => without("menus"), ask, options);
    expect(answers).toEqual([true, false]);
  });
});
