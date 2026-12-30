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

// @feat: plugin-platform.object-model.node-cli
//
// What paged-node leaves to the native `paged` (extensions ADR 1119). Over a
// stand-in binary: the verbs both have reach it with their arguments
// unchanged, and its streams and exit status are the command's. Over the real
// one: a linked picture in a PDF, the MCP server, and the plug-in path, whose
// files are the native program's of the same `.paged`.

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { zipEntries } from "../../../platform/extensions/packages/plugin-sdk/test/golden-kit";
import { nativeCommand, nativeHint } from "../src/native";
import { openSession, type SessionOptions } from "../src/session";
import { VERBS } from "../src/verbs";
import {
  cli,
  describeNative,
  NOTES,
  REPO_ROOT,
  tempDir,
  writeFixture,
} from "./helpers";

// The surface-conformance marker (platform/shared/test-kit): a no-op the
// surface gate reads.
import { covers } from "../../../platform/shared/test-kit/src/covers";

const SOURCE = fileURLToPath(new URL("../src/bin.ts", import.meta.url));
const RED = join(
  REPO_ROOT,
  "modules/data/conformance/indesign-merge/images/red.png",
);
const LORA = join(REPO_ROOT, "engine/core/corpus/fonts/Lora.ttf");

let tmp: ReturnType<typeof tempDir>;
let fx: Awaited<ReturnType<typeof writeFixture>>;
beforeAll(async () => {
  tmp = tempDir();
  fx = await writeFixture(tmp.dir);
});
afterAll(() => tmp.done());

const verb = (name: string) => VERBS.find((v) => v.name === name)!;

describe("which verbs are the native program's", () => {
  /** What `paged-node <name> …` runs natively without plug-ins. */
  const COMMANDS: Record<string, string[]> = {
    get: ["get"],
    set: ["set"],
    query: ["query"],
    invoke: ["invoke"],
    export: ["export"],
    preflight: ["preflight"],
    package: ["package"],
    describe: ["describe"],
    template: ["template"],
    data: ["data"],
    apply: ["data", "apply"],
    merge: ["data", "merge"],
    mcp: ["mcp"],
  };

  it("every verb the native command line has, and the two it has under `data`", () => {
    const tree = JSON.parse(
      readFileSync(
        join(REPO_ROOT, "engine/core/crates/paged-cli/cli.json"),
        "utf8",
      ),
    ) as { commands: { name: string; subcommands: { name: string }[] }[] };
    const has = (path: readonly string[]) => {
      let at = tree.commands;
      for (const name of path) {
        const c = at.find((x) => x.name === name);
        if (!c) return false;
        at = c.subcommands as typeof at;
      }
      return true;
    };
    expect(
      Object.fromEntries(
        VERBS.filter((v) => v.native).map((v) => [v.name, [...v.native!]]),
      ),
    ).toEqual(COMMANDS);
    for (const v of VERBS)
      expect([v.name, v.native ? has(v.native) : has([v.name])]).toEqual([
        v.name,
        v.native !== undefined,
      ]);
  });

  it("they run there unless a plug-in is asked for", () => {
    const args = (argv: string[], env = {}) =>
      nativeCommand(verb("get"), argv, env)?.args ?? null;
    expect(args(["a", "b", "c"])).toEqual(["get", "a", "b", "c"]);
    expect(args(["a", "--plugins=x"])).toBeNull();
    expect(args(["a", "--plugins", "auto"])).toBeNull();
    expect(args(["a"], { PAGED_PLUGINS: "auto" })).toBeNull();
    expect(args(["a", "--no-plugins"], { PAGED_PLUGINS: "auto" })).toEqual([
      "get",
      "a",
    ]);
    expect(args(["a", "--plugins="], { PAGED_PLUGINS: "auto" })).toEqual([
      "get",
      "a",
    ]);
    // What follows `--` is the command's, whatever it looks like.
    expect(args(["a", "--", "--plugins=x"])).toEqual([
      "get",
      "a",
      "--",
      "--plugins=x",
    ]);
  });

  it("mcp always; a subcommand only paged-node has, never", () => {
    expect(nativeCommand(verb("mcp"), [], { PAGED_PLUGINS: "auto" })).toEqual({
      args: ["mcp"],
      note: expect.stringContaining("PAGED_PLUGINS is not used"),
    });
    expect(nativeCommand(verb("mcp"), ["--plugins=x"], {})).toEqual({
      args: ["mcp", "--plugins=x"],
    });
    for (const sub of ["kinds", "ingest"])
      expect(nativeCommand(verb("template"), [sub, "a"], {})).toBeNull();
    expect(nativeCommand(verb("run"), ["a", "b"], {})).toBeNull();
  });

  it.each([
    ["export", ["a", "-o", "b.pdf", "--pdf-standard", "pdfx4"], "--standard"],
    ["set", ["a", "b", "c", "d", "--no-save"], "without -o"],
    ["get", ["a", "b", "c", "--text"], "--json"],
    ["get", ["a", "b"], "name a path"],
    ["data", ["a.paged"], "paged.data"],
    ["apply", ["a", "b", "--data", "c.csv"], "--source"],
    ["describe", ["a.paged"], "schema <doc>"],
    ["invoke", ["a", "core.insertText"], "`insertText`"],
    ["invoke", ["a", "paged.ml.generate"], "ml generate"],
    ["invoke", ["a", "media.paged.web.command.x"], "--plugins"],
    ["mcp", ["--plugins=x"], "no JavaScript plug-ins"],
  ])("a refused `%s %j` is told where that went", (name, args, words) => {
    expect(nativeHint(verb(name), args, 2)).toContain(words);
    expect(nativeHint(verb(name), args, 2)).not.toContain("\n");
    expect(nativeHint(verb(name), args, 1)).toBeNull();
  });
});

