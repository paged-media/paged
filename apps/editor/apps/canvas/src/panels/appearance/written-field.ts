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

// A field that is rewritten whole by every gesture (an item's paint layers,
// an effect stack, a picture's adjustments) is edited from the list the
// panel SHOWS. A write is read back a moment later, on a large publication
// a noticeable one: a second gesture made in between, or the click that
// takes the focus out of a typed field, would start from the old list and
// put it back over the first one.
//
// So the panel shows what was written last until the document is read
// again. The next gesture then starts from it, and its row is the row on
// the screen.

import { useRef, useState } from "react";

import type { ObjectField } from "@paged-media/shell";

interface Written {
  /** The path and the targets it was written to. */
  on: string;
  value: unknown;
  /** Which write it was, and whether the document has answered it. */
  no: number;
  answered: boolean;
}

/** `field`, showing its own last write until the next read after it. A
 *  refused write is taken back at once, another selection drops it. */
export function useWrittenField(field: ObjectField): ObjectField {
  const { commit } = field;
  const on = [field.path, ...field.addresses].join("\n");
  const read =
    field.state.state === "value" ? field.state.value : field.state.state;
  const writes = useRef(0);
  const [written, setWritten] = useState<Written | null>(null);
  const [seen, setSeen] = useState<{ read: unknown }>({ read });
  if (seen.read !== read) {
    setSeen({ read });
    // A read that comes before the last write is answered may be the one
    // before it.
    if (written?.answered) setWritten(null);
  }
  if (written && written.on !== on) setWritten(null);
  if (!commit) return field;

  const write: typeof commit = (value, options) => {
    const no = ++writes.current;
    setWritten({ on, value, no, answered: false });
    const answer = (applied: boolean) =>
      setWritten((w) =>
        w?.no !== no ? w : applied ? { ...w, answered: true } : null,
      );
    const done = commit(value, options);
    done.then(
      (r) => answer(r.applied),
      () => answer(false),
    );
    return done;
  };
  const shown = written?.on === on ? written : null;
  return {
    ...field,
    ...(shown && {
      state: { state: "value", value: shown.value } as const,
      value: {
        type: field.value?.type,
        value: shown.value,
      } as unknown as ObjectField["value"],
      bindingState: "value" as const,
    }),
    commit: write,
    onCommit: (next) => void write((next as { value?: unknown }).value ?? null),
  };
}
