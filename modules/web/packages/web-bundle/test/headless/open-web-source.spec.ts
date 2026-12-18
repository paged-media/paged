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

// Open web source (Direct Layout 27.02: the Properties panel's "Local
// inputs" and "Review draft") on the real engine: it opens the Web source
// panel and writes nothing to the document.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type { CommandContribution } from "@paged-media/plugin-api";
import type { HeadlessHost } from "@paged-media/plugin-sdk";
import { covers } from "@paged-media/test-kit";

import { webBundle } from "../../src";
import { openHost } from "../conformance/host";
import { W1_EMPTY_PAGE } from "../fixtures/corpus";

const C = "media.paged.web.command.";
let h: HeadlessHost;
let opened: string[];

const fire = (id: string, payload?: unknown): Promise<unknown> => {
  const c = h.contributions.find((x) => x.kind === "command" && x.id === id);
  if (!c) throw new Error(`no command ${id}`);
  return Promise.resolve(
    (c.value as CommandContribution).handler(undefined, payload),
  );
};

beforeEach(async () => {
  opened = [];
  h = await openHost({
    shell: { openPanel: (id: string) => void opened.push(id) } as never,
  });
  await h.load(W1_EMPTY_PAGE.bytes());
  h.loadBundle(webBundle);
}, 60_000);

afterEach(() => h?.dispose());

describe("Open web source on the real engine", () => {
  it("opens the Web source panel at the tab asked for and changes nothing in the document", async () => {
    covers("command:media.paged.web.command.openWebSource");
    await fire(`${C}insertWebFrame`);
    opened = [];
    const before = JSON.stringify(await h.host.document.tree());
    await fire(`${C}openWebSource`, { tab: "inputs" });
    await fire(`${C}openWebSource`, { tab: "layout", review: true });
    expect(opened).toEqual([
      "media.paged.web.panel.source",
      "media.paged.web.panel.source",
    ]);
    expect(JSON.stringify(await h.host.document.tree())).toBe(before);
  });
});
