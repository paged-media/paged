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

// The source panel follows the host's selection: it reads it when it
// mounts as well as on each change, and what it showed for the last
// selection (its source, a refusal) does not outlive it.

import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it } from "bun:test";

import type { ElementId } from "@paged-media/plugin-api";

import { makeWebSourcePanel } from "../src/panels/web-source-panel";
import { A, mountPanel, reachHost, settle } from "./fixtures/panel-host";

const B = { kind: "rectangle", id: "uB" } as ElementId;

const has = (r: ReactTestRenderer, attr: string) =>
  r.root.findAll(
    (n) => typeof n.type === "string" && n.props[attr] !== undefined,
  ).length > 0;

describe("the source panel follows the selection", () => {
  it("a frame selected as the panel mounts is shown", async () => {
    const h = reachHost();
    const Panel = makeWebSourcePanel(h.host);
    let r!: ReactTestRenderer;
    await act(async () => {
      r = create(<Panel />);
      h.select([A]);
    });
    await settle();
    expect(has(r, "data-web-make")).toBe(false);
    expect(
      r.root.findAll((n) => n.props["data-web-panel"] === "empty"),
    ).toHaveLength(0);
  });

  it("a frame without a source after a web frame offers Make web frame, not the old source", async () => {
    const h = reachHost();
    const r = await mountPanel(h);
    expect(has(r, "data-web-make")).toBe(false);
    await act(async () => h.select([B]));
    await settle();
    expect(has(r, "data-web-make")).toBe(true);
    await act(async () => h.select([A]));
    await settle();
    expect(has(r, "data-web-make")).toBe(false);
  });

  it("a refusal shown for one selection is gone after the next", async () => {
    const h = reachHost();
    h.labels.delete("uA");
    (
      h.host.document as unknown as { setMetadata: () => Promise<unknown> }
    ).setMetadata = async () => ({
      applied: false,
      error: { kind: "rejected", reason: "locked" },
    });
    const r = await mountPanel(h);
    await act(async () =>
      r.root
        .find(
          (n) =>
            typeof n.type === "string" &&
            n.props["data-web-make"] !== undefined,
        )
        .props.onClick(),
    );
    await settle();
    expect(has(r, "data-web-panel-error")).toBe(true);
    await act(async () => h.select([B]));
    await settle();
    expect(has(r, "data-web-panel-error")).toBe(false);
  });
});
