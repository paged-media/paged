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

// The zoom at the foot of an application's window follows the view.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "bun:test";

import { ZoomReadout } from "../src";

afterEach(cleanup);

it("says the zoom in percent, and follows it", async () => {
  let scale = 1.034;
  const read = () => scale;
  const view = render(<ZoomReadout scale={read} />);
  expect(view.container.textContent).toBe("103%");
  scale = 0.5;
  await act(() => new Promise((r) => setTimeout(r, 400)));
  expect(view.container.textContent).toBe("50%");
});
