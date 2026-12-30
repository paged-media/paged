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

// The form of Open as template… (open-as-template-dialog.tsx holds the door
// and loads this with the first use, or in the background once the editor is
// up).

import { useEffect, useState } from "react";
import type { ReactElement } from "react";

import type {
  Derivation,
  DerivedField,
  TemplateFieldSummary,
} from "@paged-media/client";
import {
  ModalDialog,
  ModalDialogTitle,
  useEscapeHandler,
  useOptionalCanvasClient,
  useScoped,
  useSessionRole,
  useSetSessionRole,
} from "@paged-media/shell";
import { StatusLine, color, radius, refusalText } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";
import { KitCheckbox } from "@paged-media/ui";
import { M, OPEN, targetText } from "./open-as-template-dialog";

const KIND_NAMES: Record<string, string> = {
  text: M.kindText,
  textRun: M.kindTextRun,
  image: M.kindImage,
};

export default function OpenAsTemplateForm(): ReactElement {
  const strings = useStrings();
  const client = useOptionalCanvasClient();
  const role = useSessionRole();
  const setRole = useSetSessionRole();
  const [derivation, setDerivation] = useState<Derivation | null>(null);
  // The fields the document has already: re-deriving lists what changes.
  const [existing, setExisting] = useState<readonly TemplateFieldSummary[]>([]);
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const store = useScoped(OPEN);
  const close = () => store.set(false);

  useEffect(() => {
    let live = true;
    void client
      ?.derivedTemplateFields({
        includeNames: false,
        includePlaceholders: false,
      })
      .then((d) => {
        if (live) setDerivation(d);
      });
    void client?.templateFields().then((rows) => {
      if (live) setExisting(rows);
    });
    return () => {
      live = false;
    };
  }, [client]);
  // Escape closes: the modal tier of the Escape arbiter (ADR 1207).
  useEscapeHandler({
    id: "paged.openAsTemplateDialog",
    tier: "modal",
    isActive: () => true,
    resolve: () => store.set(false),
  });

  const fields = derivation?.fields ?? [];
  const before = new Map(existing.map((r) => [r.field.name, r.field.kind]));
  const status = (f: DerivedField) => {
    const was = before.get(f.field.name);
    if (was === undefined) return strings.t(M.statusNew);
    if (was === f.field.kind) return strings.t(M.statusSame);
    return strings.t(M.statusChanged, {
      kind: KIND_NAMES[f.field.kind]
        ? strings.t(KIND_NAMES[f.field.kind]!)
        : f.field.kind,
    });
  };
  const derivedNames = new Set(fields.map((f) => f.field.name));
  const untagged = existing.filter((r) => !derivedNames.has(r.field.name));
  const chosen = fields
    .map((f) => f.field.name)
    .filter((n) => !skipped.includes(n));
  const apply = async () => {
    if (!client) return;
    const result = await client.openAsTemplate(
      { includeNames: false, includePlaceholders: false },
      chosen,
    );
    if (result.ok) return close();
    if ("problems" in result)
      return setMessage(result.problems.map((p) => p.problem).join("; "));
    const reply = result.reply as {
      kind: string;
      payload?: { error?: unknown };
    };
    setMessage(
      reply.kind === "mutationFailed" && reply.payload?.error
        ? refusalText(reply.payload.error)
        : strings.t(M.answered, { kind: reply.kind }),
    );
  };

  return (
    <ModalDialog
      onClose={close}
      dismissOnOutside
      data-open-as-template-dialog=""
      data-panel-host=""
      style={{
        width: "min(440px, 92vw)",
        padding: 16,
        borderRadius: radius.lg,
        border: `1px solid ${color.border}`,
        background: color.elevated,
        color: color.fg,
        boxShadow: "0 16px 48px rgba(0,0,0,0.5)",
      }}
    >
      <ModalDialogTitle
        id="open-as-template-title"
        style={{
          margin: "0 0 8px",
          fontSize: "var(--dock-text)",
          fontWeight: 600,
        }}
      >
        {strings.t(M.title)}
      </ModalDialogTitle>
      <p style={{ margin: "0 0 10px", fontSize: "var(--dock-text-2)" }}>
        {strings.t(M.intro)}
      </p>
      {derivation === null ? (
        <div
          data-open-as-template-loading=""
          style={{ fontSize: "var(--dock-text-2)" }}
        >
          {strings.t(M.loading)}
        </div>
      ) : fields.length === 0 ? (
        <div
          data-open-as-template-empty=""
          style={{ fontSize: "var(--dock-text-2)" }}
        >
          {strings.t(M.empty)}
        </div>
      ) : (
        <>
          <div
            style={{
              margin: "0 0 4px",
              fontSize: "var(--dock-text-2)",
              fontWeight: 600,
            }}
          >
            {strings.t(M.toCreate)}
          </div>
          <ul
            data-open-as-template-create=""
            style={{
              margin: 0,
              padding: 0,
              listStyle: "none",
              display: "grid",
              gap: 4,
              fontSize: "var(--dock-text-2)",
            }}
          >
            {fields.map((f) => (
              <li key={f.field.name} data-open-as-template-field={f.field.name}>
                <KitCheckbox
                  checked={!skipped.includes(f.field.name)}
                  onChange={(e) =>
                    setSkipped(
                      e.currentTarget.checked
                        ? skipped.filter((n) => n !== f.field.name)
                        : [...skipped, f.field.name],
                    )
                  }
                >
                  <span>
                    <strong>{f.field.label ?? f.field.name}</strong>{" "}
                    <span style={{ color: color.mutedFg }}>
                      {KIND_NAMES[f.field.kind]
                        ? strings.t(KIND_NAMES[f.field.kind]!)
                        : f.field.kind}{" "}
                      — {targetText(f, strings.t)}
                    </span>{" "}
                    <span
                      data-open-as-template-status={f.field.name}
                      style={{ color: color.mutedFg }}
                    >
                      ({status(f)})
                    </span>
                  </span>
                </KitCheckbox>
              </li>
            ))}
          </ul>
        </>
      )}
      {/* Direct Layout 13.04: the template's fields no tag names stay, and
          are shown as staying. */}
      {untagged.length ? (
        <div
          data-open-as-template-untagged=""
          style={{ margin: "8px 0 0", fontSize: "var(--dock-text-2)" }}
        >
          <div style={{ fontWeight: 600 }}>{strings.t(M.retained)}</div>
          <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
            {untagged.map((r) => (
              <li key={r.field.name} data-open-as-template-kept={r.field.name}>
                {r.field.label ?? r.field.name}
                <span style={{ color: color.mutedFg }}>
                  {" · "}
                  {strings.t(M.existing)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {derivation?.skipped.length ? (
        <ul
          data-open-as-template-skipped=""
          style={{
            margin: "8px 0 0",
            paddingLeft: 16,
            fontSize: "var(--dock-text-2)",
            color: color.mutedFg,
          }}
        >
          {derivation.skipped.map((s) => (
            <li key={s.elementId}>
              {strings.t(M.skipped, { tag: s.tag, reason: s.reason })}
            </li>
          ))}
        </ul>
      ) : null}
      {role !== "author" ? (
        <div
          data-open-as-template-role=""
          style={{ marginTop: 10, fontSize: "var(--dock-text-2)" }}
        >
          {strings.t(M.authorOnly)}{" "}
          {setRole ? (
            <button
              type="button"
              data-open-as-template-author=""
              onClick={() => setRole("author")}
            >
              {strings.t(M.author)}
            </button>
          ) : null}
        </div>
      ) : null}
      <StatusLine tone="error" attr="data-open-as-template-problem">
        {message}
      </StatusLine>
      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          gap: 8,
          marginTop: 14,
        }}
      >
        <button
          type="button"
          data-open-as-template-cancel=""
          onClick={close}
          className="pg-outline-button"
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          data-open-as-template-apply=""
          disabled={chosen.length === 0 || role !== "author"}
          onClick={() => void apply()}
          className="pg-outline-button pg-primary-button"
        >
          {strings.t(M.apply, { count: chosen.length })}
        </button>
      </div>
    </ModalDialog>
  );
}
