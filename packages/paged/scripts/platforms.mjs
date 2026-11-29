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

// The platforms the native `paged` ships for (docs/adr/PM-0021). One row per
// platform package: `@paged-media/paged-<key>` in packages/paged-<key>, an
// optional dependency of @paged-media/paged that npm installs only where its
// `os` and `cpu` match. `key` is Node's `${process.platform}-${process.arch}`,
// what the launcher (bin/paged.js) looks the package up by; `target` is the
// Rust target .github/workflows/paged-binaries.yml builds it for; `format` is
// what the binary's header must say (tooling/release/verify-tarballs.mjs).
//
// Linux is one static musl binary per architecture: it runs on every
// distribution (glibc of any age, Alpine's musl) with nothing but the kernel
// beneath it. tooling/ci/paged-platforms.test.mjs holds the launcher, the
// platform manifests, @paged-media/paged's optionalDependencies, the release
// order and the build matrix to this table.

export const PLATFORMS = [
  {
    key: "darwin-arm64",
    os: "darwin",
    cpu: "arm64",
    target: "aarch64-apple-darwin",
    binary: "bin/paged",
    format: "mach-o arm64",
  },
  {
    key: "darwin-x64",
    os: "darwin",
    cpu: "x64",
    target: "x86_64-apple-darwin",
    binary: "bin/paged",
    format: "mach-o x86_64",
  },
  {
    key: "linux-arm64",
    os: "linux",
    cpu: "arm64",
    target: "aarch64-unknown-linux-musl",
    binary: "bin/paged",
    format: "elf aarch64 static",
  },
  {
    key: "linux-x64",
    os: "linux",
    cpu: "x64",
    target: "x86_64-unknown-linux-musl",
    binary: "bin/paged",
    format: "elf x86_64 static",
  },
  {
    key: "win32-x64",
    os: "win32",
    cpu: "x64",
    target: "x86_64-pc-windows-msvc",
    binary: "bin/paged.exe",
    format: "pe x86_64",
  },
];

/** The npm name of a platform's package. */
export const platformPackage = (key) => `@paged-media/paged-${key}`;

/** Its directory, relative to the repository root. */
export const platformDir = (key) => `packages/paged-${key}`;

const MACHO_CPU = { 0x01000007: "x86_64", 0x0100000c: "arm64" };
const ELF_MACHINE = { 0x3e: "x86_64", 0xb7: "aarch64" };
const PE_MACHINE = { 0x8664: "x86_64", 0xaa64: "aarch64" };
const hex = (n) => `0x${n.toString(16)}`;

/** What an executable's header says it is, in the words of a row's
 *  `format`: `mach-o <arch>`, `elf <arch> static`, `pe <arch>`. What a
 *  shipped binary must not be is appended: a Mach-O that loads a library from
 *  outside the system (`loads /opt/homebrew/…`: a C dependency linked, not
 *  built in), an ELF with an interpreter (`dynamic`: it needs the machine's
 *  libc), a PE that imports the Visual C++ runtime (`vcruntime`: not built
 *  with the static CRT, so it fails on a Windows without that runtime). */
export function binaryFormat(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length >= 32 && b.readUInt32LE(0) === 0xfeedfacf) {
    const cpu = b.readUInt32LE(4);
    const words = [`mach-o ${MACHO_CPU[cpu] ?? `cpu ${hex(cpu)}`}`];
    const ncmds = b.readUInt32LE(16);
    let at = 32;
    for (let i = 0; i < ncmds && at + 12 <= b.length; i++) {
      const cmd = b.readUInt32LE(at);
      const size = b.readUInt32LE(at + 4);
      // LC_LOAD_DYLIB, LC_LOAD_WEAK_DYLIB, LC_REEXPORT_DYLIB
      if (cmd === 0xc || cmd === 0x80000018 || cmd === 0x8000001f) {
        const start = at + b.readUInt32LE(at + 8);
        const end = b.indexOf(0, start);
        const lib = b.toString("latin1", start, end < 0 ? at + size : end);
        if (!lib.startsWith("/usr/lib/") && !lib.startsWith("/System/"))
          words.push(`loads ${lib}`);
      }
      if (size === 0) break;
      at += size;
    }
    return words.join(" ");
  }
  if (b.length >= 64 && b.toString("latin1", 0, 4) === "\x7fELF") {
    if (b[4] !== 2 || b[5] !== 1) return "elf (not 64-bit little-endian)";
    const machine = b.readUInt16LE(18);
    const phoff = Number(b.readBigUInt64LE(32));
    const phentsize = b.readUInt16LE(54);
    const phnum = b.readUInt16LE(56);
    let interpreter = false;
    for (let i = 0; i < phnum; i++) {
      const p = phoff + i * phentsize;
      if (p + 4 > b.length) break;
      if (b.readUInt32LE(p) === 3) interpreter = true; // PT_INTERP
    }
    return `elf ${ELF_MACHINE[machine] ?? `machine ${hex(machine)}`} ${interpreter ? "dynamic" : "static"}`;
  }
  if (b.length >= 64 && b.toString("latin1", 0, 2) === "MZ") {
    const pe = b.readUInt32LE(0x3c);
    if (pe + 6 <= b.length && b.readUInt32LE(pe) === 0x00004550) {
      const machine = b.readUInt16LE(pe + 4);
      const vcruntime = /vcruntime1\d\d\.dll/i.test(b.toString("latin1"));
      return `pe ${PE_MACHINE[machine] ?? `machine ${hex(machine)}`}${vcruntime ? " vcruntime" : ""}`;
    }
  }
  return "not an executable this release ships";
}
