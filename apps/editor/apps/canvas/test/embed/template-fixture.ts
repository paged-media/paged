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

// Template documents for the embedded-editor tests, authored in their own
// engine: one text field per spec, and a frame that is no field (a filler
// may not move it).

import { CanvasClient } from "@paged-media/client";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";

const clients: CanvasClient[] = [];

/** Dispose every client `engineClient` made (a test's afterEach). */
export function disposeClients(): void {
  for (const c of clients.splice(0)) c.dispose();
}

/** A client over a fresh in-process engine. */
export async function engineClient(): Promise<CanvasClient> {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  clients.push(client);
  return client;
}

export interface FieldSpec {
  name: string;
  maxLength?: number;
  required?: boolean;
}

/** A one-page template, authored in its own engine: a text field per
 *  spec and a logo that is no field (a filler cannot move it). */
export async function templateBytes(
  fields: readonly FieldSpec[],
): Promise<Uint8Array> {
  return (await template(fields)).bytes;
}

/** The template and the id of its frame that is no field. */
export async function template(
  fields: readonly FieldSpec[],
): Promise<{ bytes: Uint8Array; logoId: string }> {
  const author = await engineClient();
  const handle = await author.newBlankDocument(612, 792);
  await author.setSessionPolicy({ role: "author", overrides: [] });
  const pageId = handle.pageIds[0]!;
  let top = 60;
  for (const f of fields) {
    const reply = await author.mutate({
      op: "insertTextFrame",
      args: { pageId, bounds: [top, 40, top + 40, 400] },
    } as never);
    top += 60;
    const id = (reply as { payload: { createdId: unknown } }).payload.createdId;
    await author.mutate({
      op: "setPluginMetadata",
      args: {
        elementId: id,
        key: "x-paged:template",
        value: JSON.stringify({
          v: 1,
          data: {
            field: {
              name: f.name,
              kind: "text",
              label: f.name,
              ...(f.required ? { required: true } : {}),
              constraints: f.maxLength ? { maxLength: f.maxLength } : {},
            },
          },
        }),
      },
    } as never);
  }
  const logo = await author.mutate({
    op: "insertFrame",
    args: { pageId, bounds: [600, 40, 700, 140] },
  } as never);
  const created = (logo as { payload: { createdId: unknown } }).payload
    .createdId;
  const logoId =
    typeof created === "string" ? created : (created as { id: string }).id;
  return { bytes: await author.exportPaged(), logoId };
}
