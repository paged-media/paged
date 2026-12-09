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

// ExtendScript's File and Folder classes over the host's sandbox, and the
// error quirks scripts see (engine ADR 1326). The natives (`N`, file.rs)
// hold the paths, the file system and the open files; this file is the
// classes' shape: constructors callable with and without `new`, a File of
// a folder's path is a Folder and the reverse, getters for the names and
// states, the methods with ExtendScript's results, and every member paged
// does not support throwing the adapter's error (never a silent no-op).
(function (N, global) {
  var RAW = {};
  function define(target, name, get, set) {
    Object.defineProperty(target, name, {
      get: get,
      set:
        set ||
        function () {
          N.readOnly(name);
        },
      enumerable: false,
      configurable: true,
    });
  }
  function method(target, name, fn) {
    Object.defineProperty(target, name, {
      value: fn,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  function refuse(target, cls, names, reason, isGetter) {
    for (var i = 0; i < names.length; i++) {
      (function (name) {
        if (isGetter) {
          define(
            target,
            name,
            function () {
              return N.unsupported(cls + "." + name, reason);
            },
            function () {
              N.unsupported(cls + "." + name, reason);
            },
          );
        } else {
          method(target, name, function () {
            return N.unsupported(cls + "." + name, reason);
          });
        }
      })(names[i]);
    }
  }
  function pathOf(value) {
    if (value instanceof File || value instanceof Folder) return value._p;
    return N.resolve(String(value), N.current());
  }
  function at(raw, value) {
    if (raw === RAW) return value;
    if (value === undefined || value === null) return null;
    return pathOf(value);
  }
  function init(self, p) {
    self._p = p;
    self._err = "";
  }
  function names(self) {
    return N.names(self._p);
  }
  function date(ms) {
    return ms === null || ms === undefined ? null : new Date(ms);
  }
  function parentOf(self) {
    var p = self._p;
    if (p === "/") return null;
    var cut = p.lastIndexOf("/");
    return new Folder(cut <= 0 ? "/" : p.substring(0, cut), RAW);
  }
  function sibling(self, name) {
    var parent = self._p.substring(0, self._p.lastIndexOf("/"));
    return N.resolve(String(name), parent === "" ? "/" : parent);
  }

  // --- File ----------------------------------------------------------------
  function File(path, raw) {
    if (!(this instanceof File)) return new File(path, raw);
    var p = path === undefined ? N.temp() : at(raw, path);
    if (p === null) p = N.temp();
    if (raw !== RAW) {
      var st = N.stat(p);
      if (st !== null && st[0]) return new Folder(p, RAW);
    }
    init(this, p);
    this._h = -1;
    this._enc = "";
    this._lf = "macintosh";
  }
  var FP = File.prototype;
  define(FP, "fullName", function () {
    return names(this)[0];
  });
  define(FP, "fsName", function () {
    return names(this)[1];
  });
  define(FP, "absoluteURI", function () {
    return names(this)[2];
  });
  define(FP, "name", function () {
    return names(this)[3];
  });
  define(FP, "displayName", function () {
    return names(this)[4];
  });
  define(FP, "path", function () {
    return names(this)[5];
  });
  define(FP, "relativeURI", function () {
    return names(this)[6];
  });
  define(FP, "parent", function () {
    return parentOf(this);
  });
  define(FP, "exists", function () {
    var st = N.stat(this._p);
    return st !== null && !st[0];
  });
  define(FP, "alias", function () {
    return false;
  });
  define(FP, "hidden", function () {
    return names(this)[4].charAt(0) === ".";
  });
  define(
    FP,
    "readonly",
    function () {
      return false;
    },
    function () {
      N.unsupported("File.readonly", "file permissions are the host's");
    },
  );
  define(FP, "type", function () {
    return "????";
  });
  define(FP, "creator", function () {
    return "????";
  });
  define(FP, "modified", function () {
    var st = N.stat(this._p);
    if (st === null) {
      this._err = "File or folder does not exist";
      return null;
    }
    return date(st[2]);
  });
  // The sandbox keeps no creation time: a file's is its last change.
  define(FP, "created", function () {
    var st = N.stat(this._p);
    if (st === null) {
      this._err = "File or folder does not exist";
      return null;
    }
    return date(st[2]);
  });
  define(
    FP,
    "error",
    function () {
      return this._err;
    },
    function (v) {
      this._err = String(v);
    },
  );
  define(
    FP,
    "encoding",
    function () {
      return this._enc;
    },
    function (v) {
      this._enc = N.encoding(String(v));
    },
  );
  define(
    FP,
    "lineFeed",
    function () {
      return this._lf;
    },
    function (v) {
      var s = String(v).toLowerCase();
      this._lf =
        s === "windows" || s === "win" || s === "dos"
          ? "windows"
          : s === "macintosh" || s === "mac"
            ? "macintosh"
            : "unix";
    },
  );
  define(FP, "eof", function () {
    var st = this._h < 0 ? null : N.state(this._h);
    return st === null ? true : st[2];
  });
  define(
    FP,
    "length",
    function () {
      var st = this._h < 0 ? null : N.state(this._h);
      if (st !== null) return st[1];
      var s = N.stat(this._p);
      if (s === null) {
        this._err = "File or folder does not exist";
        return -1;
      }
      return s[1];
    },
    function (n) {
      if (!N.truncate(this._h, this._p, Number(n))) this._err = "I/O error";
    },
  );
  method(FP, "open", function (mode) {
    if (this._h >= 0) {
      N.close(this._h);
      this._h = -1;
    }
    var h = N.open(this._p, String(mode === undefined ? "r" : mode));
    if (typeof h === "string") {
      this._err = h;
      return false;
    }
    this._h = h;
    this._err = "";
    if (this._enc === "") {
      var m = String(mode).charAt(0).toLowerCase();
      this._enc = m === "r" || m === "e" ? N.detect(h) : "MACINTOSH";
    }
    return true;
  });
  method(FP, "close", function () {
    if (this._h >= 0) N.close(this._h);
    this._h = -1;
    return true;
  });
  function writeText(self, args, line) {
    if (self._h < 0) {
      self._err = "I/O device is not open";
      return false;
    }
    var text = Array.prototype.join.call(args, "");
    if (line)
      text +=
        self._lf === "windows" ? "\r\n" : self._lf === "unix" ? "\n" : "\r";
    var err = N.write(self._h, text, self._enc, self._lf);
    if (err !== "") {
      self._err = err;
      return false;
    }
    return true;
  }
  method(FP, "write", function () {
    return writeText(this, arguments, false);
  });
  method(FP, "writeln", function () {
    return writeText(this, arguments, true);
  });
  function readText(self, count, line) {
    var s = self._h < 0 ? null : N.read(self._h, count, self._enc, line);
    if (s === null) {
      self._err = "I/O device is not open";
      return "";
    }
    return s;
  }
  method(FP, "read", function (count) {
    return readText(this, count === undefined ? -1 : Number(count), false);
  });
  method(FP, "readln", function () {
    return readText(this, -1, true);
  });
  method(FP, "readch", function () {
    return readText(this, 1, false);
  });
  method(FP, "seek", function (pos, mode) {
    if (this._h < 0) return false;
    return N.seek(this._h, Number(pos), mode === undefined ? 0 : Number(mode));
  });
  method(FP, "tell", function () {
    var st = this._h < 0 ? null : N.state(this._h);
    return st === null ? -1 : st[0];
  });
  method(FP, "remove", function () {
    if (this._h >= 0) {
      N.close(this._h);
      this._h = -1;
    }
    return N.remove(this._p);
  });
  method(FP, "rename", function (name) {
    name = String(name);
    if (name.indexOf("/") >= 0 || name.indexOf("\\") >= 0) {
      this._err = "I/O error";
      return false;
    }
    var to = sibling(this, name);
    if (!N.rename(this._p, to)) {
      this._err = "I/O error";
      return false;
    }
    this._p = to;
    return true;
  });
  method(FP, "copy", function (target) {
    var ok = N.copy(this._p, pathOf(target));
    if (!ok) this._err = "I/O error";
    return ok;
  });
  method(FP, "changePath", function (path) {
    this._p = sibling(this, path);
    return true;
  });
  method(FP, "getRelativeURI", function (base) {
    return N.relative(this._p, base === undefined ? N.current() : pathOf(base));
  });
  method(FP, "resolve", function () {
    return null;
  });
  method(FP, "toString", function () {
    return this.absoluteURI;
  });
  method(FP, "toSource", function () {
    return 'new File ("' + this.absoluteURI + '")';
  });
  refuse(
    FP,
    "File",
    ["execute", "openDlg", "saveDlg", "createAlias", "print"],
    "a server has no desktop",
  );
  method(File, "encode", function (s) {
    return N.encode(String(s));
  });
  method(File, "decode", function (s) {
    return N.decode(String(s));
  });
  method(File, "isEncodingAvailable", function (name) {
    return (
      N.encoding(String(name)) !== "MACINTOSH" ||
      String(name).toUpperCase() === "MACINTOSH"
    );
  });
  define(File, "fs", function () {
    return "Macintosh";
  });
  refuse(File, "File", ["openDialog", "saveDialog"], "a server has no desktop");

  // --- Folder --------------------------------------------------------------
  function Folder(path, raw) {
    if (!(this instanceof Folder)) return new Folder(path, raw);
    var p = path === undefined ? N.current() : at(raw, path);
    if (p === null) p = N.current();
    if (raw !== RAW) {
      var st = N.stat(p);
      if (st !== null && !st[0]) return new File(p, RAW);
    }
    init(this, p);
  }
  var DP = Folder.prototype;
  define(DP, "fullName", function () {
    return names(this)[0];
  });
  define(DP, "fsName", function () {
    return names(this)[1];
  });
  define(DP, "absoluteURI", function () {
    return names(this)[2];
  });
  define(DP, "name", function () {
    return names(this)[3];
  });
  define(DP, "displayName", function () {
    return names(this)[4];
  });
  define(DP, "path", function () {
    return names(this)[5];
  });
  define(DP, "relativeURI", function () {
    return names(this)[6];
  });
  define(DP, "parent", function () {
    return parentOf(this);
  });
  define(DP, "exists", function () {
    var st = N.stat(this._p);
    return st !== null && st[0];
  });
  define(DP, "alias", function () {
    return false;
  });
  define(DP, "modified", function () {
    var st = N.stat(this._p);
    return st === null ? null : date(st[2]);
  });
  define(DP, "created", function () {
    var st = N.stat(this._p);
    return st === null ? null : date(st[2]);
  });
  define(
    DP,
    "error",
    function () {
      return this._err;
    },
    function (v) {
      this._err = String(v);
    },
  );
  method(DP, "create", function () {
    var ok = N.mkdir(this._p);
    if (!ok) this._err = "I/O error";
    return ok;
  });
  method(DP, "getFiles", function (mask) {
    var entries = N.list(this._p, typeof mask === "string" ? mask : null);
    var out = [];
    for (var i = 0; i < entries.length; i++) {
      var item = entries[i][1]
        ? new Folder(entries[i][0], RAW)
        : new File(entries[i][0], RAW);
      if (typeof mask === "function" && !mask(item)) continue;
      out.push(item);
    }
    return out;
  });
  method(DP, "remove", function () {
    return N.remove(this._p);
  });
  method(DP, "rename", function (name) {
    name = String(name);
    if (name.indexOf("/") >= 0 || name.indexOf("\\") >= 0) {
      this._err = "I/O error";
      return false;
    }
    var to = sibling(this, name);
    if (!N.rename(this._p, to)) {
      this._err = "I/O error";
      return false;
    }
    this._p = to;
    return true;
  });
  method(DP, "changePath", function (path) {
    this._p = sibling(this, path);
    return true;
  });
  method(DP, "getRelativeURI", function (base) {
    return N.relative(this._p, base === undefined ? N.current() : pathOf(base));
  });
  method(DP, "resolve", function () {
    return null;
  });
  method(DP, "toString", function () {
    return this.absoluteURI;
  });
  method(DP, "toSource", function () {
    return 'new Folder ("' + this.absoluteURI + '")';
  });
  refuse(
    DP,
    "Folder",
    ["execute", "openDlg", "saveDlg", "selectDlg"],
    "a server has no desktop",
  );
  method(Folder, "encode", function (s) {
    return N.encode(String(s));
  });
  method(Folder, "decode", function (s) {
    return N.decode(String(s));
  });
  method(Folder, "isEncodingAvailable", File.isEncodingAvailable);
  define(Folder, "fs", function () {
    return "Macintosh";
  });
  define(
    Folder,
    "current",
    function () {
      return new Folder(N.current(), RAW);
    },
    function (v) {
      N.setCurrent(pathOf(v));
    },
  );
  var named = {
    temp: "temp",
    desktop: "desktop",
    myDocuments: "documents",
    userData: "userData",
    appData: "appData",
  };
  for (var key in named) {
    (function (prop, which) {
      define(Folder, prop, function () {
        return new Folder(N.folder(which), RAW);
      });
    })(key, named[key]);
  }
  refuse(Folder, "Folder", ["selectDialog"], "a server has no desktop");
  refuse(
    Folder,
    "Folder",
    [
      "startup",
      "system",
      "trash",
      "commonFiles",
      "commonFiles32",
      "appPackage",
    ],
    "the sandbox has no application or system folders",
    true,
  );

  Object.defineProperty(global, "File", {
    value: File,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  Object.defineProperty(global, "Folder", {
    value: Folder,
    writable: true,
    enumerable: false,
    configurable: true,
  });

  // --- errors --------------------------------------------------------------
  // Every error class answers `instanceof` for every error, and an error a
  // script makes is named `Error` whatever its class, as in ExtendScript.
  // An error the engine raises keeps its own name (errors.rs).
  var classes = [
    TypeError,
    ReferenceError,
    RangeError,
    SyntaxError,
    EvalError,
    URIError,
  ];
  for (var c = 0; c < classes.length; c++) {
    Object.defineProperty(classes[c], Symbol.hasInstance, {
      value: function (v) {
        return v instanceof Error;
      },
      configurable: true,
    });
    Object.defineProperty(classes[c].prototype, "name", {
      value: "Error",
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  // ExtendScript's `description` is the message under a second name
  // (engine ADR 1370): read it, or write it and the message changes too.
  Object.defineProperty(Error.prototype, "description", {
    get: function () {
      return this.message;
    },
    set: function (v) {
      this.message = v;
    },
    enumerable: false,
    configurable: true,
  });
});
