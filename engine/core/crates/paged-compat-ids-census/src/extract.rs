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

//! The member uses of a parsed script: a `boa_ast` visitor over the tree
//! Boa's parser (with Annex B, as the runtime parses) builds.

use std::ops::ControlFlow;

use boa_ast::declaration::ImportDeclaration;
use boa_ast::expression::access::{PropertyAccess, PropertyAccessField, SimplePropertyAccess};
use boa_ast::expression::literal::LiteralKind;
use boa_ast::expression::operator::assign::{AssignOp, AssignTarget};
use boa_ast::expression::operator::update::UpdateTarget;
use boa_ast::expression::operator::{Assign, Update};
use boa_ast::expression::{
    Call, Expression, Identifier, Optional, OptionalOperationKind, Parenthesized,
};
use boa_ast::scope::Scope;
use boa_ast::visitor::{VisitWith, Visitor};
use boa_interner::{Interner, Sym};
use boa_parser::{Parser, Source};

use crate::usage::{Feature, Usage};

/// Parses `source` and collects its uses, or returns the parser's message
/// for the script reading. A source that is not a script is tried as a
/// module (UXP plugin code), then as the body of an async function, which is
/// how UXP runs a script file (top-level `await` and `return`).
pub fn parse(source: &str) -> Result<Usage, String> {
    let walk = |interner: &Interner, node: &dyn Fn(&mut Collector<'_>)| {
        let mut v = Collector {
            interner,
            usage: Usage::default(),
            bag: false,
        };
        node(&mut v);
        v.usage
    };
    let mut interner = Interner::default();
    let first = match Parser::new(Source::from_bytes(source))
        .parse_script(&Scope::new_global(), &mut interner)
    {
        Ok(script) => {
            return Ok(walk(&interner, &|v| {
                let _ = script.visit_with(v);
            }))
        }
        Err(e) => e.to_string(),
    };
    let mut interner = Interner::default();
    if let Ok(module) =
        Parser::new(Source::from_bytes(source)).parse_module(&Scope::new_global(), &mut interner)
    {
        return Ok(walk(&interner, &|v| {
            let _ = module.visit_with(v);
        }));
    }
    let wrapped = format!("(async function () {{\n{source}\n}});");
    let mut interner = Interner::default();
    if let Ok(script) =
        Parser::new(Source::from_bytes(&wrapped)).parse_script(&Scope::new_global(), &mut interner)
    {
        return Ok(walk(&interner, &|v| {
            let _ = script.visit_with(v);
        }));
    }
    Err(first)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Use {
    Get,
    Set,
    GetSet,
    Call,
}

struct Collector<'i> {
    interner: &'i Interner,
    usage: Usage,
    /// The object literal visited next is a property bag (a call's
    /// argument, a `properties` value): its keys are the object model's.
    bag: bool,
}

/// A function expression of any kind.
fn is_function(e: &Expression) -> bool {
    matches!(
        strip(e),
        Expression::FunctionExpression(_)
            | Expression::ArrowFunction(_)
            | Expression::AsyncArrowFunction(_)
            | Expression::AsyncFunctionExpression(_)
            | Expression::GeneratorExpression(_)
            | Expression::AsyncGeneratorExpression(_)
    )
}

