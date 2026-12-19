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

// A region's command button (the actions bar, a profile's header) says why
// it does not apply, as a menu row does (editor ADR 1218): a host's Submit
// that waits for the template's fields is greyed with what is left.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, test } from "bun:test";

import type { CommandApplicability } from "../../src/chrome/applicability";
import { ActionsBar } from "../../src/chrome/RegionItems";
import type { CommandRegistry } from "../../src/registries/command";
import {
  RegistriesProvider,
  useRegistries,
} from "../../src/state/registries-context";

let commands: CommandRegistry | null = null;

function Grab() {
  const r = useRegistries();
  useEffect(() => {
    commands = r.commands;
  });
  return null;
}

afterEach(() => {
  cleanup();
  commands = null;
});

test("a region button that does not apply is greyed, says why and runs nothing; it runs once it applies", () => {
  let ran = 0;
  const view = render(
    <RegistriesProvider getEditor={() => ({})}>
      <Grab />
      <ActionsBar items={[{ kind: "spacer" }, "t.submit"]} />
    </RegistriesProvider>,
  );
  const register = (verdict: CommandApplicability) =>
    commands!.register({
      id: "t.submit",
      title: "Submit",
      category: "Host",
      applicability: () => verdict,
      handler: () => void ran++,
    });
  let registered!: { dispose(): void };
  act(() => {
    registered = register({
      state: "disabled",
      reason: "Fill the 2 required fields",
    });
  });
  const button = () =>
    view.getByRole("button", { name: "Submit" }) as HTMLButtonElement;
  expect(button().getAttribute("aria-disabled")).toBe("true");
  // The keyboard reaches it, so its reason can be read.
  expect(button().disabled).toBe(false);
  expect(button().title).toBe("Fill the 2 required fields");
  expect(
    document.getElementById(button().getAttribute("aria-describedby")!)
      ?.textContent,
  ).toBe("Fill the 2 required fields");
  fireEvent.click(button());
  expect(ran).toBe(0);

  act(() => {
    registered.dispose();
    register({ state: "here" });
  });
  expect(button().getAttribute("aria-disabled")).toBeNull();
  expect(button().getAttribute("aria-describedby")).toBeNull();
  expect(button().title).toBe("");
  fireEvent.click(button());
  expect(ran).toBe(1);
});
