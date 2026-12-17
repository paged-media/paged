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

// Concept 2 — debounced live colour compute for the mixer. Slider
// state resolves through the document's ACTIVE colour management
// (working space, intent, standard-Lab) via `requestColorCompute`
// — no throwaway swatch, no naive client-side approximation. Each
// request carries a seq; stale replies (a fast scrub outrunning the
// worker round-trip) are dropped so the preview chip never rewinds.

import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useCanvasClient } from "../canvas-client-context";

import type { MixerValue } from "./color-space";

export interface ColorComputeResult {
  rgbHex: string;
  cmyk: [number, number, number, number] | null;
  outOfGamut: boolean;
  /** True while a request is in flight (the chip can dim). */
  pending: boolean;
}

const DEBOUNCE_MS = 40;

type ColorReading = Omit<ColorComputeResult, "pending">;

export function useColorCompute(value: MixerValue | null): ColorComputeResult {
  const client = useCanvasClient();
  const [reading, setReading] = useState<ColorReading>({
    rgbHex: "#808080",
    cmyk: null,
    outOfGamut: false,
  });
  const seqRef = useRef(0);
  const key = value
    ? `${value.space}|${JSON.stringify(value.value)}|${value.tint}`
    : null;

  // Pending is derived: the compute has been asked `asks` times (a new
  // value, or a new client, for a value that says something) and has
  // answered the `answered`-th ask. No value leaves both where they are.
  const [ask, setAsk] = useState(() => ({
    client,
    key,
    count: key === null ? 0 : 1,
  }));
  let asks = ask.count;
  if (ask.client !== client || ask.key !== key) {
    if (key !== null) asks += 1;
    setAsk({ client, key, count: asks });
  }
  const [answered, setAnswered] = useState(0);

  // The request reads the value it is sent for when the debounce fires;
  // the effect runs when what the value SAYS changes (a mixer hands a new
  // object on every render), not when its identity does.
  const request = useEffectEvent((seq: number) => {
    if (!value) return;
    const asked = asks;
    void client
      .colorCompute({
        space: value.space,
        value: value.value,
        tint: value.tint < 100 ? value.tint : null,
      })
      .then((reply) => {
        if (seqRef.current !== seq) return; // stale
        setReading(reply);
        setAnswered(asked);
      })
      .catch(() => {
        if (seqRef.current !== seq) return;
        setAnswered(asked);
      });
  });
  useEffect(() => {
    if (key === null) return;
    const seq = ++seqRef.current;
    const timer = setTimeout(() => request(seq), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [client, key]);

  return { ...reading, pending: answered < asks };
}