impl Collector<'_> {
    fn text(&self, sym: Sym) -> String {
        self.interner.resolve_expect(sym).to_string()
    }

    fn record(&mut self, name: String, how: Use) {
        match how {
            Use::Get => {
                self.usage.get.insert(name);
            }
            Use::Set => {
                self.usage.set.insert(name);
            }
            Use::GetSet => {
                self.usage.get.insert(name.clone());
                self.usage.set.insert(name);
            }
            Use::Call => {
                self.usage.call.insert(name);
            }
        }
    }

    /// The member name of a field: an identifier after a dot, or a string
    /// literal in brackets.
    fn field_name(&self, field: &PropertyAccessField) -> Option<String> {
        match field {
            PropertyAccessField::Const(id) => Some(self.text(id.sym())),
            PropertyAccessField::Expr(e) => match strip(e) {
                Expression::Literal(l) => match l.kind() {
                    LiteralKind::String(s) => Some(self.text(*s)),
                    _ => None,
                },
                _ => None,
            },
        }
    }

    /// Records one access with the given use and visits its parts, without
    /// counting the access itself as a read.
    fn access(&mut self, a: &SimplePropertyAccess, how: Use) -> ControlFlow<()> {
        if let Some(name) = self.field_name(a.field()) {
            if let Expression::Identifier(t) = strip(a.target()) {
                if self.text(t.sym()) == "app" {
                    match name.as_str() {
                        "activeDocument" => self.usage.flags.insert(Feature::ActiveDocument),
                        "selection" => self.usage.flags.insert(Feature::Selection),
                        "scriptArgs" => self.usage.flags.insert(Feature::ScriptArgs),
                        _ => false,
                    };
                }
            }
            self.record(name, how);
        }
        self.visit_expression(a.target())?;
        if let PropertyAccessField::Expr(e) = a.field() {
            self.visit_expression(e)?;
        }
        ControlFlow::Continue(())
    }
}

/// An expression without the parentheses around it.
fn strip(e: &Expression) -> &Expression {
    match e {
        Expression::Parenthesized(p) => strip(Parenthesized::expression(p)),
        e => e,
    }
}

