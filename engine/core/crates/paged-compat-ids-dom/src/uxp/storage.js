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

// UXP's `require("uxp").storage` over the host's sandboxed file system
// (engine ADR 1359). `fs` is the adapter's door to the sandbox
// (storage.rs): plain calls on sandbox paths. Every method UXP answers
// with a promise answers one here; the run drives the job queue after the
// script's synchronous part. An entry's `nativePath` is its sandbox path
// and its `url` the `file:` URL of it: a script sees no path of the host.
(function (fs) {
  "use strict";
  const formats = Object.freeze({
    utf8: Symbol("utf8"),
    binary: Symbol("binary"),
  });
  const types = Object.freeze({
    file: Symbol("file"),
    folder: Symbol("folder"),
  });
  const modes = Object.freeze({
    readOnly: Symbol("readOnly"),
    readWrite: Symbol("readWrite"),
  });

  function join(dir, name) {
    if (name.startsWith("/")) return name;
    const parts = dir === "/" ? [] : dir.split("/").slice(1);
    for (const p of name.split("/")) {
      if (p === "" || p === ".") continue;
      if (p === "..") parts.pop();
      else parts.push(p);
    }
    return "/" + parts.join("/");
  }
  function parentOf(path) {
    const i = path.lastIndexOf("/");
    return i <= 0 ? "/" : path.slice(0, i);
  }
  function notFound(what) {
    return new Error("Could not find an entry of '" + what + "'");
  }
  function exists(what) {
    return new Error("An entry already exists at '" + what + "'");
  }
  function entry(path, kind) {
    return kind === "folder" ? new Folder(path) : new File(path);
  }
  function bytes(data) {
    if (typeof data === "string") return data;
    const view =
      data instanceof ArrayBuffer
        ? new Uint8Array(data)
        : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return Array.from(view);
  }

  class Entry {
    constructor(path) {
      Object.defineProperty(this, "_path", { value: path });
    }
    get isEntry() {
      return true;
    }
    get isFile() {
      return false;
    }
    get isFolder() {
      return false;
    }
    get name() {
      return this._path.slice(this._path.lastIndexOf("/") + 1);
    }
    get nativePath() {
      return this._path;
    }
    get url() {
      return "file://" + encodeURI(this._path);
    }
    toString() {
      return this.nativePath;
    }
    async delete() {
      fs.remove(this._path);
      return 0;
    }
    async getMetadata() {
      const s = fs.stat(this._path);
      if (s === null) throw notFound(this.url);
      const modified = s[2] === null ? new Date(0) : new Date(s[2]);
      return {
        name: this.name,
        size: s[1],
        dateCreated: modified,
        dateModified: modified,
        isFile: s[0] === "file",
        isFolder: s[0] === "folder",
      };
    }
    async moveTo(folder, options) {
      const name = (options && options.newName) || this.name;
      const to = join(folder.nativePath, name);
      if (fs.stat(to) !== null && !(options && options.overwrite)) {
        throw exists(to);
      }
      fs.rename(this._path, to);
      Object.defineProperty(this, "_path", { value: to });
    }
    async copyTo(folder, options) {
      const to = join(folder.nativePath, this.name);
      if (fs.stat(to) !== null && !(options && options.overwrite)) {
        throw exists(to);
      }
      if (this.isFolder) {
        fs.mkdir(to);
        const copy = new Folder(to);
        for (const e of await this.getEntries()) await e.copyTo(copy, options);
        return copy;
      }
      fs.write(to, fs.read(this._path, true), false);
      return new File(to);
    }
  }

  class File extends Entry {
    get isFile() {
      return true;
    }
    get mode() {
      return modes.readWrite;
    }
    async read(options) {
      if (options && options.format === formats.binary) {
        return new Uint8Array(fs.read(this._path, true)).buffer;
      }
      return fs.read(this._path, false);
    }
    async write(data, options) {
      const append = !!(options && options.append);
      return fs.write(this._path, bytes(data), append);
    }
  }

  class Folder extends Entry {
    get isFolder() {
      return true;
    }
    async getEntries() {
      return fs
        .list(this._path)
        .map((e) => entry(join(this._path, e[0]), e[1]));
    }
    async getEntry(path) {
      const p = join(this._path, path);
      const kind = fs.stat(p);
      if (kind === null) throw notFound(p);
      return entry(p, kind[0]);
    }
    async createEntry(name, options) {
      if (options && options.type === types.folder)
        return this.createFolder(name);
      return this.createFile(name, options);
    }
    async createFile(name, options) {
      const p = join(this._path, name);
      const kind = fs.stat(p);
      if (kind !== null && !(options && options.overwrite)) throw exists(p);
      if (kind === null || kind[0] === "file") fs.write(p, "", false);
      return new File(p);
    }
    async createFolder(name) {
      const p = join(this._path, name);
      if (fs.stat(p) !== null) throw exists(p);
      fs.mkdir(p);
      return new Folder(p);
    }
    async renameEntry(e, newName, options) {
      const to = join(parentOf(e.nativePath), newName);
      if (fs.stat(to) !== null && !(options && options.overwrite)) {
        throw exists(to);
      }
      fs.rename(e.nativePath, to);
    }
  }

  // A URL onto a sandbox path: `file:` URLs, and UXP's `plugin-temp:` and
  // `plugin-data:` schemes onto the sandbox's temporary and data folders.
  function pathOf(url) {
    const text = String(url);
    const scheme = text.slice(0, text.indexOf(":") + 1);
    const rest = decodeURI(text.slice(scheme.length).replace(/^\/\//, ""));
    switch (scheme) {
      case "file:":
        return join("/", rest);
      case "plugin-temp:":
        return join(fs.folder("temp"), rest);
      case "plugin-data:":
        return join(fs.folder("data"), rest);
      default:
        throw new Error("Invalid URL: '" + text + "'");
    }
  }

  const localFileSystem = {
    async getTemporaryFolder() {
      return new Folder(fs.folder("temp"));
    },
    async getDataFolder() {
      return new Folder(fs.folder("data"));
    },
    async getEntryWithUrl(url) {
      const p = pathOf(url);
      const kind = fs.stat(p);
      if (kind === null) throw notFound(url);
      return entry(p, kind[0]);
    },
    async createEntryWithUrl(url, options) {
      const p = pathOf(url);
      const kind = fs.stat(p);
      const folder = !!(options && options.type === types.folder);
      if (kind !== null && !(options && options.overwrite)) throw exists(url);
      if (folder) {
        if (kind === null) fs.mkdir(p);
        return new Folder(p);
      }
      fs.write(p, "", false);
      return new File(p);
    },
    getNativePath(e) {
      return e.nativePath;
    },
    getFsUrl(e) {
      return e.url;
    },
    // A picker asks a user: a server has none.
    getFileForOpening() {
      return Promise.reject(fs.refuse("getFileForOpening"));
    },
    getFileForSaving() {
      return Promise.reject(fs.refuse("getFileForSaving"));
    },
    getFolder() {
      return Promise.reject(fs.refuse("getFolder"));
    },
  };
  return { localFileSystem, formats, types, modes, Entry, File, Folder };
});
