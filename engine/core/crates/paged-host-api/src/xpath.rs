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

//! Engine ADR 1358 — XPath over the XML structure, the subset scripts use.
//!
//! Paths absolute (`/`, `//`) and relative, steps `.`, `..`, `*`, a name,
//! `@name`, `@*` and `text()`, each with predicates: a position (`[2]`),
//! `[last()]`, and conditions on an attribute (`[@a]`, `[@a='v']`), a child
//! element's text (`[name='v']`, `[name]`), the text (`[text()='v']`) or
//! the node itself (`[.='v']`), with `=`, `!=`, `and`, `or` and
//! parentheses. Paths join with `|`. Anything else (axes, other functions,
//! arithmetic, other comparisons, variables) is refused, naming what. The
//! answer is in document order: elements, attributes with their values,
//! texts with their element.

use std::collections::HashMap;

use crate::XPathHit;
use paged_canvas::xml_view::{XmlNode, XmlPart};

/// Evaluate `expression` from the element `context` (the document when
/// `None`) over the tree under `root`.
pub fn evaluate(
    root: &XmlNode,
    expression: &str,
    context: Option<&str>,
) -> Result<Vec<XPathHit>, String> {
    let paths = Parser::new(expression)?.union()?;
    let tree = Tree::new(root);
    let start = match context {
        Some(id) => N::El(
            root.find(id)
                .ok_or_else(|| format!("there is no XML element {id:?}"))?,
        ),
        None => N::Doc,
    };
    let mut hits: Vec<N> = Vec::new();
    for path in &paths {
        hits.extend(tree.path(path, start.clone()));
    }
    hits.sort_by_key(|n| tree.order(n));
    hits.dedup_by(|a, b| tree.order(a) == tree.order(b));
    Ok(hits.into_iter().filter_map(|n| n.hit()).collect())
}

/// What [`evaluate_tree`] selected: a node of the tree by its path, the
/// index of each part from the root element down.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TreeHit {
    Element(Vec<usize>),
    /// The element's attribute, by its index.
    Attribute(Vec<usize>, usize),
    /// The element's text part, by its index.
    Text(Vec<usize>, usize),
}

/// Engine ADR 1371 — the same subset over a tree [`crate::xml_read::parse`]
/// read rather than a document's structure (an ExtendScript `XML` object's
/// `xpath`), from the element at path `context`; `/` is the tree's root.
pub fn evaluate_tree(
    root: &crate::xml_read::Element,
    expression: &str,
    context: &[usize],
) -> Result<Vec<TreeHit>, String> {
    fn node(e: &crate::xml_read::Element, id: String) -> XmlNode {
        let parts = e
            .parts
            .iter()
            .enumerate()
            .map(|(i, p)| match p {
                crate::xml_read::Part::Text(t) => XmlPart::Text(t.clone()),
                crate::xml_read::Part::Element(c) => XmlPart::Element(node(c, format!("{id}.{i}"))),
            })
            .collect();
        XmlNode {
            id,
            tag: e.name.clone(),
            attributes: e.attributes.clone(),
            placed: paged_canvas::xml_view::Placed::None,
            parts,
        }
    }
    let path_of = |id: &str| -> Vec<usize> {
        id.split('.')
            .skip(1)
            .filter_map(|i| i.parse().ok())
            .collect()
    };
    let tree_root = node(root, "r".to_string());
    let paths = Parser::new(expression)?.union()?;
    let tree = Tree::new(&tree_root);
    let at: String = std::iter::once("r".to_string())
        .chain(context.iter().map(usize::to_string))
        .collect::<Vec<_>>()
        .join(".");
    let start = N::El(
        tree_root
            .find(&at)
            .ok_or_else(|| format!("there is no element at {context:?}"))?,
    );
    let mut hits: Vec<N> = Vec::new();
    for path in &paths {
        hits.extend(tree.path(path, start.clone()));
    }
    hits.sort_by_key(|n| tree.order(n));
    hits.dedup_by(|a, b| tree.order(a) == tree.order(b));
    Ok(hits
        .into_iter()
        .filter_map(|n| match n {
            N::Doc => None,
            N::El(e) => Some(TreeHit::Element(path_of(&e.id))),
            N::Attr(e, i) => Some(TreeHit::Attribute(path_of(&e.id), i)),
            N::Text(e, i) => Some(TreeHit::Text(path_of(&e.id), i)),
        })
        .collect())
}

