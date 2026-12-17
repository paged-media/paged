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

import { useLayoutEffect, useRef } from "react";
import type { FeatureId } from "../state/features";
import { useRegistries } from "../state/registries-context";

/** Sets the profile's feature switches once, before the first paint, so a
 *  feature the profile turns off is never drawn. */
export function SeedFeatures({
  features,
}: {
  features?: Readonly<Record<string, boolean>>;
}) {
  const registries = useRegistries();
  const seeded = useRef(false);
  useLayoutEffect(() => {
    if (seeded.current || !features) return;
    seeded.current = true;
    for (const [id, on] of Object.entries(features)) {
      registries.features.set(id as FeatureId, on);
    }
  }, [registries, features]);
  return null;
}
