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

// A document whose data was set up without an editor (a script, a job, the
// command line; engine ADR 1541) is the editor's own: opened here, its
// sources, queries, bindings, data sets and merge are found, nothing is
// written into it, and the work goes on from there. The file is held to what
// the host makes by engine/core/crates/paged-host/tests/it/data.rs.

import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";

import { headlessEnv, readiness } from "../conformance/env";

const gate = readiness(true);
const D = "plugin:media.paged.data";
const later = () => new Promise((r) => setTimeout(r, 400));

describe.skipIf(!gate.ready && !gate.required)(
  `a document whose data a script set up [data.plugin.persistence]${gate.ready ? "" : ` (unavailable: ${gate.missing})`}`,
  () => {
    setDefaultTimeout(60_000);
    const envs: { dispose(): void }[] = [];
    afterEach(() => {
      while (envs.length) envs.pop()!.dispose();
    });

    async function open() {
      const env = await headlessEnv();
      envs.push(env);
      const file = new URL("../fixtures/native-data.paged", import.meta.url);
      const mark = env.mark();
      await env.h.documents.openBeside(new Uint8Array(readFileSync(file)));
      await env.session.whenRestored();
      await env.settle();
      await later();
      expect(env.writesSince(mark)).toEqual([]);
      const meta = await env.host.editor.client.documentMeta();
      expect(meta.dirty).toBe(false);
      return env;
    }
    type Env = Awaited<ReturnType<typeof open>>;
    const read = async (env: Env, address: string, path: string) => {
      const v = await env.objects.get(address as never, path);
      return v.kind === "value" ? v.value : v;
    };
    const weights = async (env: Env) => {
      const frames = await env.objects.query("textFrame" as never);
      const all = frames.map((f) => read(env, f, "frameStrokeWeight"));
      const set = (await Promise.all(all)).filter((w) => typeof w === "number");
      return set.map((w) => w.toFixed(3));
    };

    it("is found as it was left, and nothing is written into it", async () => {
      const env = await open();
      const state = env.session.getState();
      expect(state.sources).toEqual(["parts"]);
      expect(state.queries).toEqual(["q"]);
      expect(state.bindings).toEqual(["weight"]);
      expect(await env.objects.query(`${D}/dataSet` as never)).toEqual([
        `${D}/dataSet/Beta`,
      ]);
      expect(await weights(env)).toContain("5.669");
    });

    it("another record is applied to it, and a data set stays until it is relinked", async () => {
      const env = await open();
      const run = (name: string, args: object) =>
        env.objects.invoke(`media.paged.data.${name}` as never, args as never);
      const outcome = async (record: number) => {
        const r = (await run("apply", { record })) as unknown as {
          applied: { outcome: string }[];
        };
        return r.applied.map((a) => a.outcome);
      };
      expect(await outcome(2)).toEqual(["written"]);
      expect(await weights(env)).toContain("17.008");
      await run("applyDataSet", { name: "Beta" });
      expect(await weights(env)).toContain("11.339");
      expect(await outcome(2)).toEqual(["kept"]);
      expect(await weights(env)).toContain("11.339");
      await env.objects.set(`${D}/binding/weight` as never, "status", "linked");
      expect(await outcome(2)).toEqual(["written"]);
      expect(await weights(env)).toContain("17.008");
    });

    it("its merge made again takes the pages of the first away", async () => {
      const env = await open();
      const pages = async () =>
        (await env.host.document.collection("pages")).length;
      const before = await pages();
      const r = await env.objects.invoke(
        "media.paged.data.merge" as never,
        {} as never,
      );
      expect(r).toMatchObject({ ok: true, records: 3 });
      await env.settle();
      expect(await pages()).toBe(before);
      await env.undo();
      expect(await pages()).toBe(before);
    });
  },
);
