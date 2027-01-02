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

// The bundle as an application of data templates, on the real document and
// data engines: each of its commands through its registered handler. What
// the studio behind them does in full: application.headless.test.ts.

import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";

import type {
  BundleHost,
  DocumentKindContribution,
} from "@paged-media/plugin-api";
import { covers } from "@paged-media/test-kit";

import { headlessEnv, readiness } from "../conformance/env";

const gate = readiness(true);
const C = "media.paged.data.command.";
const FACE = new Uint8Array(
  readFileSync(
    new URL(
      "../../../../../../engine/core/corpus/fonts/Inter.ttf",
      import.meta.url,
    ),
  ),
);
const LIST = new TextEncoder().encode(
  "name,price,sku,category\nApple,2.10,A1,Fruit\nPear,3.20,A2,Fruit\n",
);

describe.skipIf(!gate.ready && !gate.required)(
  `the commands of a data template${gate.ready ? "" : ` (unavailable: ${gate.missing})`}`,
  () => {
    setDefaultTimeout(60_000);
    let open: { dispose(): void } | null = null;
    afterEach(() => {
      open?.dispose();
      open = null;
    });

    async function begin() {
      let kind: DocumentKindContribution | undefined;
      const files: { name: string; bytes: Uint8Array }[] = [];
      const views: (string | null)[] = [];
      /** `target` with some of its doors answered here. */
      const over = <T extends object>(target: T, doors: object): T =>
        new Proxy(target, {
          get: (o, p, r) => Reflect.get(p in doors ? doors : o, p, r),
        });
      const kept = { dispose() {} };
      const window = (given: BundleHost) =>
        over(given, {
          supports: (feature: string) =>
            [
              "contribute.documentKind@1",
              "document.createNative@1",
              "shell.views@1",
            ].includes(feature) || given.supports(feature as never),
          contribute: over(given.contribute, {
            view: () => kept,
            documentKind(offered: DocumentKindContribution) {
              kind = offered;
              return { active: true, ...kept };
            },
          }),
          shell: over(given.shell, {
            showView: (id: string | null) => void views.push(id),
            async saveFile(f: { suggestedName: string; bytes: Uint8Array }) {
              files.push({ name: f.suggestedName, bytes: f.bytes });
              return true;
            },
          }),
        });
      const env = await headlessEnv({ defaultFont: FACE, window });
      open = env;
      const offered = (verb: string) =>
        (env.command(C + verb).when as () => boolean)();
      const fire = async (verb: string) => {
        expect(offered(verb)).toBe(true);
        await env.command(C + verb).handler(env.host.editor);
      };
      const steps = async () => (await env.host.document.undoLog()).undoLen;
      const pages = async () =>
        (await env.host.document.collection("pages")).length;
      return { env, kind: kind!, files, views, offered, fire, steps, pages };
    }

    /** The product sheets with two records. */
    async function filled() {
      const at = await begin();
      await at.kind.newDocument(undefined, { template: "sheets" });
      at.env.pick([{ name: "list.csv", bytes: LIST }] as never);
      await at.fire("replaceData");
      return at;
    }

    it("replaceData reads the chosen file, as one step, and changes no page", async () => {
      covers("command:media.paged.data.command.replaceData");
      const at = await begin();
      expect(at.offered("replaceData")).toBe(false);
      await at.kind.newDocument(undefined, { template: "sheets" });
      const before = await at.env.host.document.tree();
      at.env.pick([{ name: "list.csv", bytes: LIST }] as never);
      await at.fire("replaceData");
      expect(at.env.session.getState().files.map((f) => f.fileName)).toEqual([
        "list.csv",
      ]);
      expect(await at.steps()).toBe(1);
      expect(await at.env.host.document.tree()).toEqual(before);
    });

    it("generatePages shows pages of their own, and showTemplate the template", async () => {
      covers(
        "command:media.paged.data.command.generatePages",
        "command:media.paged.data.command.showTemplate",
      );
      const at = await filled();
      const steps = await at.steps();
      await at.fire("generatePages");
      expect(at.views.at(-1)).toBe("media.paged.data.view.pages");
      expect([await at.pages(), await at.steps()]).toEqual([1, steps]);
      await at.fire("showTemplate");
      expect(at.views.at(-1)).toBeNull();
    });

    it("savePages hands over a project of the pages", async () => {
      covers("command:media.paged.data.command.savePages");
      const at = await filled();
      await at.fire("savePages");
      expect(at.files.map((f) => f.name)).toEqual(["Untitled pages.paged"]);
      expect(await at.pages()).toBe(1);
      await at.env.host.nativeDocument.open(at.files[0]!.bytes);
      expect(await at.pages()).toBe(2);
    });

    it("exportPagesPdf hands over the pages as PDF", async () => {
      covers("command:media.paged.data.command.exportPagesPdf");
      const at = await filled();
      await at.fire("exportPagesPdf");
      const [file] = at.files;
      expect(file!.name).toBe("Untitled pages.pdf");
      const text = new TextDecoder("latin1").decode(file!.bytes);
      expect(text.startsWith("%PDF-")).toBe(true);
      expect(text.match(/\/Type\s*\/Page\b/g)).toHaveLength(2);
      expect(await at.pages()).toBe(1);
    });
  },
);