// POSIX only: the stand-in is a shell script.
describe.skipIf(process.platform === "win32")("over a stand-in binary", () => {
  let fake = "";
  let log = "";
  const run = (args: string[], env: Record<string, string> = {}) => {
    writeFileSync(log, "");
    const r = spawnSync(process.execPath, [SOURCE, ...args], {
      encoding: "utf8",
      input: "from stdin",
      env: {
        ...process.env,
        PAGED_PLUGINS: "",
        PAGED_BINARY_PATH: fake,
        FAKE_LOG: log,
        ...env,
      },
    });
    const calls = readFileSync(log, "utf8")
      .split("\u0001")
      .slice(0, -1)
      .map((c) => c.split("\0").slice(0, -1));
    return { ...r, calls };
  };
  beforeAll(() => {
    fake = join(tmp.dir, "stand-in");
    log = join(tmp.dir, "stand-in.log");
    writeFileSync(
      fake,
      [
        "#!/bin/sh",
        'printf "%s\\\\0" "$@" >> "$FAKE_LOG"',
        'printf "\\\\001" >> "$FAKE_LOG"',
        // `paged fonts --json` that finds no file for any face.
        '[ -n "$FAKE_FACES" ] && [ "$1" = fonts ] && { echo "[]"; echo "remark" >&2; exit 0; }',
        'echo "answer"',
        'echo "remark" >&2',
        '[ -n "$FAKE_ECHO" ] && cat',
        'exit "${FAKE_EXIT:-0}"',
        "",
      ].join("\n"),
    );
    chmodSync(fake, 0o755);
  });

  it("each shared verb passes its arguments, streams and exit status on", () => {
    // Arguments a shell or a parser would change if one read them.
    const given = ["a b.paged", "", "--odd=x y", "ü €", "-o", "$HOME/*.pdf"];
    for (const v of VERBS.filter((x) => x.native)) {
      const r = run([v.name, ...given], { FAKE_EXIT: "1" });
      expect(r.calls, v.name).toEqual([[...v.native!, ...given]]);
      expect(r.status, v.name).toBe(1);
      expect(r.stdout, v.name).toBe("answer\n");
      expect(r.stderr, v.name).toBe("remark\n");
    }
  }, 120_000);

  it("stdin too, and any status", () => {
    const r = run(["mcp"], { FAKE_ECHO: "1", FAKE_EXIT: "7" });
    expect(r.stdout).toBe("answer\nfrom stdin");
    expect(r.status).toBe(7);
  });

  it("adds one line of its own to a usage error it can explain", () => {
    const r = run(["export", "a", "-o", "b", "--no-save"], { FAKE_EXIT: "2" });
    expect(r.status).toBe(2);
    expect(r.stderr).toBe(
      "remark\npaged-node: --no-save: nothing is written without -o, so leave it out\n",
    );
  });

  it("with a plug-in it gets the document as a `.paged` file, and the same options", () => {
    for (const command of ["export", "preflight", "package"]) {
      const options = ["--profile=p.json", "--link-folder=else", "-o", "x.pdf"];
      const given = command === "preflight" ? options.slice(0, 2) : options;
      const r = run([command, fx.paged, ...given, NOTES], { FAKE_EXIT: "1" });
      // Asked first which files its fonts are, with the options that say
      // where fonts and links are.
      expect(r.calls, r.stderr).toHaveLength(2);
      expect(r.calls[0]).toEqual([
        "fonts",
        fx.paged,
        "--json",
        "--link-folder=else",
      ]);
      const [name, file, folder, ...rest] = r.calls[1]!;
      expect(name).toBe(command);
      expect(basename(file!)).toBe("fixture.paged");
      expect(file).not.toBe(fx.paged);
      expect(folder).toBe(`--link-folder=${tmp.dir}`);
      expect(rest).toEqual(
        given.flatMap((a) =>
          a === "-o" ? [] : a === "x.pdf" ? ["--out=x.pdf"] : [a],
        ),
      );
      expect(r.status).toBe(1);
      expect(r.stdout).toBe("answer\n");
      // Its folder is gone.
      expect(existsSync(dirname(file!))).toBe(false);
    }
  }, 60_000);

  it("the question for the document's fonts repeats no remark, only a failure", () => {
    const get = ["get", fx.paged, fx.story, "characterFontSize"];
    // --font: the question is asked whatever the text is set in.
    const args = [...get, "--font", LORA, NOTES];
    const r = run(args, { FAKE_FACES: "1" });
    expect(r.calls.map((c) => c[0])).toEqual(["fonts"]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).not.toContain("remark");
    const failed = run(args, { FAKE_EXIT: "1" });
    expect(failed.status).toBe(0);
    expect(failed.stderr).toContain(
      "text is measured in the fallback face, not in the document's fonts: paged fonts: remark",
    );
  }, 60_000);

  it("a binary that is not there is a usage error that names it", () => {
    const nope = join(tmp.dir, "nope");
    for (const args of [
      ["get", "a", "b", "c"],
      ["export", fx.paged, "-o", join(tmp.dir, "n.pdf"), NOTES, "--text"],
    ]) {
      const r = run(args, { PAGED_BINARY_PATH: nope });
      expect(r.status).toBe(2);
      expect(r.stderr).toContain(
        `paged-node: the native paged is not available: PAGED_BINARY_PATH names ${nope}, which does not exist`,
      );
    }
  });
});