/// Whether `expression` is in the subset: its error when it is not.
pub fn check(expression: &str) -> Result<(), String> {
    Parser::new(expression)?.union().map(|_| ())
}

// ---- syntax ---------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Slash,
    DoubleSlash,
    Dot,
    DotDot,
    At,
    Star,
    LBracket,
    RBracket,
    LParen,
    RParen,
    Pipe,
    Eq,
    NotEq,
    Name(String),
    Literal(String),
    Number(f64),
}

#[derive(Debug, Clone)]
struct Path {
    absolute: bool,
    steps: Vec<Step>,
}

#[derive(Debug, Clone)]
struct Step {
    /// After `//`: the step applies to every descendant-or-self.
    descendant: bool,
    test: Test,
    predicates: Vec<Pred>,
}

#[derive(Debug, Clone)]
enum Test {
    Itself,
    Parent,
    Name(String),
    AnyElement,
    Attribute(String),
    AnyAttribute,
    Text,
}

#[derive(Debug, Clone)]
enum Pred {
    Position(usize),
    Last,
    Cond(Cond),
}

#[derive(Debug, Clone)]
enum Cond {
    Or(Box<Cond>, Box<Cond>),
    And(Box<Cond>, Box<Cond>),
    Exists(Operand),
    Compare(Operand, String, bool),
}

#[derive(Debug, Clone)]
enum Operand {
    Attribute(String),
    Child(String),
    Text,
    Itself,
}

struct Parser {
    expression: String,
    toks: Vec<(Tok, usize)>,
    at: usize,
}

fn refuse(expression: &str, what: &str) -> String {
    format!("XPath {expression:?}: {what} is not supported (engine ADR 1358 lists the subset)")
}

impl Parser {
    fn new(expression: &str) -> Result<Parser, String> {
        let mut toks = Vec::new();
        let chars: Vec<char> = expression.chars().collect();
        let mut i = 0;
        let name_start = |c: char| c.is_alphabetic() || c == '_';
        let name_char = |c: char| c.is_alphanumeric() || matches!(c, '_' | '-' | '.');
        while i < chars.len() {
            let c = chars[i];
            let pos = i;
            let next = chars.get(i + 1).copied();
            let tok = match c {
                c if c.is_whitespace() => {
                    i += 1;
                    continue;
                }
                '/' if next == Some('/') => {
                    i += 1;
                    Tok::DoubleSlash
                }
                '/' => Tok::Slash,
                '.' if next == Some('.') => {
                    i += 1;
                    Tok::DotDot
                }
                '.' if !next.is_some_and(|n| n.is_ascii_digit()) => Tok::Dot,
                '@' => Tok::At,
                '*' => Tok::Star,
                '[' => Tok::LBracket,
                ']' => Tok::RBracket,
                '(' => Tok::LParen,
                ')' => Tok::RParen,
                '|' => Tok::Pipe,
                '=' => Tok::Eq,
                '!' if next == Some('=') => {
                    i += 1;
                    Tok::NotEq
                }
                '\'' | '"' => {
                    let end = chars[i + 1..]
                        .iter()
                        .position(|&d| d == c)
                        .ok_or_else(|| format!("XPath {expression:?}: a string is not closed"))?;
                    let s: String = chars[i + 1..i + 1 + end].iter().collect();
                    i += end + 1;
                    Tok::Literal(s)
                }
                c if c.is_ascii_digit() || c == '.' => {
                    let len = chars[i..]
                        .iter()
                        .take_while(|d| d.is_ascii_digit() || **d == '.')
                        .count();
                    let s: String = chars[i..i + len].iter().collect();
                    i += len - 1;
                    Tok::Number(
                        s.parse()
                            .map_err(|_| format!("XPath {expression:?}: {s:?} is not a number"))?,
                    )
                }
                c if name_start(c) => {
                    let len = chars[i..].iter().take_while(|d| name_char(**d)).count();
                    let s: String = chars[i..i + len].iter().collect();
                    i += len - 1;
                    if chars.get(i + 1) == Some(&':') {
                        return Err(if chars.get(i + 2) == Some(&':') {
                            refuse(expression, &format!("the axis {s}::"))
                        } else {
                            refuse(expression, &format!("the prefixed name {s}:"))
                        });
                    }
                    Tok::Name(s)
                }
                other => return Err(refuse(expression, &format!("{other:?}"))),
            };
            toks.push((tok, pos));
            i += 1;
        }
        if toks.is_empty() {
            return Err("XPath: the expression is empty".into());
        }
        Ok(Parser {
            expression: expression.to_string(),
            toks,
            at: 0,
        })
    }

