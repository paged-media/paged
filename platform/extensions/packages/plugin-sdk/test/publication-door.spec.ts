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

// @feat: plugin-platform.publication-door
//
// Extensions ADR 1114 — `host.publication.signOff`: the gate, the requester
// from the manifest, what the host is handed, and the hosts that cannot ask.

import { describe, expect, it } from "bun:test";

import type {
  PluginManifest,
  SignOffRequest,
  SignOffResult,
} from "@paged-media/plugin-api";

import { createBundleHost, PluginCapabilityError } from "../src";
import { createHeadlessHost } from "../src/harness";
import { silentConsole as silent } from "../src/testing";
import { makeFakeEditor } from "./fake-editor";

const manifest = (
  capabilities: PluginManifest["capabilities"] = {},
): PluginManifest => ({
  id: "media.paged.test",
  name: "paged.test",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities,
});

const GRANT = { publication: { signOff: true } };
const SIGNED: SignOffResult = {
  signedOff: true,
  status: "approved",
  by: "Ada Reader",
  release: { name: "spring", commit: "c1" },
  unchecked: [],
  otherErrors: [],
};

function hostWith(capabilities: PluginManifest["capabilities"], wired = true) {
  const asked: [SignOffRequest, { id: string; name: string }][] = [];
  const { host } = createBundleHost(
    () => makeFakeEditor().editor,
    manifest(capabilities),
    {
      console: silent,
      capabilityMode: "enforce",
      ...(wired
        ? {
            publication: {
              async signOff(
                request: SignOffRequest,
                requester: { id: string; name: string },
              ) {
                asked.push([request, requester]);
                return SIGNED;
              },
            },
          }
        : {}),
    },
  );
  return { host, asked };
}

describe("host.publication — ADR 1114 [plugin-platform.publication-door]", () => {
  it("asks the host as the manifest's plug-in, with what it suggests cleaned", async () => {
    const { host, asked } = hostWith(GRANT);
    expect(host.supports("publication.signOff@1")).toBe(true);
    expect(await host.publication.signOff()).toEqual(SIGNED);
    await host.publication.signOff({
      release: "  spring  ",
      note: " ",
      dataErrors: 2,
      // What the contract does not carry does not pass.
      by: "someone else",
    } as SignOffRequest);
    await host.publication.signOff({ dataErrors: -1 });
    const me = { id: "media.paged.test", name: "paged.test" };
    expect(asked).toEqual([
      [{}, me],
      [{ release: "spring", dataErrors: 2 }, me],
      [{}, me],
    ]);
  });

  it("is refused undeclared, and asks no one", async () => {
    for (const caps of [{}, { publication: { signOff: false } }]) {
      const { host, asked } = hostWith(caps);
      await expect(host.publication.signOff()).rejects.toBeInstanceOf(
        PluginCapabilityError,
      );
      expect(asked).toEqual([]);
    }
  });

  it("rejects, unsupported, where the host cannot ask a person", async () => {
    const bare = hostWith(GRANT, false).host;
    expect(bare.supports("publication.signOff@1")).toBe(false);
    await expect(bare.publication.signOff()).rejects.toThrow(
      /no publication backend/,
    );
    const headless = await createHeadlessHost();
    try {
      let supported: boolean | undefined;
      headless.loadBundle({
        manifest: manifest(GRANT),
        activate(h) {
          supported = h.supports("publication.signOff@1");
          return { dispose() {} };
        },
      });
      expect(supported).toBe(false);
    } finally {
      headless.dispose?.();
    }
  });
});
