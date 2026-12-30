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

// M1 remote sources (§6.2 / §11 / D-03) — the fetch lane's security posture:
// a remote source is INERT until its origin is consented (a document carrying
// one loads cold — NO fetch on open, NO fetch on an unconsented load), the
// edit-time fetch happens exactly once post-consent and hands the bytes to the
// query store like an imported file, and descriptors carry credentialRef
// STRINGS only (rfc-credential-store — embedded user:pass@ is rejected).
// The engine and its store are mocked (the real-engine join is covered by the Rust
// conformance suite + the e2e harness).

import { beforeEach, afterEach, describe, expect, it, vi } from "bun:test";
import { stubGlobal, unstubAllGlobals } from "@paged-media/test-kit";

import type { BundleHost, ConsentResult } from "@paged-media/plugin-api";

import { createSession } from "../session";
import { buildRemoteUrl, validateRemoteUrl } from "../remote";
import { decodeText } from "./store-double";

const defineSourceCalls: unknown[] = [];
const keyCalls: { source: string; byteLen: number }[] = [];
const importCalls: { name: string; format: string; text: string }[] = [];

vi.mock("../engine", () => ({
  ENGINE_NOT_BUILT: "engine not built",
  bootEngine: async () => ({
    decode_text: decodeText,
    set_locale() {},
    define_source(s: unknown) {
      defineSourceCalls.push(s);
    },
    remote_invalidation_key(source: string, bytes: Uint8Array) {
      keyCalls.push({ source, byteLen: bytes.length });
      return "00000000deadbeef";
    },
    free() {},
  }),
}));

vi.mock("../query/store", () => ({
  storeMissing: () => "no store",
  storeHandle: () => ({
    async importFile(name: string, format: string, bytes: Uint8Array) {
      importCalls.push({ name, format, text: new TextDecoder().decode(bytes) });
      return {
        table: name,
        columns: [],
        rows: 0,
        errorCells: 0,
        asWritten: false,
      };
    },
    async importCsv(name: string, text: string) {
      importCalls.push({ name, format: "csv", text });
      return {
        table: name,
        columns: [],
        rows: 0,
        errorCells: 0,
        asWritten: true,
      };
    },
    dropSource() {},
    tables: () => [],
    async ingest() {
      throw new Error("unused in this suite");
    },
    ingestAsWritten: () => null,
    describe: () => [],
    preview: () => ({ columns: [], rows: [], count: 0 }),
  }),
}));

function fakeHost(grant: string[]): BundleHost {
  const consented = new Set<string>();
  return {
    manifest: {
      id: "media.paged.data",
      name: "d",
      version: "0.0.1",
      apiVersion: "^0.2",
    },
    log: { debug() {}, info() {}, warn() {}, error() {} },
    // The document doors every host has; nothing here fires them.
    document: {
      onWillSave: () => ({ dispose() {} }),
      onDidChange: () => ({ dispose() {} }),
      onDidOpen: () => ({ dispose() {} }),
    },
    supports: (f: string) => f === "network.consent@1",
    network: {
      async requestConsent(origins: readonly string[]): Promise<ConsentResult> {
        const granted = origins.filter((o) => grant.includes(o));
        granted.forEach((o) => consented.add(o));
        return {
          granted,
          denied: origins.filter((o) => !grant.includes(o)),
          remembered: false,
        };
      },
      consentedOrigins: () => [...consented],
    },
  } as unknown as BundleHost;
}

const fetchSpy = vi.fn(
  async () =>
    new Response("sku,price\nA,1\n", {
      status: 200,
      headers: { "content-type": "text/csv" },
    }),
);

beforeEach(() => {
  defineSourceCalls.length = 0;
  keyCalls.length = 0;
  importCalls.length = 0;
  fetchSpy.mockClear();
  stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  unstubAllGlobals();
});

