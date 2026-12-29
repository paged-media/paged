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

// Cockpit panel primitives — the design system's `PK.*` set
// (brand/editor/ui_kits/editor/kit.jsx), typed and token-driven.
// Every new cockpit panel composes from these so density, borders
// and the status language stay uniform.

import { useId, type ReactNode } from "react";

import {
  FieldLabel,
  LabelledBy,
  status,
  useDisclosure,
} from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { Icon } from "../../icons";
import { PANEL_STATUS_TEXT } from "../messages";

export function PanelHeader({
  title,
  action,
}: {
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="pg-panel-head">
      {/* A heading (UX audit F-50, ADR 259): the panel's title is what a
          screen reader's heading list names it by. The eye reads it on the
          panel's tab. */}
      <h2 className="sr-only">{title}</h2>
      {action}
    </div>
  );
}

export function Section({
  title,
  defaultOpen = true,
  right,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  right?: ReactNode;
  children?: ReactNode;
}) {
  const { open, toggle, region } = useDisclosure(defaultOpen);
  return (
    <div className="pg-section pg-section-flush">
      <button type="button" className="pg-section-toggle" {...toggle}>
        <Icon
          name={open ? "ui-chevron-down" : "ui-chevron-right"}
          size={14}
          className="pg-section-chevron"
        />
        <span className="pg-section-title">{title}</span>
      </button>
      {right ? <div className="pg-section-aside">{right}</div> : null}
      {open && (
        <div {...region} className="pg-section-body">
          {children}
        </div>
      )}
    </div>
  );
}

export function Label({ children }: { children: ReactNode }) {
  return (
    <div className="pg-panel-heading" style={{ margin: "0 0 7px" }}>
      {children}
    </div>
  );
}

export function Row({
  label,
  children,
}: {
  label: string;
  children?: ReactNode;
}) {
  // The label names the row's controls (the panel kit's LabelledBy).
  const labelId = useId();
  return (
    <div className="pg-field" style={{ marginBottom: 8 }}>
      <FieldLabel as="div" id={labelId} className="pg-field-name">
        {label}
      </FieldLabel>
      <LabelledBy id={labelId} text={label}>
        {children}
      </LabelledBy>
    </div>
  );
}

export function Btn({
  children,
  primary,
  full,
  disabled,
  onClick,
  testId,
  submit,
}: {
  children: ReactNode;
  primary?: boolean;
  full?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  testId?: string;
  /** The button of the form it stands in: it submits it, as Enter does. */
  submit?: boolean;
}) {
  return (
    <button
      type={submit ? "submit" : "button"}
      disabled={disabled}
      data-cockpit-action={testId}
      onClick={onClick}
      className={[
        "pg-outline-button",
        primary ? "pg-primary-button" : "",
        full ? "w-full" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </button>
  );
}

export type StatusTone = "ready" | "ok" | "warn" | "error" | "info" | "draft";

// The panel kit's status tokens (platform/shared/panel-kit), plus the
// shell's own draft grey.
const STATUS_COLOR: Record<StatusTone, string> = {
  ready: status.ok,
  ok: status.ok,
  warn: status.warn,
  error: status.error,
  info: status.info,
  draft: "var(--status-draft)",
};

/** Resolves a status tone to its CSS color token — for archetype
 *  components (list dots, badges) outside this module. */
export function statusColor(tone: StatusTone): string {
  return STATUS_COLOR[tone];
}

/** Coloured dot + words — the brand's no-traffic-lights status
 *  language (never emoji). */
export function StatusPill({
  tone,
  children,
  testId,
  title,
}: {
  tone: StatusTone;
  children: ReactNode;
  testId?: string;
  /** Why the pill reads as it does (a tooltip). */
  title?: string;
}) {
  const c = STATUS_COLOR[tone];
  return (
    <span
      data-status-pill={testId}
      data-tone={tone}
      title={title}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        fontSize: "var(--dock-text-2)",
        color: c,
        fontFamily: "var(--font-sans)",
        whiteSpace: "nowrap",
      }}
    >
      <span
        style={{ width: 7, height: 7, borderRadius: "50%", background: c }}
      />
      {children}
    </span>
  );
}

/** Mono tabular value — `11 pt`, `06 / 07`, `240 dpi`. */
export function Value({ children }: { children: ReactNode }) {
  return <span className="pg-value">{children}</span>;
}

