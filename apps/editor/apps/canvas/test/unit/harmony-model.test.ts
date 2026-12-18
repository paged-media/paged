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

// The Harmony tab's save, as data (Direct Layout 19.05): each colour finds
// the swatch the document already holds (by id, or by its hex name), and a
// save under a group's name gives that group these colours instead of
// making a second group. The tab's own behaviour is tested over the engine
// in test/panels/color-harmony.dom.test.tsx.

import { describe, expect, test } from "bun:test";

import type { ColorGroupSummary, SwatchSummary } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";

import {
  existingSwatch,
  harmonyMutation,
  harmonySwatchId,
  planHarmonySave,
  reusesExisting,
} from "../../src/panels/color/harmony-model";

const RED: [number, number, number] = [228, 52, 32];
const GREEN: [number, number, number] = [32, 228, 52];
const BLUE: [number, number, number] = [52, 32, 228];

const swatch = (selfId: string, name: string) =>
  ({ selfId, name, kind: "process" }) as unknown as SwatchSummary;
const group = (selfId: string, name: string, members: string[]) =>
  ({ selfId, name, members }) as unknown as ColorGroupSummary;

describe("harmony model", () => {
  test("a colour's swatch is found by its id or by its hex name, with or without #, in any case", () => {
    covers("panel:paged.color");
    expect(harmonySwatchId(RED)).toBe("Color/guide-e43420");
    expect(
      existingSwatch([swatch("Color/guide-e43420", "x")], RED)?.selfId,
    ).toBe("Color/guide-e43420");
    expect(existingSwatch([swatch("Color/u1", "#E43420")], RED)?.selfId).toBe(
      "Color/u1",
    );
    expect(existingSwatch([swatch("Color/u2", "e43420")], RED)?.selfId).toBe(
      "Color/u2",
    );
    expect(existingSwatch([swatch("Color/u3", "Red")], RED)).toBeUndefined();
  });

  test("a first save creates the missing swatches and the group in one batch", () => {
    covers("panel:paged.color");
    const plan = planHarmonySave(
      "  Fold triad ",
      [RED, GREEN, BLUE],
      [swatch("Color/u1", "#E43420")],
      [],
    );
    expect(plan.name).toBe("Fold triad");
    expect(plan.group).toBeNull();
    expect(plan.members.map((m) => [m.id, m.existing])).toEqual([
      ["Color/u1", true],
      ["Color/guide-20e434", false],
      ["Color/guide-3420e4", false],
    ]);
    expect(reusesExisting(plan)).toBe(true);
    const m = harmonyMutation(plan) as unknown as {
      op: string;
      args: { ops: Array<{ op: string; args: { spec: unknown } }> };
    };
    expect(m.op).toBe("batch");
    expect(m.args.ops.map((o) => o.op)).toEqual([
      "createSwatch",
      "createSwatch",
      "createColorGroup",
    ]);
    expect(m.args.ops[2]!.args.spec).toEqual({
      name: "Fold triad",
      members: ["Color/u1", "Color/guide-20e434", "Color/guide-3420e4"],
    });
  });

  test("a colour twice in the harmony is one member", () => {
    covers("panel:paged.color");
    const plan = planHarmonySave("Pair", [RED, RED, GREEN], [], []);
    expect(plan.members).toHaveLength(2);
  });

  test("the same name again, any case: the group of that name is reused, and nothing is written when it already holds these colours", () => {
    covers("panel:paged.color");
    const ids = [
      "Color/guide-e43420",
      "Color/guide-20e434",
      "Color/guide-3420e4",
    ];
    const swatches = ids.map((id) => swatch(id, id.slice(-6).toUpperCase()));
    const same = planHarmonySave("fold TRIAD", [RED, GREEN, BLUE], swatches, [
      group("ColorGroup/g1", "Fold triad", ids),
    ]);
    expect(same.group?.selfId).toBe("ColorGroup/g1");
    expect(reusesExisting(same)).toBe(true);
    expect(harmonyMutation(same)).toBeNull();

    const other = planHarmonySave("Fold triad", [RED, GREEN], swatches, [
      group("ColorGroup/g1", "Fold triad", ids),
    ]);
    expect(harmonyMutation(other)).toEqual({
      op: "editColorGroup",
      args: {
        groupId: "ColorGroup/g1",
        spec: {
          selfId: "ColorGroup/g1",
          name: "Fold triad",
          members: ids.slice(0, 2),
        },
      },
    } as never);
  });
});
