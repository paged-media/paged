// The dodge / burn / sponge options as a COMPONENT (happy-dom, `bun run
// test:dom`): the Tone section mounted with @testing-library/react and
// driven through change events on its fields. The tools' facade, session
// and real-wasm doors are retouch-tools.spec.ts.

import { afterEach, describe, expect, it, mock } from "bun:test";
import { cleanup, fireEvent, render } from "@testing-library/react";

import { DEFAULT_TONE, type ToneOptions } from "../src/engine";
import { ToneSection } from "../src/panels/sections/tone-section";

afterEach(() => cleanup());

describe("dodge / burn / sponge", () => {
  it("the panel section edits range, exposure and the sponge mode", () => {
    const onChange = mock((_patch: Partial<ToneOptions>) => {});
    const { container } = render(
      <ToneSection tone={DEFAULT_TONE} disabled={false} onChange={onChange} />,
    );
    const field = (attr: string) => container.querySelector(`[${attr}]`)!;
    fireEvent.change(field("data-image-tone-range"), {
      target: { value: "highlights" },
    });
    fireEvent.change(field("data-image-tone-exposure"), {
      target: { value: "0.3" },
    });
    fireEvent.change(field("data-image-tone-sponge"), {
      target: { value: "saturate" },
    });
    expect(onChange.mock.calls.map(([p]) => p)).toEqual([
      { range: "highlights" },
      { exposure: 0.3 },
      { saturate: true },
    ]);
  });
});
