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

// Lock to this object (the brief's 07.03): the per-editor lock store. A
// lock belongs to its document; details read for a target the panel has
// left are dropped.

import { describe, expect, test } from "bun:test";

import type { ElementId } from "@paged-media/client";

import { lockApplies, panelLocksOf } from "../../src/layout/direct/PanelLock";
import { createEditorScope } from "../../src/state/editor-scope";
import { objectTarget } from "../../src/state/target-identity";

const frame = (id: string) => ({ kind: "textFrame", id }) as ElementId;

describe("panel locks", () => {
  test("a lock per panel, for its document only; details for a target the panel left are dropped", () => {
    const scope = createEditorScope();
    const locks = panelLocksOf(scope);
    const lock = {
      docId: "doc-1",
      elementId: frame("u1"),
      name: null,
      page: null,
    };
    locks.lock("paged.paragraph", lock);
    expect(lockApplies(locks.get("paged.paragraph"), "doc-1")).toBe(true);
    expect(lockApplies(locks.get("paged.paragraph"), "doc-2")).toBe(false);
    expect(lockApplies(locks.get("paged.swatches"), "doc-1")).toBe(false);
    locks.refine("paged.paragraph", objectTarget("doc-1", frame("u1")), {
      name: "Headline",
      page: 6,
    });
    expect(locks.get("paged.paragraph")).toMatchObject({
      name: "Headline",
      page: 6,
    });
    // Relocked to another object: a late answer for the first is dropped.
    locks.lock("paged.paragraph", { ...lock, elementId: frame("u2") });
    locks.refine("paged.paragraph", objectTarget("doc-1", frame("u1")), {
      name: "Headline",
    });
    expect(locks.get("paged.paragraph")?.name).toBeNull();
    locks.release("paged.paragraph");
    expect(locks.get("paged.paragraph")).toBeNull();
    // Another editor has its own locks.
    expect(panelLocksOf(createEditorScope()).get("paged.paragraph")).toBeNull();
  });
});
