// @feat: image.object-model
//
// The TypeScript layer-manifest codec (src/object-model/pgil.ts) held to
// the engine's, which owns the format. fixtures/pgil-parity.json is written
// by the engine's own codec (image-js src/layers/pgil_parity.rs): its
// exports of stacks that use every field the format has, and what its
// reader decoded from those bytes. Here the TypeScript reader must decode
// the same fields and the writer must give the same bytes back. No wasm is
// needed; the engine's test fails when the file is not what it writes now.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "bun:test";

import { applyCanvasOp } from "../src/object-model/canvas-ops";
import {
  PGIL_VERSION,
  readPgil,
  stackFromImage,
  writePgil,
  type PgilStack,
} from "../src/object-model/pgil";

interface Fixture {
  name: string;
  manifest: string;
  buffers: string[];
  decoded: Record<string, unknown>;
}

const FILE = JSON.parse(
  readFileSync(new URL("./fixtures/pgil-parity.json", import.meta.url), "utf8"),
) as { version: number; fixtures: Fixture[] };

const hex = (b: Uint8Array) =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const bytes = (h: string) =>
  Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const opt = (b: Uint8Array | null | undefined) => (b ? hex(b) : null);
const floats = (v: ArrayLike<number>) => Array.from(v);

const open = (f: Fixture) => readPgil(bytes(f.manifest), f.buffers.map(bytes));

/** The stack in the engine fixture's terms (its `decoded`). */
function decoded(s: PgilStack) {
  return {
    version: s.version,
    width: s.width,
    height: s.height,
    active: s.active,
    nextId: s.nextId,
    groups: s.groups.map((g) => ({ ...g, mask: opt(g.mask) })),
    layers: s.layers.map((l) => ({
      id: l.id,
      name: l.name,
      visible: l.visible,
      locked: l.locked,
      opacity: l.opacity,
      blend: l.blend,
      clipped: l.clipped,
      group: l.group,
      maskEnabled: l.maskEnabled,
      kind: l.kind,
      kindCode:
        l.kind === "pixels"
          ? 0
          : l.kind === "adjustment"
            ? l.ops
              ? 6
              : l.typed
                ? 4
                : 1
            : l.kind === "smart"
              ? 2
              : l.kind === "type"
                ? 5
                : 3,
      depth: l.depth,
      pixels: hex(l.pixels),
      rect: l.rect,
      blendGamma: l.blendGamma,
      mask: opt(l.mask),
      maskRect: l.maskRect,
      adjust: l.adjust ? floats(l.adjust) : null,
      typed: l.typed
        ? {
            kind: l.typed.kind,
            values: floats(l.typed.values),
            blob: floats(l.typed.blob),
            label: l.typed.label,
          }
        : null,
      ops: l.ops ?? null,
      fill: l.fill
        ? { ...l.fill, values: floats(l.fill.values), tile: opt(l.fill.tile) }
        : null,
      smart: l.smart
        ? {
            width: l.smart.width,
            height: l.smart.height,
            scale: l.smart.scale,
            source: hex(l.smart.source),
            ext: l.smart.ext && {
              ...l.smart.ext,
              file: l.smart.ext.file && {
                ...l.smart.ext.file,
                bytes: hex(l.smart.ext.file.bytes),
              },
              filterMask: l.smart.ext.filterMask && {
                ...l.smart.ext.filterMask,
                data: hex(l.smart.ext.filterMask.data),
              },
              record: opt(l.smart.ext.record),
            },
          }
        : null,
      inks: opt(l.inks?.data ?? null),
      type: l.typeLayer ? { ...l.typeLayer, psd: opt(l.typeLayer.psd) } : null,
      ext: {
        fillOpacity: l.ext.fillOpacity,
        knockout: l.ext.knockout,
        locks: l.ext.locks,
        color: l.ext.color,
        link: l.ext.link,
        blendIf: opt(l.ext.blendIf),
      },
    })),
    comps: s.comps.map((c) => ({
      ...c,
      entries: c.entries.map((e) => ({
        ...e,
        pixels: opt(e.pixels),
        appearance: e.appearance && {
          ...e.appearance,
          blendIf: opt(e.appearance.blendIf),
        },
      })),
    })),
    styles: {
      ...s.styles,
      patterns: s.styles.patterns.map((p) => ({ ...p, tile: hex(p.tile) })),
    },
    mode: {
      color: s.mode.color,
      profile: opt(s.mode.profile),
      table: opt(s.mode.table),
    },
    trailer: s.trailer
      ? {
          channels: s.trailer.channels.map((c) => ({
            id: c.id,
            name: c.name,
            data: hex(c.data),
          })),
        }
      : null,
  };
}

const fixture = (name: string) => {
  const f = FILE.fixtures.find((x) => x.name === name);
  if (!f) throw new Error(`no fixture ${name}`);
  return f;
};

describe("the TypeScript layer-manifest codec is the engine's", () => {
  it("is at the engine's version", () => {
    expect(FILE.version).toBe(PGIL_VERSION);
    expect(FILE.fixtures.length).toBeGreaterThan(0);
  });

  for (const f of FILE.fixtures) {
    it(`${f.name}: decodes what the engine's reader decodes`, () => {
      expect(decoded(open(f))).toEqual(f.decoded);
    });

    it(`${f.name}: writes the engine's bytes back`, () => {
      const [manifest, ...buffers] = writePgil(open(f));
      expect(hex(manifest!)).toBe(f.manifest);
      expect(buffers.map(hex)).toEqual(f.buffers);
    });
  }

  it("a stack made from an image is the engine's (LayerStack::from_image)", () => {
    const f = fixture("from-image");
    const s = open(f);
    const [manifest, ...buffers] = writePgil(
      stackFromImage(s.width, s.height, s.layers[0]!.pixels),
    );
    expect(hex(manifest!)).toBe(f.manifest);
    expect(buffers.map(hex)).toEqual(f.buffers);
  });

  it("keeps the channels, paths and workspace through an edit, their slots renumbered", () => {
    const f = fixture("document");
    const s = open(f);
    expect(s.trailer?.channels.length).toBe(1);
    // A new buffer before the channels' moves every slot they name.
    s.layers[0]!.mask = new Uint8Array(s.width * s.height).fill(9);
    s.layers[1]!.opacity = 0.25;
    const [manifest, ...buffers] = writePgil(s);
    expect(buffers.length).toBe(f.buffers.length + 1);
    const back = readPgil(manifest!, buffers);
    expect(decoded(back).trailer).toEqual(f.decoded.trailer);
    const tail = (m: Uint8Array, t: { bytes: Uint8Array }) =>
      hex(m.subarray(m.length - t.bytes.length));
    expect(tail(manifest!, back.trailer!)).toBe(hex(back.trailer!.bytes));
  });

  it("drops them after a canvas operation, which they do not follow", () => {
    const s = open(fixture("document"));
    applyCanvasOp(s, { kind: "flipHorizontal" });
    const [manifest, ...buffers] = writePgil(s);
    expect(readPgil(manifest!, buffers).trailer ?? null).toBeNull();
  });
});
