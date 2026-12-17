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

// `host.widgets.{Checkbox, Select, Slider}` (Direct Layout's shared
// controls, through the contract): always present, the native control
// when the host injects none, and each `widgets.<name>@1` tracks the
// injection.

import { describe, expect, it } from "bun:test";

import type {
  CheckboxProps,
  PluginManifest,
  SelectProps,
  SliderProps,
} from "@paged-media/plugin-api";

import { createBundleHost } from "../src/host-impl";
import { FALLBACK_WIDGETS } from "../src/widgets-fallback";
import { makeFakeEditor } from "./fake-editor";
import { silentConsole as silent } from "../src/testing";

const MANIFEST: PluginManifest = {
  id: "media.paged.example",
  name: "example",
  version: "1.0.0",
  apiVersion: "^0.2",
  capabilities: {},
};

describe("widgets.Checkbox, widgets.Select, widgets.Slider", () => {
  it("are always present; each flag tracks the host's injection", () => {
    const fake = makeFakeEditor();
    const bare = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
    }).host;
    expect(bare.widgets.Checkbox).toBe(FALLBACK_WIDGETS.Checkbox);
    expect(bare.widgets.Select).toBe(FALLBACK_WIDGETS.Select);
    expect(bare.widgets.Slider).toBe(FALLBACK_WIDGETS.Slider);
    for (const flag of ["checkbox", "select", "slider"])
      expect(bare.supports(`widgets.${flag}@1`)).toBe(false);

    const Checkbox = (_: CheckboxProps) => null;
    const Select = (_: SelectProps) => null;
    const Slider = (_: SliderProps) => null;
    const wired = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
      widgets: { Checkbox, Select },
    }).host;
    expect(wired.widgets.Checkbox).toBe(Checkbox);
    expect(wired.widgets.Select).toBe(Select);
    expect(wired.supports("widgets.checkbox@1")).toBe(true);
    expect(wired.supports("widgets.select@1")).toBe(true);
    // A member left out keeps its fallback and its flag stays false.
    expect(wired.widgets.Slider).toBe(FALLBACK_WIDGETS.Slider);
    expect(wired.supports("widgets.slider@1")).toBe(false);

    const sliderOnly = createBundleHost(() => fake.editor, MANIFEST, {
      console: silent,
      widgets: { Slider },
    }).host;
    expect(sliderOnly.widgets.Slider).toBe(Slider);
    expect(sliderOnly.supports("widgets.slider@1")).toBe(true);
  });
});