/** Big-number metric tile (publication health). */
export function MetricTile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: StatusTone;
}) {
  return (
    <div
      style={{
        border: "1px solid var(--pg-border)",
        borderRadius: "var(--radius-md)",
        padding: "8px 10px",
        display: "flex",
        flexDirection: "column",
        gap: 3,
        minWidth: 0,
      }}
    >
      <span
        className="pg-value"
        style={{
          fontSize: 16,
          color: tone ? STATUS_COLOR[tone] : "var(--pg-fg)",
        }}
      >
        {value}
      </span>
      <span className="pg-ui-xs" style={{ whiteSpace: "nowrap" }}>
        {label}
      </span>
    </div>
  );
}

/** Panel maturity badge — the gallery's Live / Partial / Concept
 *  status language. In product it marks CONCEPT surfaces (and the
 *  odd Partial) so the roadmap reads honestly; fully-live panels
 *  carry no badge. */
export type PanelStatus = "live" | "partial" | "concept";

const PANEL_STATUS: Record<
  PanelStatus,
  /** `label` is a message key. */
  { label: string; color: string; glyph: "check" | "half" | "ring" }
> = {
  live: {
    label: PANEL_STATUS_TEXT.live,
    color: "var(--status-approved)",
    glyph: "check",
  },
  partial: {
    label: PANEL_STATUS_TEXT.partial,
    color: "var(--status-review)",
    glyph: "half",
  },
  concept: {
    label: PANEL_STATUS_TEXT.concept,
    color: "var(--pg-muted-fg)",
    glyph: "ring",
  },
};

export function StatusBadge({ status }: { status: PanelStatus }) {
  const strings = useStrings();
  const s = PANEL_STATUS[status];
  const label = strings.t(s.label);
  return (
    <span
      title={label}
      data-panel-status={status}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        height: 19,
        padding: "0 7px 0 6px",
        borderRadius: 999,
        background: `color-mix(in srgb, ${s.color} 15%, transparent)`,
        color: s.color,
        fontFamily: "var(--font-sans)",
        fontSize: "var(--dock-text-3)",
        fontWeight: 600,
        whiteSpace: "nowrap",
      }}
    >
      {s.glyph === "check" ? (
        <Icon name="ui-check" size={11} />
      ) : s.glyph === "half" ? (
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            boxShadow: `inset 0 0 0 1.5px ${s.color}`,
            backgroundImage: `linear-gradient(90deg, ${s.color} 50%, transparent 50%)`,
          }}
        />
      ) : (
        <span
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            border: `1.5px solid ${s.color}`,
          }}
        />
      )}
      {label}
    </span>
  );
}

/** The gallery's "Target ·" end-state footnote — pinned under a
 *  concept/partial panel so the intended final behaviour ships
 *  with the seam. */
export function PanelTarget({ children }: { children: ReactNode }) {
  const strings = useStrings();
  return (
    <div
      data-panel-target
      style={{
        display: "flex",
        gap: 7,
        padding: "9px 12px",
        borderTop: "1px solid var(--pg-border)",
        background: "color-mix(in srgb, var(--pg-primary) 5%, transparent)",
        flexShrink: 0,
      }}
    >
      <Icon
        name="ui-target"
        size={12}
        style={{ color: "var(--pg-primary)", flexShrink: 0, marginTop: 1 }}
      />
      <span
        style={{
          fontSize: "var(--dock-text-2)",
          lineHeight: 1.4,
          color: "var(--pg-muted-fg)",
          fontFamily: "var(--font-sans)",
        }}
      >
        <b style={{ color: "var(--pg-primary)", fontWeight: 600 }}>
          {strings.t(PANEL_STATUS_TEXT.target)}
        </b>
        {children}
      </span>
    </div>
  );
}

/** Empty-state body for stubbed product surfaces — a stub is
 *  visibly a stub, never fake-interactive. */
export function ComingSoon({
  icon,
  title,
  children,
}: {
  icon: string;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div
      data-coming-soon
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
        padding: "36px 20px",
        textAlign: "center",
        color: "var(--pg-muted-fg)",
      }}
    >
      <Icon name={icon} size={26} style={{ opacity: 0.6 }} />
      <span
        style={{
          fontSize: "var(--dock-text)",
          fontWeight: 600,
          fontFamily: "var(--font-sans)",
          color: "var(--pg-fg)",
        }}
      >
        {title}
      </span>
      <span className="pg-ui-xs" style={{ maxWidth: 280, lineHeight: 1.45 }}>
        {children}
      </span>
    </div>
  );
}
