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

// What a client says of an engine that never ran, apart from one that ran
// and stopped: the failure notice words them differently.

import { expect, test } from "bun:test";

import { CanvasClient, PROTOCOL_VERSION } from "@paged-media/client";

function worker() {
  const heard = new Map<string, Set<(e: never) => void>>();
  const on = (type: string) =>
    heard.get(type) ?? heard.set(type, new Set()).get(type)!;
  const w = {
    postMessage: () => undefined,
    terminate: () => undefined,
    addEventListener: (type: string, l: (e: never) => void) =>
      void on(type).add(l),
    removeEventListener: (type: string, l: (e: never) => void) =>
      void on(type).delete(l),
  };
  const fire = (type: string, event: unknown) => {
    for (const l of on(type)) l(event as never);
  };
  const say = (kind: string, payload: unknown) =>
    fire("message", {
      data: { seq: null, protocol: PROTOCOL_VERSION, kind, payload },
    });
  return {
    client: new CanvasClient({ workerFactory: () => w as unknown as Worker }),
    fire,
    say,
  };
}

test("an engine that never answered failed to start; one that did, stopped", () => {
  const missing = worker();
  expect(missing.client.failedToStart).toBe(false);
  missing.fire("error", { message: "" });
  expect(missing.client.failedToStart).toBe(true);

  const wasm = worker();
  wasm.say("warning", { kind: "initFailed", details: "fetch failed" });
  expect(wasm.client.failedToStart).toBe(true);

  const ran = worker();
  ran.say("documentList", {});
  ran.fire("error", { message: "trap" });
  expect(ran.client.failure).not.toBeNull();
  expect(ran.client.failedToStart).toBe(false);
});
