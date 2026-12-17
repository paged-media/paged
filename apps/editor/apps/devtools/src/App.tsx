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

import { useEffect, useState } from "react";
import {
  InspectorClient,
  Mutation,
  NodeId,
  PropertyDescriptor,
  nodeKey,
} from "./inspector";
import { Tree } from "./Tree";
import { Properties } from "./Properties";
import { RenderPane } from "./RenderPane";

/** What a read answered: its value, or the error it threw. */
type Read<T> = { ok: true; value: T } | { ok: false; error: string };

function readOf<T>(read: () => T): Read<T> {
  try {
    return { ok: true, value: read() };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** A page rendered to a PNG object URL (the caller revokes it). */
function pagePicture(client: InspectorClient, pageIndex: number): string {
  const png = client.renderPage(pageIndex, 144);
  // wasm-bindgen returns a Uint8Array backed by `ArrayBufferLike`;
  // TS strict can't prove it isn't a SharedArrayBuffer. Cast via
  // BlobPart — the runtime value is always a plain ArrayBuffer.
  const blob = new Blob([png as unknown as BlobPart], { type: "image/png" });
  return URL.createObjectURL(blob);
}

export function App() {
  const [client, setClient] = useState<InspectorClient | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<NodeId | null>(null);
  const [descriptors, setDescriptors] = useState<PropertyDescriptor[]>([]);
  const [pageIndex, setPageIndex] = useState(0);
  // The page as a picture: its object URL, or why it did not render.
  const [picture, setPicture] = useState<Read<string> | null>(null);
  // The scene tree, the selected node's properties and the page picture
  // are read where they change (a file opened, a node or page picked, a
  // mutation applied) and kept in state. Read from `client` during
  // render, they would be computed once per client: the client object
  // stays the same while its document changes (ADR 229).
  const [tree, setTree] = useState<ReturnType<InspectorClient["tree"]> | null>(
    null,
  );

  // A replaced picture's URL is released (and the last one at unmount).
  const pictureUrl = picture?.ok ? picture.value : null;
  useEffect(
    () => () => {
      if (pictureUrl) URL.revokeObjectURL(pictureUrl);
    },
    [pictureUrl],
  );

  const showPage = (c: InspectorClient, index: number) => {
    setPageIndex(index);
    setPicture(readOf(() => pagePicture(c, index)));
  };

  const describe = (c: InspectorClient | null, node: NodeId | null) => {
    if (!c || !node) {
      setDescriptors([]);
      return;
    }
    const read = readOf(() => c.properties(node));
    if (read.ok) setDescriptors(read.value);
    else setError(read.error);
  };

  const handleFile = async (file: File) => {
    try {
      setError(null);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const c = await InspectorClient.open(bytes);
      setClient(c);
      setTree(c.tree());
      setSelected(null);
      setDescriptors([]);
      showPage(c, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const select = (node: NodeId | null) => {
    setSelected(node);
    describe(client, node);
  };

  const applyMutation = (mutation: Mutation) => {
    if (!client) return;
    try {
      client.apply(mutation);
      setTree(client.tree());
      // Re-read the properties and re-render the page. This is the "live,
      // not snapshot" stand-in for M0; a real subscription path lands
      // once paged-mutate's Notifier surfaces through the bridge.
      describe(client, selected);
      showPage(client, pageIndex);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="app">
      <header>
        <h1>IDML DevTools</h1>
        <FileInput onFile={handleFile} disabled={false} />
        {error ? <span className="error">{error}</span> : null}
      </header>
      <main>
        <aside className="pane pane-tree">
          {client && tree ? (
            <Tree
              tree={tree}
              selectedKey={selected ? nodeKey(selected) : null}
              onSelect={select}
              onSelectPage={(index) => {
                // A frame click names its page too: the page on show is
                // not rendered again.
                if (index !== pageIndex) showPage(client, index);
              }}
            />
          ) : (
            <Empty>Drop or pick an IDML to begin.</Empty>
          )}
        </aside>
        <section className="pane pane-render">
          {client ? (
            <RenderPane picture={picture} pageIndex={pageIndex} />
          ) : (
            <Empty />
          )}
        </section>
        <aside className="pane pane-properties">
          {selected && client ? (
            <Properties
              descriptors={descriptors}
              selected={selected}
              onMutate={applyMutation}
            />
          ) : (
            <Empty>Select a node to inspect its properties.</Empty>
          )}
        </aside>
      </main>
    </div>
  );
}

function FileInput(props: { onFile: (file: File) => void; disabled: boolean }) {
  return (
    <label className="file-input">
      <input
        type="file"
        accept=".idml"
        disabled={props.disabled}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) props.onFile(f);
        }}
      />
      <span>Open IDML…</span>
    </label>
  );
}

function Empty(props: { children?: React.ReactNode }) {
  return <div className="empty">{props.children ?? null}</div>;
}
