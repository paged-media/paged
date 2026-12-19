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

// The record preview of the Data layout's bar, where another document comes
// on screen (extensions ADR 1117): two documents may have the same query
// and the same record number, and nothing of the one shows in the other.

import { describe, expect, test } from "bun:test";
import type { BundleHost } from "@paged-media/plugin-api";

import { createRecordView } from "../bar/record-view";
import type { DataSourceSession } from "../session";

function rig() {
  let open: (() => void) | null = null;
  const host = {
    document: {
      onDidOpen: (l: () => void) => {
        open = l;
        return { dispose: () => void (open = null) };
      },
    },
  } as unknown as BundleHost;
  let answer: (url: string) => void = () => {};
  const session = {
    getState: () => ({ queries: ["q"], sources: [] }),
    listQueries: () => [],
    recordCount: async () => 3,
    setPreviewPosition() {},
    newlyOversetAt: async () => ["story"],
    pictureAt: () =>
      new Promise((resolve) => {
        answer = (url) => resolve({ url, overset: ["story"] });
      }),
  } as unknown as DataSourceSession;
  const view = createRecordView(host, session);
  return {
    view,
    open: () => open!(),
    answer: (url: string) => answer(url),
    heard: () => open !== null,
  };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the record preview under several open documents [data.bindings]", () => {
  test("another document starts with no picture and no overset, whichever came last", async () => {
    const r = rig();
    await r.view.sync();
    const shown = r.view.show();
    await settle();
    r.answer("blob:a");
    await shown;
    expect(r.view.get()).toMatchObject({
      showing: true,
      picture: { url: "blob:a" },
      overset: ["story"],
    });

    r.open();
    expect(r.view.get()).toMatchObject({
      showing: false,
      picture: null,
      overset: null,
    });

    // A picture still being drawn when the next document opens is dropped.
    await r.view.sync();
    const late = r.view.show();
    await settle();
    r.open();
    await r.view.sync();
    r.answer("blob:late");
    await late;
    expect(r.view.get()).toMatchObject({ picture: null, busy: false });
  });

  test("it stops listening with the bar", () => {
    const r = rig();
    r.view.dispose();
    expect(r.heard()).toBe(false);
  });
});
