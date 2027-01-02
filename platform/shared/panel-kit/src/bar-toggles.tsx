/*
 * This file is part of paged (https://paged.media).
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

// The buttons of a formatting strip in the control bar (Word's Home tab, a
// worksheet's): square ones that stay pressed, joined in one outline where
// they are one choice or one kind. A press keeps the focus where it is, and
// the selection with it.

import type { CSSProperties, ReactNode } from "react";

/** Buttons of one choice or one kind, in one outline. */
export function BarJoined({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <span role="group" aria-label={label} style={joined}>
      {children}
    </span>
  );
}

export function BarToggle({
  label,
  on,
  off = false,
  onClick,
  alone = false,
  children,
  ...data
}: {
  label: string;
  /** Pressed; absent for one that only acts. */
  on?: boolean;
  off?: boolean;
  onClick(): void;
  /** In an outline of its own, not one of a joined few. */
  alone?: boolean;
  children: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  return (
    <button
      type="button"
      {...data}
      aria-label={label}
      title={label}
      aria-pressed={on}
      disabled={off}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      style={{
        ...button,
        ...(alone ? outlined : {}),
        background: on ? "var(--pg-selected-ref)" : "var(--pg-field)",
        color: off
          ? "var(--pg-text-secondary)"
          : on
            ? "var(--pg-selected-ref-fg)"
            : "var(--pg-text-primary)",
        opacity: off ? 0.6 : 1,
      }}
    >
      {children}
    </button>
  );
}

/** Three lines of text, set as the button sets them. */
export function AlignGlyph({
  lines = ["100%", "60%", "85%"],
  justify,
}: {
  lines?: readonly string[];
  justify: CSSProperties["alignItems"];
}) {
  return (
    <span
      aria-hidden
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: justify,
        gap: 2,
        width: 14,
      }}
    >
      {lines.map((w, i) => (
        <span
          key={i}
          style={{ height: 1.5, width: w, background: "currentColor" }}
        />
      ))}
    </span>
  );
}

const joined: CSSProperties = {
  display: "inline-flex",
  flexShrink: 0,
  // The gaps show the outline between the buttons.
  gap: 1,
  overflow: "hidden",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
  background: "var(--pg-field-outline)",
};

const button: CSSProperties = {
  width: "var(--bar-control-h, 32px)",
  height: "calc(var(--bar-control-h, 32px) - 2px)",
  border: "none",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  fontFamily: "var(--font-sans)",
  fontSize: "var(--dock-text, 14px)",
  flexShrink: 0,
};

const outlined: CSSProperties = {
  height: "var(--bar-control-h, 32px)",
  border: "1px solid var(--pg-field-outline)",
  borderRadius: "var(--density-field-radius, 4px)",
};
