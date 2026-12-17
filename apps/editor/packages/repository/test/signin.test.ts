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

// Signing in keeps its tokens in the storage the caller gives (the editor's
// own, `editorStorage(scope)`), never in the page's localStorage directly:
// an embedded editor's sign-in stays out of the host page's storage.

import { strict as assert } from "node:assert";
import { test } from "node:test";

import { bytesToBase64Url } from "@paged-media/helpers";

import { accessToken, signedInAs, signOut } from "../src/signin.ts";

const SERVER = "https://server.example";
const TOKENS = `paged.server.${SERVER}.tokens`;

function editorStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => void values.set(k, v),
    removeItem: (k: string) => void values.delete(k),
  };
}

const jwt = (sub: string) =>
  `h.${bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ sub })))}.s`;

test("the tokens are read from and forgotten in the editor's storage, under their key", async () => {
  const g = globalThis as Record<string, unknown>;
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("the page's localStorage was reached");
    },
  });
  try {
    const storage = editorStorage();
    assert.equal(signedInAs(`${SERVER}/`, storage), null);
    assert.equal(await accessToken(SERVER, storage), null);
    const access = jwt("actor-1");
    storage.setItem(
      TOKENS,
      JSON.stringify({ access, refresh: "r", expiresAt: Date.now() + 60_000 }),
    );
    assert.equal(signedInAs(`${SERVER}/`, storage), "actor-1");
    assert.equal(await accessToken(SERVER, storage), access);
    // Another editor's storage knows nothing of it.
    assert.equal(signedInAs(SERVER, editorStorage()), null);
    signOut(`${SERVER}/`, storage);
    assert.deepEqual([...storage.values.keys()], []);
  } finally {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete g.localStorage;
  }
});
