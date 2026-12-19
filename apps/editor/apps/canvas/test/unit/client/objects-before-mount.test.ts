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

// Editor ADR 1232, amendment of 2026-12-19: a chrome that draws at once
// reads an object before the editor has mounted. That read fails, and the
// object model must still speak the engine's own protocol afterwards. It
// used to settle on the pre-71 table for the editor's life: every read of a
// text range then cost a list of the stories and a story's properties, and
// no core object could be created through it.

import { describe, expect, test } from "bun:test";

import { PROTOCOL_VERSION } from "@paged-media/client";
import type { PagedEditor } from "@paged-media/plugin-api";
import { createEditorScope } from "@paged-media/shell";

import { editorObjectsOf } from "../../../src/document/object-model";

describe("the object model read before the editor mounts", () => {
  test("a text range is asked for by its address once the editor is there", async () => {
    const objects = editorObjectsOf(createEditorScope());
    const address = "storyRange:st0@0..4";
    const early = await objects.registry
      .get(address, "characterFontSize")
      .catch(() => null);
    expect(early?.kind).not.toBe("value");

    const sent: string[] = [];
    const client = {
      async send(m: { kind: string; payload?: { address?: string } }) {
        sent.push(`${m.kind} ${m.payload?.address ?? ""}`.trim());
        return {
          protocol: PROTOCOL_VERSION,
          kind: "getResult",
          payload: { value: { type: "length", value: 12 }, error: null },
        };
      },
      async collection(name: string) {
        sent.push(`collection ${name}`);
        return [];
      },
      subscribe: () => () => {},
    };
    objects.setEditor({ client } as unknown as PagedEditor);
    // The first read finds out what the engine speaks; from then on a read
    // is one request, for the range itself.
    await objects.registry.get(address, "characterFontSize");
    sent.length = 0;
    await objects.registry.get(address, "characterFontSize");
    expect(sent.length).toBe(1);
    expect(sent[0]).toContain("requestGet");
  });
});
