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

// Data ADR 566 — the Bindings panel's workflow steps, record scrubber and
// outlier finder, rendered (happy-dom): a step is a button that says its
// state, the scrubber previews the record the slider settles on and the
// one typed, and an outlier row previews its record.

import { afterEach, describe, expect, it } from "bun:test";

import { act, cleanup, fireEvent, render } from "@testing-library/react";

import { FALLBACK_WIDGETS } from "@paged-media/plugin-sdk";

import {
  OutlierFinder,
  RecordScrubber,
  WorkflowSteps,
  measureImageRatio,
} from "../src/panels/data-workflow";
import { findOutliers } from "../src/outliers";
import { workflowStates } from "../src/workflow";

afterEach(() => cleanup());

/** An `Image` that decodes every picture as 300 × 200 and records what it
 *  was given to load. */
function fakeImage() {
  const loaded: string[] = [];
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 300;
    naturalHeight = 200;
    set src(v: string) {
      loaded.push(v);
      queueMicrotask(() => this.onload?.());
    }
  }
  const real = globalThis.Image;
  globalThis.Image = FakeImage as unknown as typeof Image;
  return { loaded, restore: () => (globalThis.Image = real) };
}

describe("a bound picture's ratio (read through the network wall)", () => {
  it("another origin's picture is decoded from local bytes, released after", async () => {
    const img = fakeImage();
    const asked: string[] = [];
    const revoke = URL.revokeObjectURL;
    const revoked: string[] = [];
    URL.revokeObjectURL = (u: string) => {
      revoked.push(u);
      revoke.call(URL, u);
    };
    try {
      const got = await measureImageRatio("https://cdn.example/a.png", {
        admits: (o) => o === "https://cdn.example",
        fetch: async (u) => {
          asked.push(u);
          return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), {
            headers: { "content-type": "image/png" },
          });
        },
      });
      expect(got).toEqual({ ratio: 1.5 });
      expect(asked).toEqual(["https://cdn.example/a.png"]);
      // The element was given the bytes, never the remote URL.
      expect(img.loaded).toHaveLength(1);
      expect(img.loaded[0]!.startsWith("blob:")).toBe(true);
      expect(revoked).toEqual(img.loaded);
    } finally {
      URL.revokeObjectURL = revoke;
      img.restore();
    }
  });

  it("a picture whose origin has no consent is missing, and nothing is fetched", async () => {
    const img = fakeImage();
    let asked = 0;
    try {
      const got = await measureImageRatio("https://cdn.example/a.png", {
        admits: () => false,
        fetch: async () => {
          asked++;
          return new Response("");
        },
      });
      expect(got).toEqual({
        ratio: null,
        missing: { by: "consent", origin: "https://cdn.example" },
      });
      expect(asked).toBe(0);
      expect(img.loaded).toEqual([]);
    } finally {
      img.restore();
    }
  });

  it("a picture the wall refuses is missing, not blank", async () => {
    const img = fakeImage();
    try {
      const got = await measureImageRatio("https://cdn.example/a.png", {
        admits: () => true,
        // The browser refuses the request and fires the violation.
        fetch: async (u) => {
          const e = Object.assign(new Event("securitypolicyviolation"), {
            effectiveDirective: "connect-src",
            blockedURI: u,
            disposition: "enforce",
          });
          queueMicrotask(() => globalThis.dispatchEvent(e));
          throw new TypeError("Failed to fetch");
        },
      });
      expect(got).toEqual({
        ratio: null,
        missing: { by: "wall", origin: "https://cdn.example" },
      });
      expect(img.loaded).toEqual([]);
    } finally {
      img.restore();
    }
  });

  it("a picture that does not come is missing; a data: picture is decoded as it is", async () => {
    const img = fakeImage();
    try {
      const gone = await measureImageRatio("https://cdn.example/a.png", {
        admits: () => true,
        fetch: async () => new Response("", { status: 404 }),
      });
      expect(gone.missing).toEqual({
        by: "unreachable",
        origin: "https://cdn.example",
      });
      const inline = "data:image/png;base64,iVBORw0KGgo=";
      expect(await measureImageRatio(inline)).toEqual({ ratio: 1.5 });
      expect(img.loaded).toEqual([inline]);
      // A path that names no URL is not measured.
      expect(await measureImageRatio("images/a.png")).toEqual({ ratio: null });
    } finally {
      img.restore();
    }
  });

  it("the outlier finder lists a missing picture with its cause", () => {
    const outliers = findOutliers([
      {
        bindingId: "p",
        label: "photo",
        kind: "image",
        values: [
          "https://cdn.example/a.png",
          "https://cdn.example/b.png",
          "https://far.example/c.png",
          "",
        ],
        ratios: [1.5, null, null, null],
        missing: [
          null,
          { by: "consent", origin: "https://cdn.example" },
          { by: "wall", origin: "https://far.example" },
          null,
        ],
      },
    ]);
    const r = render(
      <OutlierFinder
        outliers={outliers}
        scanning={false}
        checking={false}
        onScan={() => {}}
        onCheckOverflow={() => {}}
        onPreview={() => {}}
        current={null}
      />,
    );
    const rows = [...r.container.querySelectorAll("[data-data-outlier]")];
    expect(rows.map((x) => x.getAttribute("data-data-outlier"))).toEqual([
      "missing",
      "missing",
      "missing",
    ]);
    expect(rows.map((x) => x.textContent)).toEqual([
      "#2photo is missing: https://cdn.example has no consent (allow it in the data sources' origins)",
      "#3photo is missing: the editor's network policy does not admit https://far.example",
      "#4photo is missing",
    ]);
  });
});

