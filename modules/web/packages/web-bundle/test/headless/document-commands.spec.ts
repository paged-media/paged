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

// The bundle as an application of web documents, on the real document engine
// and the real layout engine: each of its four actions through its
// registered handler, on a page that was typed.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type {
  BundleHost,
  CommandContribution,
  DocumentKindContribution,
} from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { webBundle } from "../../src";
import { autoRendererFor, discoverWebFrames } from "../../src/auto-render";
import {
  blitzPresent,
  layerText,
  primeBlitz,
  recordScene,
  requireBlitz,
  type SceneRecord,
} from "../conformance/blitz";
import { openHost } from "../conformance/host";

requireBlitz("web headless — the commands of a web document");

describe.skipIf(!blitzPresent)("the commands of a web document", () => {
  let h: HeadlessHost;
  let host: BundleHost;
  let kind: DocumentKindContribution;
  let rec: SceneRecord;
  let files: { name: string; bytes: Uint8Array }[];
  let panels: string[];

  beforeEach(async () => {
    h = await openHost();
    rec = recordScene(h);
    await h.newBlank(200, 200);
    files = [];
    panels = [];
    // What the application's window has and a headless host has not.
    const doors = (given: BundleHost) =>
      Object.create(given, {
        supports: {
          value: (feature: string) =>
            [
              "contribute.documentKind@1",
              "document.createNative@1",
              "shell.enterEditContext@1",
            ].includes(feature) || given.supports(feature as never),
        },
        contribute: {
          value: new Proxy(given.contribute, {
            get: (doorsOf, door, self) =>
              door === "documentKind"
                ? (offered: DocumentKindContribution) => {
                    kind = offered;
                    return { active: true, dispose() {} };
                  }
                : Reflect.get(doorsOf, door, self),
          }),
        },
        shell: {
          value: {
            enterEditContext: async () => true,
            openPanel: (id: string) => void panels.push(id),
            saveFile: async (f: {
              suggestedName: string;
              bytes: Uint8Array;
            }) => {
              files.push({ name: f.suggestedName, bytes: f.bytes });
              return true;
            },
          },
        },
      }) as BundleHost;
    h.loadBundle({
      ...webBundle,
      activate: (given) => webBundle.activate((host = doors(given))),
    });
    await primeBlitz(host);
    await kind.open({
      name: "fair.html",
      mimeType: "text/html",
      bytes: new TextEncoder().encode("<h1>Spring fair</h1><p>In May</p>"),
    });
    await autoRendererFor(host)!.idle();
  });
  afterEach(() => h.dispose());

  const fire = async (verb: string) => {
    const id = `media.paged.web.command.${verb}`;
    const found = h.contributions.find(
      (c) => c.kind === "command" && c.id === id,
    )!.value as CommandContribution;
    expect((found.when as () => boolean)()).toBe(true);
    await found.handler(undefined as never);
  };
  const steps = async () => (await host.document.undoLog()).undoLen;
  const frames = async () => (await discoverWebFrames(host)).found.length;

  it("redrawPages draws what the page shows once more, in no step", async () => {
    covers("command:media.paged.web.command.redrawPages");
    const drawn = rec.submits.length;
    expect(layerText([...rec.layers.values()][0])).toContain("Spring fair");
    await fire("redrawPages");
    expect(rec.submits.length).toBe(drawn + 1);
    expect(layerText([...rec.layers.values()][0])).toContain("Spring fair");
    expect(await steps()).toBe(0);
  });

  it("browserPreview opens the panel and draws nothing", async () => {
    covers("command:media.paged.web.command.browserPreview");
    const drawn = rec.submits.length;
    await fire("browserPreview");
    expect(panels).toEqual(["media.paged.web.panel.source"]);
    expect([rec.submits.length, await steps()]).toEqual([drawn, 0]);
  });

  it("exportHtml hands over a page that opens as it was", async () => {
    covers("command:media.paged.web.command.exportHtml");
    await fire("exportHtml");
    const [file] = files;
    expect(file!.name).toBe("fair.html");
    expect(new TextDecoder().decode(file!.bytes)).toContain(
      "<h1>Spring fair</h1><p>In May</p>",
    );
    await kind.open({ name: "again.html", mimeType: "", bytes: file!.bytes });
    expect(await frames()).toBe(1);
  });

  it("saveFlattenedCopy hands over page objects and keeps the source", async () => {
    covers("command:media.paged.web.command.saveFlattenedCopy");
    await fire("saveFlattenedCopy");
    expect(files.map((f) => f.name)).toEqual(["fair.paged"]);
    expect([await frames(), await steps()]).toEqual([1, 0]);
    await h.host.nativeDocument.open(files[0]!.bytes);
    expect(await frames()).toBe(0);
    expect(
      (await host.document.collection("stories")).length,
    ).toBeGreaterThanOrEqual(2);
  });
});
