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

// Editor ADR 285, amendment 2026-12-29: a step in Edit > Undo and History
// says what was done. A property write is named by its property, whatever
// carries it; a name its caller gave shows as written.

import { describe, expect, test } from "bun:test";

import { stepText } from "../../../src/panels/review/history-steps";

const words = (key: string) => key.split(".").at(-1)!;
const at = (path: string) =>
  stepText({ label: `Change ${path}`, key: `set:${path}` }, words);

describe("a step's words", () => {
  test("a property is named alike on a frame, in text and on an object", () => {
    expect(at("frameOpacity")).toBe("changeOpacity");
    expect(at("opacity")).toBe("changeOpacity");
    expect(at("frameFillColor")).toBe("changeFill");
    expect(at("characterFillColor")).toBe("changeFill");
    expect(at("frame.strokeWeight")).toBe("changeStrokeWeight");
    expect(at("characterFontSize")).toBe("changeTypeSize");
    expect(at("characterFontFamily")).toBe("changeFont");
    expect(at("characterLeading")).toBe("leading");
    expect(at("paragraphJustification")).toBe("changeAlignment");
    expect(at("appliedParagraphStyle")).toBe("paragraphStyle");
    expect(at("itemLayer")).toBe("moveToLayer");
  });

  test("a property without its own words keeps the engine's", () => {
    expect(at("paragraphKeepWithNext")).toBe("Change paragraphKeepWithNext");
  });

  test("an operation on several objects has its own words", () => {
    const step = (key: string) => stepText({ label: "Engine's", key }, words);
    expect(step("alignItems")).toBe("align");
    expect(step("alignItems:distribute")).toBe("distribute");
    expect(step("deleteItems")).toBe("delete");
    expect(step("moveGuide")).toBe("moveGuide");
    expect(step("setTemplateField")).toBe("templateField");
  });

  test("a caller's name is shown as written", () => {
    expect(stepText({ label: "Draw rectangle", key: null }, words)).toBe(
      "Draw rectangle",
    );
  });
});
