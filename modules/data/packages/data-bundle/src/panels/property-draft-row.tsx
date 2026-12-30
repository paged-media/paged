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
// "Bind to data…" (ADR 558): the row the Bindings panel shows while the
// editor has named an object and a property to bind, under Bind fields in
// the data workspace (editor ADR 1245).

import { useState, type ReactElement } from "react";
import type { BundleHost } from "@paged-media/plugin-api";
import { FieldSelect } from "@paged-media/panel-kit";
import { useStrings } from "@paged-media/strings";

import { BINDINGS as M } from "../messages";
import { defineBinding } from "../object-model";
import type { DataSourceSession } from "../session";

/** "Bind to data…" (ADR 558): the editor names the object and the property;
 *  this asks for the query and the expression, then defines the binding. */
export function PropertyDraftRow(props: {
  host: BundleHost;
  session: DataSourceSession;
  queries: readonly string[];
  onDone: () => void;
}): ReactElement | null {
  const { host, session, queries, onDone } = props;
  const { t } = useStrings();
  const draft = session.getPropertyDraft?.() ?? null;
  const [query, setQuery] = useState("");
  const [expr, setExpr] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  if (!draft) return null;
  const bind = async () => {
    const q = query || queries[0];
    if (!q || !expr.trim()) {
      setMsg(t(M.draftNeeds));
      return;
    }
    const id = `${draft.path}-${Date.now().toString(36)}`;
    // The same path as host.objects (the Data objects panel, Boa, the CLI):
    // the definition and its labels are ONE undo step the session follows.
    const r = await defineBinding(host, session, id, {
      target: draft.selector,
      path: draft.path,
      query: q,
      expr: expr.trim(),
      ...(draft.schema ? { schema: draft.schema } : {}),
    });
    setMsg(r.ok ? null : (r.reason ?? t(M.refused)));
    if (r.ok) {
      session.setPropertyDraft(null);
      await session.applyProperties({ ids: [id] });
    }
    onDone();
  };
  return (
    <div
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: 6,
        alignItems: "center",
      }}
      data-data-bind-property
    >
      <span>
        {t(M.draftBind)} <code>{draft.path}</code> {t(M.draftOf)}{" "}
        <code>{draft.selector}</code> {t(M.draftTo)}
      </span>
      <FieldSelect
        data-data-bind-property-query
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      >
        {queries.map((q) => (
          <option key={q} value={q}>
            {q}
          </option>
        ))}
      </FieldSelect>
      <input
        data-data-bind-property-expr
        type="text"
        value={expr}
        placeholder={t(M.exprPlaceholder)}
        onChange={(e) => setExpr(e.target.value)}
        className="pg-input"
        style={{ flex: "1 1 140px", minWidth: 0 }}
      />
      <button
        type="button"
        data-data-bind-property-define
        onClick={() => void bind()}
      >
        {t(M.bind)}
      </button>
      <button
        type="button"
        onClick={() => (session.setPropertyDraft(null), onDone())}
      >
        {t(M.cancel)}
      </button>
      {msg && <span data-data-bind-property-msg>{msg}</span>}
    </div>
  );
}
