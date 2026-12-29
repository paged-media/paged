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

// The exceptions of a publication contract (editor ADR 1236; the brief's
// 21.10): a finding passes only when a named reviewer records why, one at a
// time, as the finding stood. None unless someone records one, so deriving
// or confirming rules never turns a defect into an approved exception.

import { useState } from "react";

import { usePaged } from "@paged-media/shell";
import { KitSelect } from "@paged-media/ui";
import { defineMessages, useStrings } from "@paged-media/strings";

import { recordException, removeException } from "../../../contract/actions";
import type { ContractCheck } from "../../../contract/assess";
import type { PublicationContract } from "../../../contract/model";
import { linkStyle, mutedStyle, Row } from "./parts";

const M = defineMessages("app.contractExceptions", {
  title: "Exceptions",
  none: "Exceptions · None approved",
  some: "Exceptions · {count, plural, one {# approved} other {# approved}}",
  entry: "{text} {by}, {when}: {reason}",
  remove: "Withdraw",
  check: "Let pass",
  pick: "Choose a finding",
  reason: "Why",
  record: "Record exception",
  needsName: "Enter your name under Approval to record an exception.",
});

/** Findings an exception may let pass: an open finding of a rule. */
const EXCEPTABLE = (c: ContractCheck) =>
  (c.level === "blocker" || c.level === "warning") &&
  !["rules-review", "approval", "engine", "document"].includes(c.id);

export function ContractExceptions({
  contract,
  checks,
  by,
}: {
  contract: PublicationContract;
  checks: readonly ContractCheck[];
  /** The name typed under Approval. */
  by: string;
}) {
  const strings = useStrings();
  const paged = usePaged();
  const [check, setCheck] = useState("");
  const [reason, setReason] = useState("");
  const exceptions = contract.exceptions ?? [];
  const open = checks.filter(EXCEPTABLE);
  const picked = open.find((c) => c.id === check) ?? null;
  const record = () => {
    if (!picked) return;
    void recordException(
      paged,
      {
        check: picked.id,
        text: picked.text,
        findings: picked.findings ?? [],
        reason,
        by,
      },
      checks,
    ).then((ok) => {
      if (!ok) return;
      setCheck("");
      setReason("");
    });
  };
  return (
    <div
      data-contract-exceptions={exceptions.length}
      style={{ display: "grid", gap: 6 }}
    >
      <strong data-contract-exceptions-title>
        {exceptions.length
          ? strings.t(M.some, { count: exceptions.length })
          : strings.t(M.none)}
      </strong>
      {exceptions.map((e) => (
        <div
          key={e.check}
          data-contract-exception={e.check}
          style={{ display: "flex", gap: 6, alignItems: "baseline" }}
        >
          <span style={{ flex: 1 }}>
            {strings.t(M.entry, {
              text: e.text,
              by: e.by,
              reason: e.reason,
              when: new Date(e.at).toLocaleString(strings.locale, {
                dateStyle: "short",
                timeStyle: "short",
              }),
            })}
          </span>
          <button
            type="button"
            data-contract-exception-remove={e.check}
            onClick={() => void removeException(paged, e.check)}
            style={linkStyle}
          >
            {strings.t(M.remove)}
          </button>
        </div>
      ))}
      {open.length > 0 && (
        <>
          <Row label={strings.t(M.check)}>
            <KitSelect
              data-contract-exception-check=""
              value={check}
              onChange={(e) => setCheck(e.target.value)}
            >
              <option value="">{strings.t(M.pick)}</option>
              {open.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.text}
                </option>
              ))}
            </KitSelect>
          </Row>
          <Row label={strings.t(M.reason)}>
            <input
              data-contract-exception-reason=""
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
              className="pg-input"
              style={{ minWidth: 0 }}
            />
          </Row>
          {!by.trim() && <p style={mutedStyle}>{strings.t(M.needsName)}</p>}
          <button
            type="button"
            data-contract-exception-record=""
            disabled={!picked || !reason.trim() || !by.trim()}
            onClick={record}
            className="pg-outline-button"
            style={{ alignSelf: "flex-start" }}
          >
            {strings.t(M.record)}
          </button>
        </>
      )}
    </div>
  );
}