describe("data workflow parts", () => {
  it("the steps say their state; the current one is the step to do", () => {
    const went: string[] = [];
    const r = render(
      <WorkflowSteps
        states={workflowStates({
          sources: 1,
          records: 3,
          bindings: 0,
          previewed: false,
          problems: null,
          published: false,
        })}
        onGo={(s) => went.push(s)}
      />,
    );
    const step = (id: string) =>
      r.container.querySelector(`[data-data-step="${id}"]`)!;
    expect(step("connect").getAttribute("data-state")).toBe("done");
    expect(step("bind").getAttribute("aria-current")).toBe("step");
    expect(step("bind").textContent).toBe("Bind fields");
    fireEvent.click(step("validate"));
    expect(went).toEqual(["validate"]);
  });

  it("the scrubber previews where the slider settles, the record typed, and Next", async () => {
    const previewed: number[] = [];
    const r = render(
      <RecordScrubber
        index={0}
        total={5}
        canRun
        onPreview={(n) => previewed.push(n)}
        NumericField={FALLBACK_WIDGETS.NumericField}
        message={null}
      />,
    );
    expect(
      r.container.querySelector('[data-testid="preview-position"]')!
        .textContent,
    ).toBe("Record 1 of 5");
    const slider = r.container.querySelector(
      "[data-data-scrubber]",
    ) as HTMLInputElement;
    fireEvent.change(slider, { target: { value: "2" } });
    fireEvent.change(slider, { target: { value: "4" } });
    await act(() => new Promise((res) => setTimeout(res, 200)));
    // One preview, where the slider settled (record 4, index 3).
    expect(previewed).toEqual([3]);
    const field = r.container.querySelector(
      "[data-data-record-field] input",
    ) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "5" } });
    fireEvent.blur(field);
    expect(previewed).toEqual([3, 4]);
    fireEvent.click(r.container.querySelector('[data-data-scrub="next"]')!);
    expect(previewed).toEqual([3, 4, 1]);
    expect(
      (
        r.container.querySelector(
          '[data-data-scrub="previous"]',
        ) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("the record shown is a picture of a copy; Place this record writes it (data ADR 569)", () => {
    let placed = 0;
    const r = render(
      <RecordScrubber
        index={1}
        total={5}
        canRun
        onPreview={() => {}}
        NumericField={FALLBACK_WIDGETS.NumericField}
        message={null}
        picture={{ record: 1, url: "data:image/png;base64,AAAA", overset: 1 }}
        onPlace={() => placed++}
      />,
    );
    const img = r.container.querySelector(
      "[data-data-preview-picture] img",
    ) as HTMLImageElement;
    expect(img.alt).toBe("Record 2 on a copy of the page in view");
    expect(
      r.container.querySelector("[data-data-preview-overset]")!.textContent,
    ).toBe("1 story would overflow with this record");
    fireEvent.click(r.container.querySelector("[data-data-place-record]")!);
    expect(placed).toBe(1);
  });

  it("an outlier row previews its record", () => {
    const previewed: number[] = [];
    const outliers = findOutliers([
      {
        bindingId: "b",
        label: "title",
        kind: "text",
        values: ["Lamp", "", "A very much longer product title than the rest"],
      },
    ]);
    const r = render(
      <OutlierFinder
        outliers={outliers}
        scanning={false}
        checking={false}
        onScan={() => {}}
        onCheckOverflow={() => {}}
        onPreview={(n) => previewed.push(n)}
        current={0}
      />,
    );
    const rows = [...r.container.querySelectorAll("[data-data-outlier]")];
    expect(rows.map((x) => x.textContent)).toEqual([
      "#2title is missing",
      "#3title is 46 characters (usually 25)",
    ]);
    fireEvent.click(rows[1]!);
    expect(previewed).toEqual([2]);
  });
});
