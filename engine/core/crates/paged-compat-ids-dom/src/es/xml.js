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

// ExtendScript's XML and XMLList (engine ADR 1371): E4X's objects, read
// from text by the engine's XML reader and queried by its XPath subset (the
// natives `X`, xml.rs). A node is a plain record ({k: kind, n: name, v:
// value, a: attributes, c: children, p: parent}); a script sees it through
// one Proxy, so `x.Item` answers the child elements named `Item` and
// `x[0]` the object itself. The methods are E4X's, with what InDesign
// 20.0.1 answers where it is not the standard's (an XMLList is also an
// instance of XML; `parent()` of a root is null). Not here: XML literals,
// `for each`, `..`, filtering `.(…)` and assignments to children, which
// are ExtendScript syntax or writes this layer does not take (a child's
// name that is a method's, `x.name`, answers the method).
(function (X, global) {
  var NODE = new WeakMap();
  var settings = {
    ignoreComments: true,
    ignoreProcessingInstructions: true,
    ignoreWhitespace: true,
    prettyPrinting: true,
    prettyIndent: 2,
  };

  function el(name, parent) {
    return { k: "element", n: name, v: "", a: [], c: [], p: parent || null };
  }
  function leaf(kind, name, value, parent) {
    return { k: kind, n: name, v: value, a: [], c: [], p: parent || null };
  }
  // The reader's tree ({n, a: [[k, v]], c: [tree | text]}) as nodes.
  function build(tree, parent) {
    var e = el(tree.n, parent);
    for (var i = 0; i < tree.a.length; i++) {
      e.a.push(leaf("attribute", tree.a[i][0], tree.a[i][1], e));
    }
    for (var j = 0; j < tree.c.length; j++) {
      var c = tree.c[j];
      e.c.push(typeof c === "string" ? leaf("text", "", c, e) : build(c, e));
    }
    return e;
  }
  // The other way, for XPath: the element's tree, and the path to `node`.
  function tree(e) {
    var attrs = [];
    for (var i = 0; i < e.a.length; i++) attrs.push([e.a[i].n, e.a[i].v]);
    var kids = [];
    for (var j = 0; j < e.c.length; j++) {
      kids.push(e.c[j].k === "text" ? e.c[j].v : tree(e.c[j]));
    }
    return { n: e.n, a: attrs, c: kids };
  }
  function root(node) {
    while (node.p) node = node.p;
    return node;
  }
  function pathTo(node) {
    var path = [];
    while (node.p) {
      path.unshift(node.p.c.indexOf(node));
      node = node.p;
    }
    return path;
  }
  function at(top, path) {
    var node = top;
    for (var i = 0; i < path.length; i++) node = node.c[path[i]];
    return node;
  }
  function copyOf(node, parent) {
    var c = leaf(node.k, node.n, node.v, parent);
    for (var i = 0; i < node.a.length; i++) c.a.push(copyOf(node.a[i], c));
    for (var j = 0; j < node.c.length; j++) c.c.push(copyOf(node.c[j], c));
    return c;
  }

  // ---- text ---------------------------------------------------------------
  function escapeText(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function escapeAttr(s) {
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/"/g, "&quot;")
      .replace(/\n/g, "&#xA;")
      .replace(/\r/g, "&#xD;")
      .replace(/\t/g, "&#x9;");
  }
  function spaces(n) {
    var s = "";
    for (var i = 0; i < n; i++) s += " ";
    return s;
  }
  function trim(s) {
    return s.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
  }
  // E4X's ToXMLString: a child on a line of its own, indented, unless the
  // element holds one text and nothing else.
  function xmlString(node, indent) {
    var pretty = settings.prettyPrinting;
    var pad = pretty ? spaces(indent) : "";
    if (node.k === "text")
      return pad + escapeText(pretty ? trim(node.v) : node.v);
    if (node.k === "attribute") return escapeAttr(node.v);
    var s = pad + "<" + node.n;
    for (var i = 0; i < node.a.length; i++) {
      s += " " + node.a[i].n + '="' + escapeAttr(node.a[i].v) + '"';
    }
    if (node.c.length === 0) return s + "/>";
    s += ">";
    var nested = pretty && (node.c.length > 1 || node.c[0].k !== "text");
    var step = Math.max(0, Number(settings.prettyIndent) || 0);
    for (var j = 0; j < node.c.length; j++) {
      s += nested
        ? "\n" + xmlString(node.c[j], indent + step)
        : xmlString(node.c[j], 0);
    }
    if (nested) s += "\n" + pad;
    return s + "</" + node.n + ">";
  }
  function simple(node) {
    if (node.k !== "element") return true;
    for (var i = 0; i < node.c.length; i++)
      if (node.c[i].k === "element") return false;
    return true;
  }
  function stringOf(node) {
    if (node.k !== "element") return node.v;
    if (!simple(node)) return xmlString(node, 0);
    var s = "";
    for (var i = 0; i < node.c.length; i++) s += node.c[i].v;
    return s;
  }

  // ---- the objects --------------------------------------------------------
  function isIndex(k) {
    return typeof k === "string" && /^(0|[1-9][0-9]*)$/.test(k);
  }
  var xmlHandler = {
    get: function (t, k, r) {
      if (typeof k === "symbol" || k in t) return Reflect.get(t, k, r);
      if (isIndex(k)) return k === "0" ? r : undefined;
      return list(byName(NODE.get(r).c, String(k)));
    },
    set: function (t, k) {
      X.unsupported("XML." + String(k), "a child or attribute written by name");
      return true;
    },
  };
  var listHandler = {
    get: function (t, k, r) {
      if (typeof k === "symbol" || k in t) return Reflect.get(t, k, r);
      var nodes = NODE.get(r);
      if (isIndex(k)) {
        var n = nodes[Number(k)];
        return n ? wrap(n) : undefined;
      }
      var out = [];
      for (var i = 0; i < nodes.length; i++)
        out = out.concat(byName(nodes[i].c, String(k)));
      return list(out);
    },
    set: function (t, k) {
      X.unsupported(
        "XMLList." + String(k),
        "a member written by name or index",
      );
      return true;
    },
  };
  function wrap(node) {
    if (!node._x) {
      node._x = new Proxy(Object.create(XML.prototype), xmlHandler);
      NODE.set(node._x, node);
    }
    return node._x;
  }
  function list(nodes) {
    var p = new Proxy(Object.create(XMLList.prototype), listHandler);
    NODE.set(p, nodes);
    return p;
  }
  function byName(nodes, name) {
    var out = [];
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].k === "element" && (name === "*" || nodes[i].n === name))
        out.push(nodes[i]);
    }
    return out;
  }
  function nodesOf(v) {
    var n = NODE.get(v);
    if (n === undefined) return null;
    return n instanceof Array ? n : [n];
  }
  function own(self, cls) {
    var n = NODE.get(self);
    if (n === undefined)
      X.unsupported(cls, "called on an object that is not one");
    return n;
  }
  // E4X's ToXML of a string: the text inside a parent; one node or none.
  function fromText(s) {
    var body = String(s).replace(/^\s*<\?xml[^?]*\?>/, "");
    var parsed = build(
      X.parse(
        "<paged-parent>" + body + "</paged-parent>",
        settings.ignoreWhitespace,
      ),
    );
    if (parsed.c.length === 0) return leaf("text", "", "", null);
    if (parsed.c.length > 1)
      X.syntaxError("more than one root in the XML text");
    var node = parsed.c[0];
    node.p = null;
    return node;
  }
  function toNode(value) {
    var ns = nodesOf(value);
    if (ns) return ns.length === 1 ? ns[0] : null;
    return fromText(value === undefined || value === null ? "" : value);
  }

  function XML(value) {
    var ns = nodesOf(value);
    if (ns && ns.length === 1)
      return this instanceof XML ? wrap(copyOf(ns[0], null)) : wrap(ns[0]);
    return wrap(toNode(value));
  }
  function XMLList(value) {
    var ns = nodesOf(value);
    if (ns) return list(ns.slice());
    if (value === undefined || value === null || value === "") return list([]);
    return list([fromText(value)]);
  }
  function QName(name) {
    var q = Object.create(QName.prototype);
    q.localName = name === undefined ? "" : String(name);
    q.uri = "";
    return q;
  }
  QName.prototype.toString = function () {
    return this.localName;
  };

  function method(target, name, fn) {
    Object.defineProperty(target, name, {
      value: fn,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  XMLList.prototype = Object.create(XML.prototype);
  method(XMLList.prototype, "constructor", XMLList);
  method(XML.prototype, "constructor", XML);

  // ---- XML ----------------------------------------------------------------
  var P = XML.prototype;
  method(P, "toString", function () {
    return stringOf(own(this, "XML.toString"));
  });
  method(P, "toXMLString", function () {
    return xmlString(own(this, "XML.toXMLString"), 0);
  });
  method(P, "valueOf", function () {
    return this;
  });
  method(P, "length", function () {
    return 1;
  });
  method(P, "nodeKind", function () {
    return own(this, "XML.nodeKind").k;
  });
  method(P, "name", function () {
    var n = own(this, "XML.name");
    return n.k === "text" ? null : QName(n.n);
  });
  method(P, "localName", function () {
    var n = own(this, "XML.localName");
    return n.k === "text" ? null : n.n;
  });
  method(P, "parent", function () {
    var n = own(this, "XML.parent");
    return n.p ? wrap(n.p) : null;
  });
  method(P, "childIndex", function () {
    var n = own(this, "XML.childIndex");
    return n.p && n.k !== "attribute" ? n.p.c.indexOf(n) : -1;
  });
  method(P, "children", function () {
    return list(own(this, "XML.children").c.slice());
  });
  method(P, "child", function (which) {
    var n = own(this, "XML.child");
    if (typeof which === "number") return list(n.c[which] ? [n.c[which]] : []);
    return list(byName(n.c, String(which)));
  });
  method(P, "elements", function (name) {
    return list(
      byName(
        own(this, "XML.elements").c,
        name === undefined ? "*" : String(name),
      ),
    );
  });
  method(P, "text", function () {
    var n = own(this, "XML.text");
    var out = [];
    for (var i = 0; i < n.c.length; i++)
      if (n.c[i].k === "text") out.push(n.c[i]);
    return list(out);
  });
  method(P, "attribute", function (name) {
    var n = own(this, "XML.attribute");
    var out = [];
    for (var i = 0; i < n.a.length; i++) {
      if (n.a[i].n === String(name) || String(name) === "*") out.push(n.a[i]);
    }
    return list(out);
  });
  method(P, "attributes", function () {
    return list(own(this, "XML.attributes").a.slice());
  });
  method(P, "descendants", function (name) {
    var want = name === undefined ? "*" : String(name);
    var out = [];
    (function walk(n) {
      for (var i = 0; i < n.c.length; i++) {
        if (n.c[i].k === "element" && (want === "*" || n.c[i].n === want))
          out.push(n.c[i]);
        walk(n.c[i]);
      }
    })(own(this, "XML.descendants"));
    return list(out);
  });
  method(P, "hasSimpleContent", function () {
    return simple(own(this, "XML.hasSimpleContent"));
  });
  method(P, "hasComplexContent", function () {
    return !simple(own(this, "XML.hasComplexContent"));
  });
  method(P, "copy", function () {
    return wrap(copyOf(own(this, "XML.copy"), null));
  });
  method(P, "contains", function (value) {
    var v = nodesOf(value);
    return (
      !!v &&
      v.length === 1 &&
      xmlString(v[0], 0) === xmlString(own(this, "XML.contains"), 0)
    );
  });
  method(P, "appendChild", function (child) {
    var n = own(this, "XML.appendChild");
    var add = nodesOf(child) || [toNode(child)];
    for (var i = 0; i < add.length; i++) {
      var c = add[i].p ? copyOf(add[i], n) : add[i];
      c.p = n;
      n.c.push(c);
    }
    return this;
  });
  // XPath from this element (the engine's subset); `/` is its root.
  method(P, "xpath", function (expression) {
    var n = own(this, "XML.xpath");
    if (n.k !== "element") return list([]);
    var top = root(n);
    var hits = X.xpath(tree(top), String(expression), pathTo(n));
    var out = [];
    for (var i = 0; i < hits.length; i++) {
      var e = at(top, hits[i][1]);
      out.push(
        hits[i][0] === "element"
          ? e
          : hits[i][0] === "attribute"
            ? e.a[hits[i][2]]
            : e.c[hits[i][2]],
      );
    }
    return list(out);
  });

  // ---- XMLList ------------------------------------------------------------
  var L = XMLList.prototype;
  function each(self, cls, fn) {
    var nodes = own(self, cls);
    var out = [];
    for (var i = 0; i < nodes.length; i++)
      out = out.concat(nodesOf(fn.call(wrap(nodes[i]))));
    return list(out);
  }
  function listSimple(nodes) {
    if (nodes.length === 1) return simple(nodes[0]);
    for (var i = 0; i < nodes.length; i++)
      if (nodes[i].k === "element") return false;
    return true;
  }
  method(L, "length", function () {
    return own(this, "XMLList.length").length;
  });
  method(L, "toXMLString", function () {
    var nodes = own(this, "XMLList.toXMLString");
    var parts = [];
    for (var i = 0; i < nodes.length; i++) parts.push(xmlString(nodes[i], 0));
    return parts.join("\n");
  });
  method(L, "toString", function () {
    var nodes = own(this, "XMLList.toString");
    if (!listSimple(nodes)) return this.toXMLString();
    var s = "";
    for (var i = 0; i < nodes.length; i++) s += stringOf(nodes[i]);
    return s;
  });
  method(L, "hasSimpleContent", function () {
    return listSimple(own(this, "XMLList.hasSimpleContent"));
  });
  method(L, "hasComplexContent", function () {
    var nodes = own(this, "XMLList.hasComplexContent");
    return nodes.length === 1
      ? !simple(nodes[0])
      : !listSimple(nodes) && nodes.length > 0;
  });
  method(L, "copy", function () {
    var nodes = own(this, "XMLList.copy");
    var out = [];
    for (var i = 0; i < nodes.length; i++) out.push(copyOf(nodes[i], null));
    return list(out);
  });
  method(L, "parent", function () {
    var nodes = own(this, "XMLList.parent");
    if (nodes.length === 0) return undefined;
    for (var i = 1; i < nodes.length; i++)
      if (nodes[i].p !== nodes[0].p) return undefined;
    return nodes[0].p ? wrap(nodes[0].p) : null;
  });
  var mapped = [
    "children",
    "child",
    "elements",
    "text",
    "attribute",
    "attributes",
    "descendants",
    "xpath",
  ];
  for (var m = 0; m < mapped.length; m++) {
    (function (name) {
      method(L, name, function () {
        var args = arguments;
        return each(this, "XMLList." + name, function () {
          return P[name].apply(this, args);
        });
      });
    })(mapped[m]);
  }
  var single = [
    "nodeKind",
    "name",
    "localName",
    "childIndex",
    "appendChild",
    "contains",
  ];
  for (var s = 0; s < single.length; s++) {
    (function (name) {
      method(L, name, function () {
        var nodes = own(this, "XMLList." + name);
        if (nodes.length !== 1)
          X.unsupported("XMLList." + name, "a list of other than one item");
        return P[name].apply(wrap(nodes[0]), arguments);
      });
    })(single[s]);
  }
  method(L, Symbol.iterator, function () {
    var nodes = own(this, "XMLList.iterator");
    var i = 0;
    return {
      next: function () {
        return i < nodes.length
          ? { value: wrap(nodes[i++]), done: false }
          : { value: undefined, done: true };
      },
    };
  });

  // ---- settings -----------------------------------------------------------
  function setting(name, check) {
    Object.defineProperty(XML, name, {
      get: function () {
        return settings[name];
      },
      set: function (v) {
        settings[name] = check(v);
      },
      enumerable: false,
      configurable: true,
    });
  }
  function always(name) {
    return function (v) {
      if (!v)
        X.unsupported(
          "XML." + name,
          "comments and processing instructions are not kept",
        );
      return true;
    };
  }
  setting("ignoreComments", always("ignoreComments"));
  setting(
    "ignoreProcessingInstructions",
    always("ignoreProcessingInstructions"),
  );
  setting("ignoreWhitespace", Boolean);
  setting("prettyPrinting", Boolean);
  setting("prettyIndent", function (v) {
    return Number(v);
  });
  method(XML, "settings", function () {
    var o = {};
    for (var k in settings) o[k] = settings[k];
    return o;
  });
  method(XML, "setSettings", function (o) {
    var d = XML.defaultSettings();
    o = o || d;
    for (var k in d) if (k in o) XML[k] = o[k];
  });
  method(XML, "defaultSettings", function () {
    return {
      ignoreComments: true,
      ignoreProcessingInstructions: true,
      ignoreWhitespace: true,
      prettyPrinting: true,
      prettyIndent: 2,
    };
  });

  global.XML = XML;
  global.XMLList = XMLList;
  global.QName = QName;
});
