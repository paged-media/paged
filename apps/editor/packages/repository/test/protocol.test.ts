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

// The editor's client of a paged.server, held to the exchange the native
// client recorded (`engine/core/crates/paged-sync/tests/protocol.json`, the
// one `paged library push` and `pull` run): the same documents at the same
// moment make the same requests, byte for byte. No server is needed.

import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";

import { initSync, Repository } from "@paged-media/canvas-wasm/repo";

import { memoryFs } from "../src/fs.ts";
import { Library, RemoteError } from "../src/library.ts";

type Body = null | { json: unknown } | { base64: string };
interface Exchange {
  method: string;
  path: string;
  request: Body;
  status: number;
  answer: Body;
}
interface Recording {
  owner: string;
  token: string;
  now: number;
  repo: string;
  documents: string[];
  steps: { step: string; exchanges: Exchange[] }[];
}

const recorded: Recording = JSON.parse(
  readFileSync(
    new URL(
      "../../../../../engine/core/crates/paged-sync/tests/protocol.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

initSync({
  module: readFileSync(
    new URL(
      import.meta
        .resolve("@paged-media/canvas-wasm/repo/paged_repo_wasm_bg.wasm"),
    ),
  ),
});

const SERVER = "https://paged.example";
const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

function sent(body: BodyInit | null | undefined): Body {
  if (body === null || body === undefined) return null;
  if (typeof body === "string") return { json: JSON.parse(body) };
  return { base64: Buffer.from(body as Uint8Array).toString("base64") };
}

function received(body: Body): BodyInit | null {
  if (body === null) return null;
  if ("json" in body) return JSON.stringify(body.json);
  return Buffer.from(body.base64, "base64");
}

test("the editor's client makes the recorded exchange", async () => {
  let expected: Exchange[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const next = expected.shift();
    const made = {
      method: init.method ?? "GET",
      path: url.slice(SERVER.length),
      request: sent(init.body),
    };
    assert.deepEqual(
      made,
      next && { method: next.method, path: next.path, request: next.request },
    );
    const headers = init.headers as Record<string, string>;
    assert.equal(headers.authorization, `Bearer ${recorded.token}`);
    return new Response(received(next!.answer), { status: next!.status });
  }) as typeof fetch;

  const steps = [...recorded.steps];
  const during = async (step: string, run: () => Promise<unknown>) => {
    const next = steps.shift();
    assert.equal(next?.step, step);
    expected = [...next!.exchanges];
    await run();
    assert.deepEqual(expected, [], `${step}: requests not made`);
  };

  let ids = 0;
  const library = () =>
    new Library(memoryFs(), {
      createRepository: (owner) => new Repository(owner),
      owner: recorded.owner,
      newId: () => `doc-${++ids}`,
      now: () => recorded.now,
    });
  const files = recorded.documents.map((d) => Buffer.from(d, "base64"));
  const remote = { url: SERVER, repo: recorded.repo, token: recorded.token };
  const refused = (e: unknown) =>
    e instanceof RemoteError && [403, 409].includes(e.status);

  const a = library();
  const b = library();
  const mine = await a.importFile(files[0], "brochure.idml");
  await during("A pushes a new document", () => a.push(mine.id, remote));
  await a.save(mine.id, files[1]);
  await during("A pushes an edit", () => a.push(mine.id, remote));
  let copy = "";
  await during("B clones", async () => {
    copy = (await b.clone(remote, "brochure")).id;
  });
  await a.save(mine.id, files[2]);
  await during("A pushes again", () => a.push(mine.id, remote));
  await during("B pulls", async () => {
    assert.equal((await b.pull(copy, remote)).changed, true);
  });
  await during("B is up to date", async () => {
    assert.equal((await b.pull(copy, remote)).changed, false);
  });
  await a.save(mine.id, files[3]);
  await during("A pushes first", () => a.push(mine.id, remote));
  await b.save(copy, files[4]);
  await during("B may not push over it", () =>
    assert.rejects(b.push(copy, remote), refused),
  );
  await during("nor pull past its own edit", () =>
    assert.rejects(b.pull(copy, remote), /forward/),
  );
  assert.deepEqual(steps, []);
});
