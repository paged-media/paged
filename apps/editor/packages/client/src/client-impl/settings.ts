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

// Session settings and template policy: view, snapping, the session's role,
// template fields, colour profiles.
// The bodies of the `CanvasClient` methods of that group; the class holds
// their signatures and documentation and calls these.
// Internal to `@paged-media/client`: not exported from the package index.

import type {
  SessionPolicy,
  TemplateFieldProblem,
  TemplateFieldValue,
  DeriveOptions,
  Derivation,
  SnapSettings,
  ViewSettings,
  WorkerToMain,
} from "../protocol";
import type { CanvasClient } from "../client";

/** `CanvasClient.setViewSettings`. */
export async function setViewSettings(
  client: CanvasClient,
  settings: ViewSettings,
): Promise<ViewSettings> {
  const reply = await client.send({
    kind: "setViewSettings",
    payload: { settings },
  });
  if (reply.kind === "viewSettingsApplied") return reply.payload.settings;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.setSnapSettings`. */
export async function setSnapSettings(
  client: CanvasClient,
  settings: SnapSettings,
): Promise<SnapSettings> {
  const reply = await client.send({
    kind: "setSnapSettings",
    payload: { settings },
  });
  if (reply.kind === "snapSettingsApplied") return reply.payload.settings;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.setSessionPolicy`. */
export async function setSessionPolicy(
  client: CanvasClient,
  policy: SessionPolicy,
): Promise<SessionPolicy> {
  const reply = await client.send({
    kind: "setSessionPolicy",
    payload: { policy },
  });
  if (reply.kind === "sessionPolicyApplied") return reply.payload.policy;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.setTemplateFields`. */
export async function setTemplateFields(
  client: CanvasClient,
  values: readonly TemplateFieldValue[],
): Promise<
  | { ok: true; reply: WorkerToMain }
  | { ok: false; problems: readonly TemplateFieldProblem[] }
  | { ok: false; reply: WorkerToMain }
> {
  const reply = await client.send({
    kind: "setTemplateFields",
    payload: { values: [...values] },
  });
  if (reply.kind === "templateFieldsRefused")
    return { ok: false, problems: reply.payload.problems };
  if (reply.kind === "mutationApplied") return { ok: true, reply };
  return { ok: false, reply };
}

/** `CanvasClient.derivedTemplateFields`. */
export async function derivedTemplateFields(
  client: CanvasClient,
  options: DeriveOptions = {},
): Promise<Derivation> {
  const reply = await client.send({
    kind: "requestDerivedTemplateFields",
    payload: { options },
  });
  if (reply.kind === "derivedTemplateFields") return reply.payload.derivation;
  throw new Error(`unexpected reply: ${reply.kind}`);
}

/** `CanvasClient.openAsTemplate`. */
export async function openAsTemplate(
  client: CanvasClient,
  options: DeriveOptions = {},
  only?: readonly string[],
): Promise<
  | { ok: true; reply: WorkerToMain }
  | { ok: false; problems: readonly TemplateFieldProblem[] }
  | { ok: false; reply: WorkerToMain }
> {
  const reply = await client.send({
    kind: "openAsTemplate",
    payload: { options, only: only ? [...only] : null },
  });
  if (reply.kind === "templateFieldsRefused")
    return { ok: false, problems: reply.payload.problems };
  if (reply.kind === "mutationApplied") return { ok: true, reply };
  return { ok: false, reply };
}

/** `CanvasClient.registerColorProfile`. */
export async function registerColorProfile(
  client: CanvasClient,
  name: string,
  bytes: Uint8Array,
): Promise<void> {
  const reply = await client.send({
    kind: "registerColorProfile",
    payload: { name, bytes: Array.from(bytes) },
  });
  if (reply.kind === "colorProfileRegistered") return;
  throw new Error(`unexpected reply: ${reply.kind}`);
}
