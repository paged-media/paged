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

// The context values the canvas app's integration hands its hooks and its
// command registration, by the hook that returns each.

import {
  useCamera,
  useDocument,
  useRegistries,
  type Arrival,
} from "@paged-media/shell";
import type { Camera } from "@paged-media/client";
import { useCameraTween } from "../../ui/useAnimatedCamera";
import type { EditorInstance } from "../instance";

/** The camera context, as `useCamera` returns it. */
export type CameraContext = ReturnType<typeof useCamera>;
/** The document context, as `useDocument` returns it. */
export type DocumentState = ReturnType<typeof useDocument>;
export type Registries = ReturnType<typeof useRegistries>;
export type CameraTween = ReturnType<typeof useCameraTween>;
/** An explicit navigation: the tween that records the place it leaves. */
export type NavigateCamera = (
  target: Camera,
  arrival?: Arrival,
) => ReturnType<CameraTween["animateTo"]>;
/** The pages service the viewport doors register with. */
export type PagesService = EditorInstance["services"]["pages"];
/** The camera and the viewport as they are when a command runs. */
export interface LiveView {
  camera: Camera;
  viewportSize: CameraContext["viewportSize"];
  vw: number;
  vh: number;
  rot: number;
}
