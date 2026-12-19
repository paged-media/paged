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

// The customer preview's sandbox (the brief's 14.02; editor ADR 1253,
// amendment of 2026-12-18): a form rendered inside it finishes into the
// preview, never into the host. Its export and save are recorded as test
// orders, the host's review request does not reach it, and a declined
// camera is a situation the author can set. Outside the preview there is
// none, and the form acts as it always has.

import { createContext, useContext } from "react";

export interface PreviewSandbox {
  /** What the form would have sent to the host, kept in the preview. */
  record(action: string): void;
  /** The author tests a customer who declined the camera. */
  readonly cameraDeclined: boolean;
}

const Context = createContext<PreviewSandbox | null>(null);

export const PreviewSandboxProvider = Context.Provider;

/** The sandbox the form runs in, or null for a real customer. */
export function usePreviewSandbox(): PreviewSandbox | null {
  return useContext(Context);
}
