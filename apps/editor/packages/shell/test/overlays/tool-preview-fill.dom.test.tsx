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

// A closed preview path's fill (Direct Layout 10.09; extensions ADR 348,
// amendment 6): the face a click acts on, the faces a drag merges or
// removes, a paint as itself; a face with a hole filled even-odd; an open
// contour never filled.

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { OverlayProps } from "../../src";
import { renderPreviewShape } from "../../src/overlays/tool-preview";
import type { ToolPreviewShape } from "../../src/state/overlay-signals-context";

afterEach(() => cleanup());

const props = {
  pageRects: new Map([["p1", { x: 10, y: 20, w: 612, h: 792 }]]),
  camera: { x: 0, y: 0, scale: 1 },
} as unknown as OverlayProps;

type Pt = [number, number];

/** A square from (a, a) to (b, b), corner points only. */
function square(a: number, b: number) {
  const corners: Pt[] = [
    [a, a],
    [b, a],
    [b, b],
    [a, b],
  ];
  return corners.map((p) => ({ anchor: p, left: p, right: p }));
}

function drawn(shape: ToolPreviewShape): SVGPathElement {
  const { container } = render(<svg>{renderPreviewShape(shape, props)}</svg>);
  return container.querySelector("path")!;
}

describe("a preview path's fill", () => {
  test("the region a click acts on, a merge and a removal are the overlay's tokens, translucent; a paint is itself", () => {
    const of = (fill: "region" | "merge" | "remove" | `#${string}`) => {
      const path = drawn({
        pageId: "p1",
        anchors: square(0, 100),
        close: true,
        fill,
      });
      return [
        path.getAttribute("fill"),
        path.getAttribute("fill-opacity"),
        path.getAttribute("data-preview-fill"),
      ];
    };
    expect(of("region")).toEqual(["var(--overlay-snap)", "0.2", "region"]);
    cleanup();
    expect(of("merge")).toEqual(["var(--overlay-guide)", "0.3", "merge"]);
    cleanup();
    expect(of("remove")).toEqual(["var(--overlay-target)", "0.3", "remove"]);
    cleanup();
    expect(of("#c0ffee")).toEqual(["#c0ffee", "0.6", "#c0ffee"]);
  });

  test("a face with a hole is two contours, each closed on its own start, filled even-odd", () => {
    const path = drawn({
      pageId: "p1",
      anchors: [...square(0, 100), ...square(25, 75)],
      subpathStarts: [4],
      close: true,
      fill: "region",
    });
    const d = path.getAttribute("d")!;
    expect(d.match(/M /g)).toHaveLength(2);
    expect(d.match(/Z/g)).toHaveLength(2);
    // The page origin is (10, 20): the hole starts at (35, 45).
    expect(d).toContain("M 35,45");
    expect(path.getAttribute("fill-rule")).toBe("evenodd");
  });

  test("an open contour, or one without a fill, is an outline only", () => {
    expect(
      drawn({
        pageId: "p1",
        anchors: square(0, 100),
        close: false,
        fill: "region",
      }).getAttribute("fill"),
    ).toBe("none");
    cleanup();
    const plain = drawn({ pageId: "p1", anchors: square(0, 100), close: true });
    expect(plain.getAttribute("fill")).toBe("none");
    expect(plain.hasAttribute("data-preview-fill")).toBe(false);
  });
});
