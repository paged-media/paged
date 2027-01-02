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

// The card a command of the sheet opens over the cells: its frame, its keys
// and the looks its fields share.

import type { ComponentType, CSSProperties, ReactNode } from "react";

import type { NumericFieldProps } from "@paged-media/plugin-api";

export interface CardChrome {
  style: CSSProperties;
  button: CSSProperties;
  /** Hand the keys back to the grid. */
  done: () => void;
  /** The host's numeric field (editor ADR 1216). */
  NumericField: ComponentType<NumericFieldProps>;
}

export const group: CSSProperties = {
  display: "flex",
  gap: 8,
  alignItems: "center",
  flexWrap: "wrap",
};
export const column: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 6,
};
export const field: CSSProperties = {
  font: "12px var(--font-sans, sans-serif)",
  padding: "2px 6px",
  border: "1px solid var(--pg-border, #c9c9c4)",
  borderRadius: 4,
  background: "var(--pg-bg, #ffffff)",
  color: "var(--pg-fg, #1a1a1a)",
};
export const muted: CSSProperties = { color: "var(--pg-muted-fg, #5b5b57)" };

/** The frame every card shares: under the bar, Esc cancels, Enter
 *  submits (outside multi-line fields). */
export function Card({
  label,
  testId,
  chrome,
  onCancel,
  onSubmit,
  minWidth = 320,
  role = "dialog",
  children,
}: {
  label: string;
  testId: string;
  chrome: CardChrome;
  onCancel: () => void;
  onSubmit?: () => void;
  minWidth?: number;
  role?: "dialog" | "alertdialog";
  children: ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      role={role}
      aria-label={label}
      style={{
        ...chrome.style,
        position: "absolute",
        top: "calc(100% + 4px)",
        left: 0,
        minWidth,
        maxWidth: 520,
        flexDirection: "column",
        alignItems: "stretch",
        gap: 8,
        padding: 10,
        zIndex: 3,
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        } else if (
          e.key === "Enter" &&
          onSubmit &&
          !(e.target instanceof HTMLTextAreaElement) &&
          !(e.target instanceof HTMLButtonElement)
        ) {
          e.preventDefault();
          e.stopPropagation();
          onSubmit();
        }
      }}
    >
      <strong>{label}</strong>
      {children}
    </div>
  );
}

export function Buttons({ children }: { children: ReactNode }) {
  return <div style={{ ...group, justifyContent: "flex-end" }}>{children}</div>;
}