impl<'ast> Visitor<'ast> for Collector<'_> {
    type BreakTy = ();

    fn visit_simple_property_access(
        &mut self,
        node: &'ast SimplePropertyAccess,
    ) -> ControlFlow<Self::BreakTy> {
        self.access(node, Use::Get)
    }

    fn visit_call(&mut self, node: &'ast Call) -> ControlFlow<Self::BreakTy> {
        match strip(node.function()) {
            Expression::PropertyAccess(PropertyAccess::Simple(a)) => {
                if self.field_name(a.field()).as_deref() == Some("doScript")
                    && node.args().len() >= 2
                {
                    self.usage.flags.insert(Feature::DoScriptLanguage);
                }
                self.access(a, Use::Call)?;
            }
            Expression::Identifier(id) => {
                if self.text(id.sym()) == "require" {
                    if let Some(Expression::Literal(l)) = node.args().first().map(strip) {
                        if let LiteralKind::String(s) = l.kind() {
                            if matches!(self.text(*s).as_str(), "indesign" | "uxp") {
                                self.usage.flags.insert(Feature::Uxp);
                            }
                        }
                    }
                }
                self.visit_identifier(id)?;
            }
            other => self.visit_expression(other)?,
        }
        for arg in node.args() {
            self.bag = matches!(strip(arg), Expression::ObjectLiteral(_));
            self.visit_expression(arg)?;
            self.bag = false;
        }
        ControlFlow::Continue(())
    }

    fn visit_object_literal(
        &mut self,
        node: &'ast boa_ast::expression::literal::ObjectLiteral,
    ) -> ControlFlow<Self::BreakTy> {
        use boa_ast::expression::literal::PropertyDefinition as P;
        use boa_ast::property::PropertyName;
        let bag = std::mem::take(&mut self.bag);
        for p in node.properties() {
            let (name, function) = match p {
                P::Property(PropertyName::Literal(id), value) => {
                    (Some(id.sym()), is_function(value))
                }
                P::MethodDefinition(m) => match m.name() {
                    PropertyName::Literal(id) => (Some(id.sym()), true),
                    _ => (None, false),
                },
                _ => (None, false),
            };
            if let Some(sym) = name {
                if function || !bag {
                    let name = self.text(sym);
                    self.usage.defined.insert(name);
                }
            }
        }
        node.visit_with(self)
    }

    fn visit_assign(&mut self, node: &'ast Assign) -> ControlFlow<Self::BreakTy> {
        match node.lhs() {
            AssignTarget::Access(PropertyAccess::Simple(a)) => {
                let how = if node.op() == AssignOp::Assign {
                    Use::Set
                } else {
                    Use::GetSet
                };
                let name = self.field_name(a.field());
                if is_function(node.rhs()) {
                    if let Some(n) = &name {
                        self.usage.defined.insert(n.clone());
                    }
                }
                self.access(a, how)?;
                self.bag = name.as_deref() == Some("properties")
                    && matches!(strip(node.rhs()), Expression::ObjectLiteral(_));
                let r = self.visit_expression(node.rhs());
                self.bag = false;
                return r;
            }
            other => self.visit_assign_target(other)?,
        }
        self.visit_expression(node.rhs())
    }

    fn visit_update(&mut self, node: &'ast Update) -> ControlFlow<Self::BreakTy> {
        match node.target() {
            UpdateTarget::PropertyAccess(PropertyAccess::Simple(a)) => self.access(a, Use::GetSet),
            UpdateTarget::PropertyAccess(other) => self.visit_property_access(other),
            UpdateTarget::Identifier(id) => self.visit_identifier(id),
        }
    }

    fn visit_optional(&mut self, node: &'ast Optional) -> ControlFlow<Self::BreakTy> {
        for op in node.chain() {
            if let OptionalOperationKind::SimplePropertyAccess { field } = op.kind() {
                if let Some(name) = self.field_name(field) {
                    self.record(name, Use::Get);
                }
            }
        }
        node.visit_with(self)
    }

    fn visit_import_declaration(
        &mut self,
        node: &'ast ImportDeclaration,
    ) -> ControlFlow<Self::BreakTy> {
        if matches!(
            self.text(node.specifier().sym()).as_str(),
            "indesign" | "uxp"
        ) {
            self.usage.flags.insert(Feature::Uxp);
        }
        node.visit_with(self)
    }

    fn visit_identifier(&mut self, node: &'ast Identifier) -> ControlFlow<Self::BreakTy> {
        let name = self.text(node.sym());
        self.usage.globals.insert(name);
        ControlFlow::Continue(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(names: &[&str]) -> std::collections::BTreeSet<String> {
        names.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn gets_sets_and_calls() {
        let u = parse(
            "var d = app.activeDocument; d.pages[0].textFrames.add().contents = 'x';\n\
             d.label += 'y'; d['name']; d.viewPreferences.rulerOrigin++; (d).close();",
        )
        .unwrap();
        assert_eq!(
            u.get,
            set(&[
                "activeDocument",
                "label",
                "name",
                "pages",
                "rulerOrigin",
                "textFrames",
                "viewPreferences"
            ])
        );
        assert_eq!(u.set, set(&["contents", "label", "rulerOrigin"]));
        assert_eq!(u.call, set(&["add", "close"]));
        assert!(u.flags.contains(&Feature::ActiveDocument));
        assert!(u.globals.contains("app"));
    }

    #[test]
    fn what_a_script_defines_is_its_own() {
        let u = parse(
            "var lib = { run: function () {}, count: 3, init() {} };\n\
             lib.setup = function () {}; lib.run(); lib.setup();\n\
             doc.textFrames.add({ geometricBounds: [0, 0, 1, 1], contents: 'x' });\n\
             frame.properties = { label: 'a' }; var o = { pts: { inner: 1 } };",
        )
        .unwrap();
        assert_eq!(
            u.defined,
            set(&["count", "init", "inner", "pts", "run", "setup"])
        );
        assert!(u.call.contains("run") && u.call.contains("add"));
    }

    #[test]
    fn annex_b_syntax_parses() {
        // An HTML-like comment and a function declared under an if: legacy
        // syntax older scripts carry, which Annex B admits.
        let u = parse("<!-- legacy\nif (true) function f() { app.quit(); }\nvar n = 010;").unwrap();
        assert!(u.call.contains("quit"));
    }

    #[test]
    fn a_syntax_error_is_reported() {
        assert!(parse("var x = <root/>;").is_err());
    }

    #[test]
    fn modules_and_uxp_script_bodies_parse() {
        let m = parse(
            "import { app } from 'indesign';\nexport function f() { return app.documents.add(); }",
        )
        .unwrap();
        assert!(m.call.contains("add") && m.flags.contains(&Feature::Uxp));
        let s = parse(
            "const { app } = require('indesign');\nawait app.activeDocument.save();\nreturn 1;",
        )
        .unwrap();
        assert!(s.call.contains("save") && s.flags.contains(&Feature::Uxp));
    }
}