    fn peek(&self) -> Option<&Tok> {
        self.toks.get(self.at).map(|(t, _)| t)
    }

    fn peek_at(&self, n: usize) -> Option<&Tok> {
        self.toks.get(self.at + n).map(|(t, _)| t)
    }

    fn eat(&mut self, tok: &Tok) -> bool {
        if self.peek() == Some(tok) {
            self.at += 1;
            true
        } else {
            false
        }
    }

    fn expect(&mut self, tok: &Tok, what: &str) -> Result<(), String> {
        if self.eat(tok) {
            Ok(())
        } else {
            Err(self.unexpected(what))
        }
    }

    fn unexpected(&self, wanted: &str) -> String {
        match self.toks.get(self.at) {
            Some((t, pos)) => format!(
                "XPath {:?}: {wanted} expected at {} (found {t:?})",
                self.expression,
                pos + 1
            ),
            None => format!("XPath {:?}: {wanted} expected at the end", self.expression),
        }
    }

    fn union(mut self) -> Result<Vec<Path>, String> {
        let mut paths = vec![self.path()?];
        while self.eat(&Tok::Pipe) {
            paths.push(self.path()?);
        }
        if self.peek().is_some() {
            return Err(match self.peek() {
                Some(Tok::Eq | Tok::NotEq) => {
                    refuse(&self.expression, "a comparison outside a predicate")
                }
                _ => self.unexpected("the end"),
            });
        }
        Ok(paths)
    }

    fn path(&mut self) -> Result<Path, String> {
        let mut path = Path {
            absolute: false,
            steps: Vec::new(),
        };
        let mut descendant = false;
        match self.peek() {
            Some(Tok::Slash) => {
                self.at += 1;
                path.absolute = true;
                if matches!(self.peek(), None | Some(Tok::Pipe)) {
                    return Ok(path);
                }
            }
            Some(Tok::DoubleSlash) => {
                self.at += 1;
                path.absolute = true;
                descendant = true;
            }
            _ => {}
        }
        loop {
            path.steps.push(self.step(descendant)?);
            descendant = match self.peek() {
                Some(Tok::Slash) => false,
                Some(Tok::DoubleSlash) => true,
                _ => break,
            };
            self.at += 1;
        }
        Ok(path)
    }

    fn step(&mut self, descendant: bool) -> Result<Step, String> {
        let test = match self.peek().cloned() {
            Some(Tok::Dot) => {
                self.at += 1;
                Test::Itself
            }
            Some(Tok::DotDot) => {
                self.at += 1;
                Test::Parent
            }
            Some(Tok::Star) => {
                self.at += 1;
                Test::AnyElement
            }
            Some(Tok::At) => {
                self.at += 1;
                match self.peek().cloned() {
                    Some(Tok::Star) => {
                        self.at += 1;
                        Test::AnyAttribute
                    }
                    Some(Tok::Name(n)) => {
                        self.at += 1;
                        Test::Attribute(n)
                    }
                    _ => return Err(self.unexpected("an attribute name")),
                }
            }
            Some(Tok::Name(n)) => {
                self.at += 1;
                if self.eat(&Tok::LParen) {
                    if n != "text" {
                        return Err(refuse(&self.expression, &format!("the function {n}()")));
                    }
                    self.expect(&Tok::RParen, "')'")?;
                    Test::Text
                } else {
                    Test::Name(n)
                }
            }
            _ => return Err(self.unexpected("a step")),
        };
        let mut predicates = Vec::new();
        while self.eat(&Tok::LBracket) {
            predicates.push(self.predicate()?);
            self.expect(&Tok::RBracket, "']'")?;
        }
        Ok(Step {
            descendant,
            test,
            predicates,
        })
    }

