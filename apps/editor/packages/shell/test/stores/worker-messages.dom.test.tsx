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
// The engine composes a document's first page before the rest; the shell's
// handle says "provisional" until it hears that the composition is final
// (useWorkerMessages). A small document in a new tab is final before the
// tab's subscription starts, and its handle turns final all the same.

import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, test } from "bun:test";

import type { CanvasClient, DocumentHandle } from "@paged-media/client";

import { useWorkerMessages } from "../../src/shell/wiring/useWorkerMessages";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import { ContentSelectionProvider } from "../../src/state/content-selection-context";
import {
  DocumentProvider,
  useDocument,
} from "../../src/state/document-context";
import { InstrumentationProvider } from "../../src/state/instrumentation-context";

afterEach(() => cleanup());

const ignore = () => undefined;

test("a composition that was final before the subscription still turns the handle final", () => {
  const client = {
    subscribe: () => () => undefined,
    send: async () => ({ kind: "ready", payload: { protocol: 0 } }),
    composedHandle: (h: DocumentHandle) => ({
      ...h,
      provisional: false,
      composedPages: [],
    }),
  } as unknown as CanvasClient;
  let open: ReturnType<typeof useDocument> | null = null;
  function Reader() {
    const document = useDocument();
    useEffect(() => {
      open = document;
    });
    return null;
  }
  function Listener() {
    useWorkerMessages(ignore);
    return null;
  }
  const tab = (listening: boolean) => (
    <CanvasClientProvider client={client}>
      <DocumentProvider>
        <ContentSelectionProvider>
          <InstrumentationProvider>
            <Reader />
            {listening ? <Listener /> : null}
          </InstrumentationProvider>
        </ContentSelectionProvider>
      </DocumentProvider>
    </CanvasClientProvider>
  );
  const { rerender } = render(tab(false));
  act(() =>
    open!.setHandle({
      docId: "d1",
      pageIds: ["p1"],
      pageCount: 1,
      provisional: true,
      composedPages: ["p1"],
    } as unknown as DocumentHandle),
  );
  expect(open!.handle?.provisional).toBe(true);

  rerender(tab(true));
  expect(open!.handle?.provisional).toBe(false);
});
