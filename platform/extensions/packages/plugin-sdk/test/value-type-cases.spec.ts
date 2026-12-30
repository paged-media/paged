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

// The cases a value type's check and defaults are held to. The native host
// (engine ADR 1539) reads the same file, so a module's command refuses the
// same arguments, in the same words, wherever it is run.

import { describe, expect, it } from "bun:test";

import type { PropertySchema, ValueType } from "@paged-media/plugin-api";

import { applyDefaults, validateValue } from "../src/object-schema";
import cases from "./fixtures/value-type-cases.json";

interface Case {
  type: ValueType;
  row?: Pick<PropertySchema, "nullable" | "range">;
  value: unknown;
  refused?: string;
  filled?: unknown;
}

describe("value types", () => {
  it("fit or refuse a value as the shared cases say", () => {
    for (const c of cases as unknown as Case[]) {
      const why = validateValue(c.type, c.value, c.row);
      expect(why, JSON.stringify(c)).toBe(c.refused ?? null);
      if (c.filled !== undefined)
        expect(applyDefaults(c.type, c.value)).toEqual(c.filled as never);
    }
  });
});
