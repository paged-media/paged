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

// What the engine is told to draw the page with (editor ADR 1212).

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

import type { CanvasClient } from "@paged-media/client";

import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import { setApplication } from "../../src/state/documents/document-kind";
import {
  createEditorScope,
  EditorScopeProvider,
  type EditorScope,
} from "../../src/state/editor-scope";
import { ViewSettingsSync } from "../../src/state/view-settings-sync";

afterEach(cleanup);

async function sent(scope: EditorScope) {
  const views: unknown[] = [];
  const client = {
    setViewSettings: async (v: unknown) => void views.push(v),
    setSnapSettings: async () => {},
    subscribe: () => () => {},
  } as unknown as CanvasClient;
  render(
    <EditorScopeProvider scope={scope}>
      <CanvasClientProvider client={client}>
        <ViewSettingsSync />
      </CanvasClientProvider>
    </EditorScopeProvider>,
  );
  await act(async () => {});
  return views.at(-1);
}

test("an application's pages have no marks of production; a publication's do", async () => {
  expect(await sent(createEditorScope())).toMatchObject({ proof: false });
  const scope = createEditorScope();
  setApplication(scope, { id: "words", documentKind: "words.file" });
  // Its own nonprinting items still show.
  expect(await sent(scope)).toMatchObject({
    proof: true,
    hideNonprinting: false,
  });
});