    fn predicate(&mut self) -> Result<Pred, String> {
        match (self.peek().cloned(), self.peek_at(1)) {
            (Some(Tok::Number(n)), Some(Tok::RBracket)) => {
                self.at += 1;
                if n < 1.0 || n.fract() != 0.0 {
                    return Err(refuse(&self.expression, &format!("the position {n}")));
                }
                Ok(Pred::Position(n as usize))
            }
            (Some(Tok::Name(n)), Some(Tok::LParen)) if n == "last" => {
                self.at += 2;
                self.expect(&Tok::RParen, "')'")?;
                if self.peek() != Some(&Tok::RBracket) {
                    return Err(refuse(&self.expression, "arithmetic on last()"));
                }
                Ok(Pred::Last)
            }
            _ => Ok(Pred::Cond(self.or()?)),
        }
    }

    fn or(&mut self) -> Result<Cond, String> {
        let mut left = self.and()?;
        while matches!(self.peek(), Some(Tok::Name(n)) if n == "or") {
            self.at += 1;
            left = Cond::Or(Box::new(left), Box::new(self.and()?));
        }
        Ok(left)
    }

    fn and(&mut self) -> Result<Cond, String> {
        let mut left = self.compare()?;
        while matches!(self.peek(), Some(Tok::Name(n)) if n == "and") {
            self.at += 1;
            left = Cond::And(Box::new(left), Box::new(self.compare()?));
        }
        Ok(left)
    }

    fn compare(&mut self) -> Result<Cond, String> {
        if self.eat(&Tok::LParen) {
            let inner = self.or()?;
            self.expect(&Tok::RParen, "')'")?;
            return Ok(inner);
        }
        let operand = match self.peek().cloned() {
            Some(Tok::At) => {
                self.at += 1;
                match self.peek().cloned() {
                    Some(Tok::Name(n)) => {
                        self.at += 1;
                        Operand::Attribute(n)
                    }
                    _ => return Err(self.unexpected("an attribute name")),
                }
            }
            Some(Tok::Dot) => {
                self.at += 1;
                Operand::Itself
            }
            Some(Tok::Name(n)) => {
                self.at += 1;
                if self.eat(&Tok::LParen) {
                    if n != "text" {
                        return Err(refuse(&self.expression, &format!("the function {n}()")));
                    }
                    self.expect(&Tok::RParen, "')'")?;
                    Operand::Text
                } else {
                    if matches!(
                        self.peek(),
                        Some(Tok::Slash | Tok::DoubleSlash | Tok::LBracket)
                    ) {
                        return Err(refuse(&self.expression, "a path inside a predicate"));
                    }
                    Operand::Child(n)
                }
            }
            Some(Tok::Number(_) | Tok::Literal(_)) => {
                return Err(refuse(
                    &self.expression,
                    "a value on the left of a comparison",
                ));
            }
            _ => return Err(self.unexpected("a condition")),
        };
        let negated = match self.peek() {
            Some(Tok::Eq) => false,
            Some(Tok::NotEq) => true,
            _ => return Ok(Cond::Exists(operand)),
        };
        self.at += 1;
        let value = match self.peek().cloned() {
            Some(Tok::Literal(s)) => s,
            Some(Tok::Number(n)) => {
                if n.fract() == 0.0 {
                    format!("{}", n as i64)
                } else {
                    n.to_string()
                }
            }
            _ => {
                return Err(refuse(
                    &self.expression,
                    "a comparison with anything but a value",
                ))
            }
        };
        self.at += 1;
        Ok(Cond::Compare(operand, value, negated))
    }
}