describe("remote sources — inert until consent (data.source.remote / data.security.no-network-pre-consent)", () => {
  it("defining a remote source fetches NOTHING (a document loads cold)", () => {
    const session = createSession(fakeHost([]), 0);
    const err = session.addRemoteSource(
      "feed",
      "https://api.test/feed.csv",
      "csv",
    );
    expect(err).toBeNull();
    const remote = session.getState().remote;
    expect(remote).toHaveLength(1);
    expect(remote[0]).toMatchObject({
      name: "feed",
      origin: "https://api.test",
      consent: "required",
      status: "inert",
      contentKey: null,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(defineSourceCalls).toHaveLength(0); // not even an engine boot
  });

  it("loading without consent performs NO fetch and stays inert", async () => {
    const session = createSession(fakeHost([]), 0);
    session.addRemoteSource("feed", "https://api.test/feed.csv", "csv");
    await session.loadRemoteSource("feed");
    const r = session.getState().remote[0];
    expect(r.status).toBe("inert");
    expect(r.consent).toBe("required");
    expect(r.message).toContain("no fetch performed");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("consent → load: fetches once, hands bytes to the query lane, records the content key", async () => {
    const session = createSession(fakeHost(["https://api.test"]), 0);
    session.addRemoteSource("feed", "https://api.test/feed.csv", "csv", {
      params: { region: "eu" },
    });
    expect(await session.requestConsentForRemote("feed")).toBe(true);
    await session.loadRemoteSource("feed");

    // Exactly one edit-time fetch, with deterministically composed params.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.test/feed.csv?region=eu",
    );

    // Bytes entered the query store exactly like an imported file.
    expect(importCalls).toEqual([
      { name: "feed", format: "csv", text: "sku,price\nA,1\n" },
    ]);

    // The engine got the transport-agnostic descriptor + computed the key.
    expect(defineSourceCalls[0]).toMatchObject({
      id: "feed",
      kind: { kind: "remote", url: "https://api.test/feed.csv", format: "csv" },
    });
    expect(keyCalls).toEqual([
      { source: "feed", byteLen: "sku,price\nA,1\n".length },
    ]);

    const state = session.getState();
    expect(state.remote[0]).toMatchObject({
      consent: "granted",
      status: "loaded",
      contentKey: "00000000deadbeef",
    });
    expect(state.sources).toContain("feed");
  });

  // A remote CSV is decoded as a local one is: the same bytes are accepted
  // from a file and from a URL, and what the decoder assumed is reported.
  it("a remote Windows-1252 or UTF-16 CSV reaches the store as UTF-8, as a local file does [data.source.adapters]", async () => {
    const latin = new Uint8Array([
      ...new TextEncoder().encode("name\nCaf"),
      0xe9,
      0x0a,
    ]);
    const utf16 = new Uint8Array([
      0xff,
      0xfe,
      ...[..."name\nCaf\u00e9\n"].flatMap((ch) => [ch.charCodeAt(0), 0]),
    ]);
    for (const [body, note] of [
      [latin, "Windows-1252"],
      [utf16, null],
    ] as const) {
      importCalls.length = 0;
      fetchSpy.mockImplementationOnce(async () => new Response(body));
      const session = createSession(fakeHost(["https://api.test"]), 0);
      session.addRemoteSource("feed", "https://api.test/feed.csv", "csv");
      await session.requestConsentForRemote("feed");
      await session.loadRemoteSource("feed");
      expect(session.getState().remote[0]?.status).toBe("loaded");
      expect(importCalls.map((c) => c.text)).toEqual(["name\nCaf\u00e9\n"]);
      const warnings = session
        .getState()
        .diagnostics.filter((d) => d.level === "warn")
        .map((d) => d.message);
      if (note) expect(warnings.join("\n")).toContain(note);
      else expect(warnings).toEqual([]);
      // The invalidation key hashes what was fetched, not the re-encoding.
      expect(keyCalls.at(-1)?.byteLen).toBe(body.length);
    }
  });

  // Wave 6: a remote JSON / Parquet source becomes a table named after the
  // source, like an imported file — it was a registered file only before.
  it("non-CSV formats load as a table named after the source (the imported-file seam) [data.source.adapters]", async () => {
    const session = createSession(fakeHost(["https://api.test"]), 0);
    session.addRemoteSource("feed", "https://api.test/feed.parquet", "parquet");
    await session.requestConsentForRemote("feed");
    await session.loadRemoteSource("feed");
    expect(importCalls.map(({ name, format }) => ({ name, format }))).toEqual([
      { name: "feed", format: "parquet" },
    ]);
  });
});

describe("a fetch that another document's tab overtakes [data.source.remote]", () => {
  /** The fake host with two documents: `show` switches as the editor does. */
  function tabs() {
    const host = fakeHost(["https://api.test"]);
    let active = "a";
    let opened: ((e: { returning?: true }) => void) | null = null;
    Object.assign(host.document, {
      activeId: () => active,
      onDidOpen: (l: typeof opened) => {
        opened = l;
        return { dispose() {} };
      },
    });
    Object.assign(host, { forDocument: () => Object.create(host) as unknown });
    const session = createSession(host, 0);
    host.document.onDidOpen((e) => void session.documentOpened(e));
    return {
      session,
      show(id: string) {
        active = id;
        opened!({});
      },
    };
  }

  it("the source is dropped: the other document gets neither its table nor its name", async () => {
    const { session, show } = tabs();
    let answer!: (r: Response) => void;
    stubGlobal("fetch", () => new Promise<Response>((r) => (answer = r)));
    session.addRemoteSource("feed", "https://api.test/feed.csv", "csv");
    await session.requestConsentForRemote("feed");
    const loading = session.loadRemoteSource("feed");
    show("b");
    answer(new Response("sku\nA\n"));
    await loading;
    await session.whenRestored();
    expect(importCalls).toEqual([]);
    expect(defineSourceCalls).toEqual([]);
    expect(session.getState().sources).toEqual([]);
    expect(session.getState().remote).toEqual([]);
  });
});

describe("remote descriptors — credentialRef strings only (data.security.credentials-absent)", () => {
  it("rejects URLs with embedded credentials", () => {
    const session = createSession(fakeHost([]), 0);
    const err = session.addRemoteSource(
      "bad",
      "https://user:secret@api.test/x.csv",
      "csv",
    );
    expect(err).toContain("stored credential");
    expect(session.getState().remote).toHaveLength(0);
    expect(validateRemoteUrl("https://user:secret@api.test/x.csv")).toContain(
      "credentials",
    );
  });

  it("carries a credentialRef as a ref STRING only", async () => {
    const session = createSession(fakeHost(["https://api.test"]), 0);
    session.addRemoteSource("feed", "https://api.test/feed.csv", "csv", {
      credentialRef: "keychain:source-feed",
    });
    await session.requestConsentForRemote("feed");
    await session.loadRemoteSource("feed");
    expect(defineSourceCalls[0]).toMatchObject({
      kind: { credential_ref: "keychain:source-feed" },
    });
  });

  it("composes request URLs deterministically (sorted param order)", () => {
    expect(buildRemoteUrl("https://api.test/d.csv", { b: "2", a: "1" })).toBe(
      buildRemoteUrl("https://api.test/d.csv", { a: "1", b: "2" }),
    );
    expect(buildRemoteUrl("https://api.test/d.csv", { b: "2", a: "1" })).toBe(
      "https://api.test/d.csv?a=1&b=2",
    );
  });
});
