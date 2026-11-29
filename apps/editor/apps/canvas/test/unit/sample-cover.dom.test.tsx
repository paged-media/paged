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

// Editor ADR 1243 — a sample's cover comes from the catalog's host, another
// origin: it is read through the network wall and shown from a `blob:` URL
// (the resource policy admits no other origin's picture), freed when the
// cover goes. One the wall refuses keeps its box, marked missing.

import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";
import { SampleCover } from "../../src/samples/SampleCover";

afterEach(cleanup);

const COVER = "https://samples.example/covers/a.jpg";

test("a cover on another origin is shown from local bytes, freed when it goes", async () => {
  const asked: string[] = [];
  const revoke = URL.revokeObjectURL;
  const revoked: string[] = [];
  URL.revokeObjectURL = (u: string) => {
    revoked.push(u);
    revoke.call(URL, u);
  };
  try {
    const fetch = async (url: string) => {
      asked.push(url);
      return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
        headers: { "content-type": "image/jpeg" },
      });
    };
    const r = render(<SampleCover src={COVER} fetch={fetch} />);
    await waitFor(() =>
      expect(
        r.container.querySelector("img[data-empty-sample-cover]"),
      ).not.toBeNull(),
    );
    const img = r.container.querySelector("img")!;
    expect(asked).toEqual([COVER]);
    expect(img.getAttribute("src")!.startsWith("blob:")).toBe(true);
    r.unmount();
    expect(revoked).toEqual([img.getAttribute("src")!]);
  } finally {
    URL.revokeObjectURL = revoke;
  }
});

test("a cover the wall refuses keeps its box, marked missing", async () => {
  const fetch = async (url: string): Promise<Response> => {
    const e = Object.assign(new Event("securitypolicyviolation"), {
      effectiveDirective: "connect-src",
      blockedURI: url,
      disposition: "enforce",
    });
    queueMicrotask(() => globalThis.dispatchEvent(e));
    throw new TypeError("Failed to fetch");
  };
  const r = render(<SampleCover src={COVER} fetch={fetch} />);
  expect(
    r.container
      .querySelector("[data-empty-sample-cover]")!
      .getAttribute("data-empty-sample-cover"),
  ).toBe("loading");
  await waitFor(() =>
    expect(
      r.container.querySelector('[data-empty-sample-cover="missing"]'),
    ).not.toBeNull(),
  );
  expect(r.container.querySelector("img")).toBeNull();
});