// ---- evaluation -----------------------------------------------------------

#[derive(Debug, Clone)]
enum N<'a> {
    Doc,
    El(&'a XmlNode),
    Attr(&'a XmlNode, usize),
    Text(&'a XmlNode, usize),
}

impl N<'_> {
    fn hit(&self) -> Option<XPathHit> {
        match self {
            N::Doc => None,
            N::El(e) => Some(XPathHit::element(&e.id)),
            N::Attr(e, i) => {
                let (k, v) = &e.attributes[*i];
                Some(XPathHit {
                    attribute: Some(k.clone()),
                    value: Some(v.clone()),
                    ..XPathHit::element(&e.id)
                })
            }
            N::Text(e, i) => match &e.parts[*i] {
                XmlPart::Text(t) => Some(XPathHit {
                    text: Some(t.clone()),
                    ..XPathHit::element(&e.id)
                }),
                XmlPart::Element(_) => None,
            },
        }
    }
}

struct Tree<'a> {
    root: &'a XmlNode,
    parent: HashMap<&'a str, &'a XmlNode>,
    index: HashMap<&'a str, usize>,
}

impl<'a> Tree<'a> {
    fn new(root: &'a XmlNode) -> Tree<'a> {
        let mut parent = HashMap::new();
        let mut index = HashMap::new();
        for (i, n) in root.walk().into_iter().enumerate() {
            index.insert(n.id.as_str(), i);
            for c in n.children() {
                parent.insert(c.id.as_str(), n);
            }
        }
        Tree {
            root,
            parent,
            index,
        }
    }

    /// Where a node stands in document order.
    fn order(&self, n: &N) -> (i64, usize) {
        let at = |e: &XmlNode| self.index.get(e.id.as_str()).copied().unwrap_or(0) as i64;
        match n {
            N::Doc => (-1, 0),
            N::El(e) => (at(e), 0),
            N::Attr(e, i) => (at(e), 1 + i),
            N::Text(e, i) => (at(e), 1_000_000 + i),
        }
    }

    fn path(&self, path: &Path, start: N<'a>) -> Vec<N<'a>> {
        let mut set = vec![if path.absolute { N::Doc } else { start }];
        for step in &path.steps {
            let mut next = Vec::new();
            for c in &set {
                let contexts = if step.descendant {
                    self.descendants_or_self(c)
                } else {
                    vec![c.clone()]
                };
                for ctx in contexts {
                    let found = self.axis(&ctx, &step.test);
                    next.extend(self.filter(found, &step.predicates));
                }
            }
            next.sort_by_key(|n| self.order(n));
            next.dedup_by(|a, b| self.order(a) == self.order(b));
            set = next;
        }
        set
    }

    fn descendants_or_self(&self, n: &N<'a>) -> Vec<N<'a>> {
        match n {
            N::Doc => std::iter::once(N::Doc)
                .chain(self.root.walk().into_iter().map(N::El))
                .collect(),
            N::El(e) => e.walk().into_iter().map(N::El).collect(),
            other => vec![other.clone()],
        }
    }

    fn axis(&self, n: &N<'a>, test: &Test) -> Vec<N<'a>> {
        let elements = |n: &N<'a>| -> Vec<&'a XmlNode> {
            match n {
                N::Doc => vec![self.root],
                N::El(e) => e.children().collect(),
                _ => Vec::new(),
            }
        };
        match test {
            Test::Itself => vec![n.clone()],
            Test::Parent => match n {
                N::Doc => Vec::new(),
                N::El(e) => match self.parent.get(e.id.as_str()) {
                    Some(p) => vec![N::El(p)],
                    None => vec![N::Doc],
                },
                N::Attr(e, _) | N::Text(e, _) => vec![N::El(e)],
            },
            Test::Name(name) => elements(n)
                .into_iter()
                .filter(|e| e.tag == *name)
                .map(N::El)
                .collect(),
            Test::AnyElement => elements(n).into_iter().map(N::El).collect(),
            Test::Attribute(name) => match n {
                N::El(e) => e
                    .attributes
                    .iter()
                    .position(|(k, _)| k == name)
                    .map(|i| N::Attr(e, i))
                    .into_iter()
                    .collect(),
                _ => Vec::new(),
            },
            Test::AnyAttribute => match n {
                N::El(e) => (0..e.attributes.len()).map(|i| N::Attr(e, i)).collect(),
                _ => Vec::new(),
            },
            Test::Text => match n {
                N::El(e) => e
                    .parts
                    .iter()
                    .enumerate()
                    .filter(|(_, p)| matches!(p, XmlPart::Text(_)))
                    .map(|(i, _)| N::Text(e, i))
                    .collect(),
                _ => Vec::new(),
            },
        }
    }

    fn filter(&self, mut set: Vec<N<'a>>, predicates: &[Pred]) -> Vec<N<'a>> {
        for p in predicates {
            set = match p {
                Pred::Position(k) => set.into_iter().nth(k - 1).into_iter().collect(),
                Pred::Last => set.pop().into_iter().collect(),
                Pred::Cond(c) => set.into_iter().filter(|n| self.holds(n, c)).collect(),
            };
        }
        set
    }

    fn holds(&self, n: &N<'a>, c: &Cond) -> bool {
        match c {
            Cond::Or(a, b) => self.holds(n, a) || self.holds(n, b),
            Cond::And(a, b) => self.holds(n, a) && self.holds(n, b),
            Cond::Exists(op) => !self.values(n, op).is_empty(),
            Cond::Compare(op, value, negated) => {
                self.values(n, op).iter().any(|v| (v == value) != *negated)
            }
        }
    }

    /// The string values an operand reads at `n`.
    fn values(&self, n: &N<'a>, op: &Operand) -> Vec<String> {
        match (n, op) {
            (N::El(e), Operand::Attribute(name)) => {
                e.attribute(name).map(str::to_string).into_iter().collect()
            }
            (N::El(e), Operand::Child(name)) => e
                .children()
                .filter(|c| c.tag == *name)
                .map(|c| c.text())
                .collect(),
            (N::El(e), Operand::Text) => e
                .parts
                .iter()
                .filter_map(|p| match p {
                    XmlPart::Text(t) => Some(t.clone()),
                    XmlPart::Element(_) => None,
                })
                .collect(),
            (N::El(e), Operand::Itself) => vec![e.text()],
            (N::Attr(e, i), Operand::Itself) => vec![e.attributes[*i].1.clone()],
            (N::Text(e, i), Operand::Itself) => match &e.parts[*i] {
                XmlPart::Text(t) => vec![t.clone()],
                XmlPart::Element(_) => Vec::new(),
            },
            (N::Doc, Operand::Itself) => vec![self.root.text()],
            (N::Doc, Operand::Child(name)) if self.root.tag == *name => vec![self.root.text()],
            _ => Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn el(id: &str, tag: &str, attrs: &[(&str, &str)], parts: Vec<XmlPart>) -> XmlNode {
        let mut n = XmlNode::new(tag);
        n.id = id.into();
        n.attributes = attrs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        n.parts = parts;
        n
    }

    fn text(t: &str) -> XmlPart {
        XmlPart::Text(t.into())
    }

    fn item(id: &str, sku: &str, name: &str) -> XmlPart {
        XmlPart::Element(el(
            id,
            "item",
            &[("sku", sku)],
            vec![XmlPart::Element(el(
                &format!("{id}n"),
                "name",
                &[],
                vec![text(name)],
            ))],
        ))
    }

    fn catalog() -> XmlNode {
        el(
            "r",
            "Root",
            &[],
            vec![XmlPart::Element(el(
                "c",
                "catalog",
                &[("year", "2026")],
                vec![
                    item("i1", "A1", "Chair"),
                    text("\n"),
                    item("i2", "B2", "Table"),
                    item("i3", "C3", "Lamp"),
                ],
            ))],
        )
    }

    fn ids(expr: &str, context: Option<&str>) -> Vec<String> {
        evaluate(&catalog(), expr, context)
            .unwrap()
            .into_iter()
            .map(|h| match (h.attribute, h.value, h.text) {
                (Some(_), Some(v), _) => format!("@{v}"),
                (_, _, Some(t)) => format!("{}#{t:?}", h.element),
                _ => h.element,
            })
            .collect()
    }

    #[test]
    fn paths_select_in_document_order() {
        assert_eq!(ids("/Root/catalog/item", None), ["i1", "i2", "i3"]);
        assert_eq!(ids("//item[2]", None), ["i2"]);
        assert_eq!(ids("//item[last()]", None), ["i3"]);
        assert_eq!(ids("//item[@sku='B2']", None), ["i2"]);
        assert_eq!(ids("//item[name='Lamp'] | //item[1]", None), ["i1", "i3"]);
        assert_eq!(
            ids("//item[@sku='A1' or name='Lamp']/name", None),
            ["i1n", "i3n"]
        );
        assert_eq!(ids("//item[@sku and name!='Chair']", None), ["i2", "i3"]);
        assert_eq!(ids("//catalog/*[2]", None), ["i2"]);
        assert_eq!(ids("//@sku", None), ["@A1", "@B2", "@C3"]);
        assert_eq!(ids("/Root/catalog/@*", None), ["@2026"]);
        assert_eq!(ids("//item[1]/name/text()", None), ["i1n#\"Chair\""]);
        assert_eq!(ids("//name[text()='Table']/..", None), ["i2"]);
        assert_eq!(ids("/", None), Vec::<String>::new());
        assert_eq!(ids("/Root/..", None), Vec::<String>::new());
    }

    #[test]
    fn relative_paths_start_at_the_context() {
        assert_eq!(ids("item[2]/name", Some("c")), ["i2n"]);
        assert_eq!(ids(".", Some("i3")), ["i3"]);
        assert_eq!(ids("..", Some("i3")), ["c"]);
        assert_eq!(ids("/Root/catalog/item[1]", Some("i3")), ["i1"]);
    }

    #[test]
    fn what_is_outside_the_subset_is_refused() {
        for (expr, what) in [
            ("count(//item)", "count()"),
            ("//item[position()=1]", "position()"),
            ("//item[@sku > 1]", "'>'"),
            ("child::item", "axis"),
            ("//item[1+1]", "'+'"),
            ("//item[@sku < 'B']", "'<'"),
            ("$v", "'$'"),
            ("//item[name/first='x']", "path inside a predicate"),
        ] {
            let err = evaluate(&catalog(), expr, None).unwrap_err();
            assert!(
                err.contains(what) && err.contains("not supported"),
                "{expr}: {err}"
            );
        }
        let err = evaluate(&catalog(), "//item[", None).unwrap_err();
        assert!(err.contains("expected"), "{err}");
    }

    #[test]
    fn a_tree_read_from_text_answers_by_path() {
        let root =
            crate::xml_read::parse(r#"<q><d><f value="a"/>t<f value="b"/></d></q>"#, true).unwrap();
        let tree = |expr: &str, at: &[usize]| evaluate_tree(&root, expr, at).unwrap();
        assert_eq!(
            tree("/q/d/f/@value", &[0]),
            vec![
                TreeHit::Attribute(vec![0, 0], 0),
                TreeHit::Attribute(vec![0, 2], 0)
            ]
        );
        assert_eq!(tree("f[2]", &[0]), vec![TreeHit::Element(vec![0, 2])]);
        assert_eq!(tree("d/text()", &[]), vec![TreeHit::Text(vec![0], 1)]);
        assert_eq!(tree("/q", &[0, 0]), vec![TreeHit::Element(vec![])]);
        assert!(evaluate_tree(&root, "d", &[5]).is_err());
    }
}
