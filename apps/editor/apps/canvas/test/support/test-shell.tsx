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

// THE TEST SHELL: the whole PagedShell as the DOM tests mount it (Direct
// Layout plan §7, "Tests"). Some forty tests render the shell over the real
// headless engine, each with the props it needs. They render it through
// `<TestShell>`, which fills what they all repeat (a stub canvas, the
// Design mode to start in), so a prop the shell gains or renames is met
// here once instead of breaking every test.
//
// It also chooses the body: `shell="legacy"` is the cockpit and
// `shell="direct"` the Direct Layout body (ADR 1251), each whatever the
// editor's default is; without `shell` the test follows the default, so the
// day it changes moves no test that names its body. A test of something
// both bodies have runs on each with `for (const body of SHELL_BODIES)`;
// one about a part of the cockpit alone mounts "legacy", and CL-3 deletes
// it with the cockpit.
//
//   const client = await testClient();
//   render(<TestShell client={client} panels={[…]} modes={MODES} />);
//   render(<TestShell client={client} shell="direct" embedded … />);

import { act } from "@testing-library/react";
import type { ReactNode } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  DIRECT_LAYOUT_FEATURE,
  PagedShell,
  type DirectLayoutRequest,
  type PagedShellProps,
} from "@paged-media/shell";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";

/** The two bodies the shell lays its chrome out with until the flip. */
export type ShellBody = "legacy" | "direct";
export const SHELL_BODIES: readonly ShellBody[] = ["legacy", "direct"];

/** The request that mounts the Direct Layout body: a test build, asked by
 *  the page's URL. */
export const DIRECT_BODY: DirectLayoutRequest = { preview: true, url: true };

/** The stub canvas: the shell's chrome without a renderer. */
export function TestCanvas() {
  return <div data-test-canvas />;
}

export type TestShellProps = Omit<
  PagedShellProps,
  "panels" | "canvasComponent"
> &
  Partial<Pick<PagedShellProps, "panels" | "canvasComponent">> & {
    /** The body to mount (absent: the editor's default). */
    shell?: ShellBody;
    /** One of several editors on the page: it neither owns the page's
     *  keys nor guards its unload (`ownsPage` and `guardUnload` false). */
    embedded?: boolean;
    children?: ReactNode;
  };

/** PagedShell with the tests' defaults: no panels, the stub canvas, the
 *  Design mode to start in. Every prop a test passes wins. */
export function TestShell({
  shell,
  embedded = false,
  ...props
}: TestShellProps) {
  return (
    <PagedShell
      panels={[]}
      canvasComponent={TestCanvas}
      initialMode="design"
      {...(embedded ? { ownsPage: false, guardUnload: false } : {})}
      {...props}
      directLayout={shell === "direct" ? DIRECT_BODY : props.directLayout}
      features={
        // The profile's own switch wins over every other request.
        shell === "legacy"
          ? { ...props.features, [DIRECT_LAYOUT_FEATURE]: false }
          : props.features
      }
    />
  );
}

/** A client over a fresh headless engine with a blank Letter page, and
 *  the engine behind it (its wire log). */
export async function testEngine(
  size: readonly [number, number] = [612, 792],
): Promise<{ client: CanvasClient; engine: EngineWorker }> {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.newBlankDocument(size[0], size[1]);
  return { client, engine };
}

/** The client of `testEngine`. */
export async function testClient(
  size?: readonly [number, number],
): Promise<CanvasClient> {
  return (await testEngine(size)).client;
}

/** Let the shell's effects and the engine's replies run (`rounds` turns of
 *  the event loop, each inside `act`). */
export async function settle(rounds = 5): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

/** Which body a mounted shell laid out ("cockpit" or "direct"). */
export function mountedBody(root: Element): string | null {
  return (
    root.querySelector("[data-shell-body]")?.getAttribute("data-shell-body") ??
    null
  );
}