describeNative("over the native paged", () => {
  /** The fixture as a document of its own folder: its story set in Lora, its
   *  rectangle linked to images/red.png beside it. */
  let doc = "";
  beforeAll(async () => {
    const home = join(tmp.dir, "job");
    mkdirSync(join(home, "images"), { recursive: true });
    mkdirSync(join(home, "Document fonts"));
    copyFileSync(RED, join(home, "images", "red.png"));
    copyFileSync(LORA, join(home, "Document fonts", "Lora.ttf"));
    const ops = join(tmp.dir, "card.json");
    writeFileSync(
      ops,
      JSON.stringify([
        {
          op: "set",
          address: fx.story,
          path: "characterFontFamily",
          value: "Lora",
        },
        {
          op: "invoke",
          command: "core.placeImage",
          args: { elementId: "rectangle:urect", uri: "images/red.png" },
        },
      ]),
    );
    doc = join(home, "card.paged");
    const made = await cli(["batch", fx.paged, ops, "-o", doc]);
    expect(made.code, made.out).toBe(0);
  });

  const native = (...args: string[]) => {
    const r = spawnSync(process.env["PAGED_BINARY_PATH"]!, args, {
      encoding: "utf8",
      maxBuffer: 2 ** 26,
    });
    return r;
  };
  const images = (pdf: string) =>
    readFileSync(pdf, "latin1").match(/\/Subtype\s*\/Image\b/g)?.length ?? 0;

  it("an IDML with a link beside it: the picture is in the PDF", async () => {
    const idml = join(dirname(doc), "card.idml");
    expect((await cli(["export", doc, "-o", idml])).code).toBe(0);
    const pdf = join(tmp.dir, "linked.pdf");
    const r = await cli(["export", idml, "-o", pdf]);
    expect(r.code, r.out + r.err).toBe(0);
    expect(images(pdf)).toBeGreaterThan(0);
    // The same file away from its picture has none to show.
    const alone = join(tmp.dir, "alone.idml");
    copyFileSync(idml, alone);
    const bare = join(tmp.dir, "bare.pdf");
    expect((await cli(["export", alone, "-o", bare])).code).toBe(0);
    expect(images(bare)).toBe(0);
  });

  it("a plug-in's run writes the PDF the native program writes of the same .paged", async () => {
    // As the JavaScript host saves it, next to the original.
    const same = join(dirname(doc), "same.paged");
    const saved = await cli(["export", doc, "-o", same, NOTES]);
    expect(saved.code, saved.out + saved.err).toBe(0);
    for (const options of [
      [],
      ["--pages", "1", "--title", "Card", "--marks"],
    ]) {
      const ours = join(tmp.dir, "ours.pdf");
      const theirs = join(tmp.dir, "theirs.pdf");
      const r = await cli(["export", doc, "-o", ours, ...options, NOTES]);
      expect(r.code, r.out + r.err).toBe(0);
      const n = native("export", same, "-o", theirs, ...options);
      expect(n.status, n.stderr).toBe(0);
      expect(readFileSync(ours).equals(readFileSync(theirs))).toBe(true);
      expect(images(ours)).toBeGreaterThan(0);
      expect(readFileSync(ours, "latin1")).toContain("Lora");
    }
  });

  it("a name it writes nothing under is refused on both routes", async () => {
    for (const plugin of [[], [NOTES]]) {
      for (const [verb, name, words] of [
        // With plug-ins the list is of the exporters it has.
        [
          "export",
          "c.docx",
          /\.pdf, \.idml or \.paged|known: pdf, idml, paged/,
        ],
        ["package", "x.zip", /a package is a folder/],
      ] as const) {
        const out = join(tmp.dir, name);
        const r = await cli([verb, doc, "-o", out, ...plugin]);
        expect([verb, r.code]).toEqual([verb, 2]);
        expect(r.out + r.err).toMatch(words);
        expect(existsSync(out)).toBe(false);
      }
    }
  });

  it("a plug-in reads the line breaks the native program makes", async () => {
    // Text over several lines, in the face of the document's own folder.
    const long = join(dirname(doc), "long.paged");
    const set = await cli([
      "set",
      doc,
      fx.story,
      "content",
      "The quick brown fox jumps over the lazy dog, and over it again. ".repeat(
        3,
      ),
      "-o",
      long,
      NOTES,
    ]);
    expect(set.code, set.out + set.err).toBe(0);
    const frame = fx.frame.replace(/^.*:/, "");
    const theirs = native("read", "text-outlines", long, `textFrame:${frame}`);
    expect(theirs.status, theirs.stderr).toBe(0);
    const ours = async (options: Partial<SessionOptions> = {}) => {
      const said: string[] = [];
      const s = await openSession(long, {
        plugins: [],
        say: (t) => said.push(t),
        ...options,
      });
      try {
        const reply = await s.driver.editor.client.send({
          kind: "requestTextOutlines",
          payload: { id: { kind: "textFrame", id: frame } },
        });
        return { reply, said };
      } finally {
        s.dispose();
      }
    };
    const { reply, said } = await ours();
    expect(said).toEqual([]);
    expect(reply.kind).toBe("textOutlines");
    expect(reply.payload).toEqual(JSON.parse(theirs.stdout).payload);

    // Without the native program the text is in the fallback face, and that
    // is said.
    const binary = process.env["PAGED_BINARY_PATH"];
    process.env["PAGED_BINARY_PATH"] = join(tmp.dir, "none");
    try {
      const without = await ours();
      expect(without.said.join("\n")).toContain("fallback face");
      expect(without.reply.payload).not.toEqual(reply.payload);
    } finally {
      process.env["PAGED_BINARY_PATH"] = binary;
    }
  });

  it("what a plug-in keeps in the document is in a .paged written either way", async () => {
    const script = join(tmp.dir, "attach.mjs");
    writeFileSync(
      script,
      "export default (paged) => paged.invoke('acme.notes.attach', { frame: 'rectangle:urect', count: 2 });",
    );
    const made = join(dirname(doc), "notes.paged");
    const r = await cli(["run", doc, script, "-o", made, NOTES]);
    expect(r.code, r.out + r.err).toBe(0);
    const parts = (file: string) =>
      zipEntries(readFileSync(file))
        .filter((n) => n.startsWith("paged/acme.notes/"))
        .sort();
    expect(parts(made).length).toBeGreaterThan(0);
    const again = join(tmp.dir, "notes-again.paged");
    const e = await cli(["export", made, "-o", again, NOTES]);
    expect(e.code, e.out + e.err).toBe(0);
    expect(parts(again)).toEqual(parts(made));
  });

  it("so does a verb that writes with -o", async () => {
    const ours = join(tmp.dir, "set.pdf");
    const theirs = join(tmp.dir, "set-native.pdf");
    const r = await cli([
      "set",
      doc,
      "story",
      "content",
      "Set",
      "-o",
      ours,
      NOTES,
    ]);
    expect(r.code, r.out + r.err).toBe(0);
    expect(r.json.saved).toMatchObject({ path: ours, format: "pdf" });
    const paged = join(dirname(doc), "set.paged");
    await cli(["set", doc, "story", "content", "Set", "-o", paged, NOTES]);
    expect(native("export", paged, "-o", theirs).status).toBe(0);
    expect(readFileSync(ours).equals(readFileSync(theirs))).toBe(true);
  });

  it("an option the native program refuses is refused in its words", async () => {
    const out = join(tmp.dir, "x4.pdf");
    const r = await cli([
      "export",
      doc,
      "-o",
      out,
      "--standard",
      "pdfx4",
      NOTES,
    ]);
    const n = native("export", doc, "-o", out, "--standard", "pdfx4");
    expect(n.status).not.toBe(0);
    expect(r.code).toBe(n.status!);
    expect(r.err).toContain(n.stderr.trim());
    expect(existsSync(out)).toBe(false);
  });

  it("preflight answers what the native program answers", async () => {
    for (const options of [[], ["--json"]]) {
      const r = await cli(["preflight", doc, ...options, NOTES]);
      const n = native("preflight", doc, ...options);
      expect(r.code).toBe(n.status!);
      if (options.length) {
        // The document's own path, not that of the copy it read.
        expect(r.json).toEqual(JSON.parse(n.stdout));
      } else expect(r.out).toBe(n.stdout.trimEnd());
    }
  });

  it("package collects the link from beside the document, and the fonts named", async () => {
    const out = join(tmp.dir, "pkg");
    const r = await cli([
      "package",
      doc,
      "-o",
      out,
      "--fonts",
      LORA,
      "--pdf",
      NOTES,
    ]);
    expect(r.code, r.out + r.err).toBe(0);
    expect(readdirSync(out).sort()).toEqual([
      "Document fonts",
      "Instructions.txt",
      "Links",
      "card Report.txt",
      "card.idml",
      "card.paged",
      "card.pdf",
    ]);
    expect(readFileSync(join(out, "Links", "red.png"))).toEqual(
      readFileSync(RED),
    );
    expect(readdirSync(join(out, "Document fonts"))).toEqual(["Lora.ttf"]);
  });

  it("mcp answers initialize and tools/list", () => {
    covers("cli:paged-node mcp");
    const library = join(tmp.dir, "library");
    mkdirSync(library);
    const lines = [
      {
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "spec", version: "0" },
        },
      },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/list" },
    ];
    const r = spawnSync(
      process.execPath,
      [SOURCE, "mcp", "--library", library],
      {
        encoding: "utf8",
        input: lines
          .map((m) => `${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`)
          .join(""),
        timeout: 60_000,
      },
    );
    expect(r.status, r.stderr).toBe(0);
    const answers = r.stdout
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { id: number; result: any });
    expect(answers.map((a) => a.id)).toEqual([1, 2]);
    expect(answers[0]!.result.serverInfo.name).toBeString();
    expect(
      answers[1]!.result.tools.map((t: { name: string }) => t.name),
    ).toEqual(expect.arrayContaining(["open_document", "export_document"]));
  });
});
