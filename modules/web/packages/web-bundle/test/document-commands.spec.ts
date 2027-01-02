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

// The four actions of an application of web documents, UNIT: what each asks
// of the document, the panel and the host's file dialog, and that a
// publication has them and offers none. Over the real engines:
// test/headless/document-commands.spec.ts.

import { describe, expect, it } from "bun:test";

import type { BundleHost, CommandContribution } from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import manifest from "../manifest.json" with { type: "json" };
import { startAutoRender } from "../src/auto-render";
import {
  contributeDocumentCommands,
  contributeWebApplication,
} from "../src/document/application";
import type { WebDocument } from "../src/document/web-document";
import { WEB_KIND_ID } from "../src/document/web-kind";

const offered = (command: CommandContribution) =>
  (command.when as () => boolean)();
const PANEL = "media.paged.web.panel.source";

function setUp(name = "Flyer") {
  const commands = new Map<string, CommandContribution>();
  const kept = { dispose() {} };
  const seen = {
    flushed: 0,
    trees: 0,
    panels: [] as string[],
    files: [] as { name: string; text: string }[],
    failures: [] as string[],
  };
  const host = {
    supports: (feature: string) => feature === "rendering.sceneLayer@1",
    contribute: {
      command: (c: CommandContribution) => (commands.set(c.id, c), kept),
      panel: () => kept,
      editContext: () => kept,
      sceneLayer: () => ({
        ...kept,
        submit: kept.dispose,
        clear: kept.dispose,
      }),
    },
    document: {
      tree: async () => ((seen.trees += 1), []),
      onDidChange: () => kept,
      onDidOpen: () => kept,
    },
    documents: {
      withCopy: async () => {
        throw new Error("the document holds no HTML source");
      },
    },
    shell: {
      openPanel: (id: string) => void seen.panels.push(id),
      saveFile: async (f: { suggestedName: string; bytes: Uint8Array }) => {
        seen.files.push({
          name: f.suggestedName,
          text: new TextDecoder().decode(f.bytes),
        });
        return true;
      },
    },
    notify: (n: { reason?: string }) => void seen.failures.push(n.reason ?? ""),
    editor: { client: { subscribe: () => () => {} } },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as unknown as BundleHost;
  const document = {
    get: () => ({ html: "<h1>Fair</h1>", css: "h1 { color: red }" }),
    flush: async () => void (seen.flushed += 1),
  } as unknown as WebDocument;
  const run = async (verb: string) => {
    const command = commands.get(`media.paged.web.command.${verb}`)!;
    expect(offered(command)).toBe(true);
    await command.handler({} as never);
  };
  return { host, document, file: { name }, commands, seen, run };
}

describe("the commands of a web document", () => {
  it("draw the pages again without writing to the document", async () => {
    covers("command:media.paged.web.command.redrawPages");
    const { host, document, file, seen, run } = setUp();
    const auto = startAutoRender(host, { engine: async () => null });
    await auto.idle();
    contributeWebApplication(host, { document, file }, PANEL);
    const before = seen.trees;
    await run("redrawPages");
    expect(before).toBeGreaterThan(0);
    expect(seen.trees).toBe(before + 1);
    expect(seen.files).toEqual([]);
    auto.dispose();
  });

  it("show the browser preview in the panel", async () => {
    covers("command:media.paged.web.command.browserPreview");
    const { host, document, file, seen, run } = setUp();
    contributeWebApplication(host, { document, file }, PANEL);
    await run("browserPreview");
    expect(seen.panels).toEqual([PANEL]);
    expect(seen.files).toEqual([]);
  });

  it("hand over the HTML with its CSS, what was typed last included", async () => {
    covers("command:media.paged.web.command.exportHtml");
    const { host, document, file, seen, run } = setUp();
    contributeWebApplication(host, { document, file }, PANEL);
    await run("exportHtml");
    expect(seen.flushed).toBe(1);
    expect(seen.files).toHaveLength(1);
    expect(seen.files[0]!.name).toBe("Flyer.html");
    expect(seen.files[0]!.text).toContain("<h1>Fair</h1>");
    expect(seen.files[0]!.text).toContain("h1 { color: red }");
    expect(seen.failures).toEqual([]);
  });

  it("say why no flattened copy was made, and hand over none", async () => {
    covers("command:media.paged.web.command.saveFlattenedCopy");
    const { host, document, file, seen, run } = setUp();
    contributeWebApplication(host, { document, file }, PANEL);
    await run("saveFlattenedCopy");
    expect(seen.flushed).toBe(1);
    expect(seen.files).toEqual([]);
    expect(seen.failures).toEqual(["the document holds no HTML source"]);
  });

  it("are registered in a publication, where none is offered", async () => {
    const { host, commands, seen } = setUp();
    contributeDocumentCommands(host);
    expect([...commands.keys()]).toEqual(
      ["redrawPages", "browserPreview", "exportHtml", "saveFlattenedCopy"].map(
        (verb) => `media.paged.web.command.${verb}`,
      ),
    );
    for (const command of commands.values()) {
      expect(manifest.contributes.commands).toContain(command.id);
      expect(offered(command)).toBe(false);
      await command.handler({} as never);
    }
    expect([seen.panels, seen.files, seen.trees]).toEqual([[], [], 0]);
  });
});

it("the kind of document is the one the manifest names", () => {
  expect(WEB_KIND_ID).toBe("media.paged.web.documentKind.page");
  expect(manifest.contributes.documentKinds).toEqual([WEB_KIND_ID]);
});
