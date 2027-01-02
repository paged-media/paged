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

//! A blank deck (slide ADR 730): the `.pptx` a new presentation starts from.
//! It is a real PowerPoint file, so it opens, is edited and is saved as any
//! other: 13.333 × 7.5 in (16:9), one theme, one master with the eleven
//! layouts a person knows from PowerPoint, and one title slide whose title
//! and subtitle wait for their text.
//!
//! Every shape of a layout is a placeholder. One that stands where the
//! master has it says nothing of its own, so moving the master's title moves
//! it on every layout that did not move it.

use std::fmt::Write as _;

use paged_ooxml::drawingml::theme;
use paged_ooxml::{ContentTypes, OpcPackage, Relationships, CONTENT_TYPES_PART};

const NS: &str = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main""#;
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PML: &str = "application/vnd.openxmlformats-officedocument.presentationml";
const DECL: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#;

const BODY_FACE: &str = "Calibri";
const HEADING_FACE: &str = "Calibri Light";

/// The slide, in EMU: 13.333 × 7.5 in.
const SLIDE: (i64, i64) = (12_192_000, 6_858_000);

/// A rectangle on the slide, in inches: left, top, width, height.
type Rect = [f64; 4];

const TITLE: Rect = [0.92, 0.4, 11.5, 1.45];
const BODY: Rect = [0.92, 2.0, 11.5, 4.76];
const LEFT_HALF: Rect = [0.92, 2.0, 5.67, 4.76];
const RIGHT_HALF: Rect = [6.75, 2.0, 5.67, 4.76];

/// What a text placeholder asks for.
#[derive(Clone, Copy)]
enum Prompt {
    Title,
    Subtitle,
    /// The five levels of the master's text.
    Levels,
    /// One line, in a caption or a heading.
    Text,
    Picture,
    SlideNumber,
    /// A date or a footer: nothing until the person gives one.
    None,
}

/// A placeholder of the master or a layout.
struct Slot {
    /// The name PowerPoint gives the shape.
    name: &'static str,
    /// The attributes of `p:ph`.
    ph: &'static str,
    /// Where it is, if it is not where the master has it.
    rect: Option<Rect>,
    /// The attributes of `a:bodyPr`.
    body: &'static str,
    /// Its own text style.
    style: String,
    prompt: Prompt,
}

fn slot(name: &'static str, ph: &'static str, rect: Option<Rect>, prompt: Prompt) -> Slot {
    Slot {
        name,
        ph,
        rect,
        body: "",
        style: String::new(),
        prompt,
    }
}

impl Slot {
    fn body(mut self, attrs: &'static str) -> Slot {
        self.body = attrs;
        self
    }

    /// Text of `points`, with no bullet and no indent, on every level.
    fn plain(mut self, points: u32, attrs: &str, look: &str) -> Slot {
        for level in 1..=9 {
            // The levels below the first are one step smaller, as the
            // master's are.
            let points = if level == 1 { points } else { points * 5 / 6 };
            let _ = write!(
                self.style,
                r#"<a:lvl{level}pPr marL="0" indent="0"{attrs}><a:buNone/><a:defRPr sz="{}"{look}</a:lvl{level}pPr>"#,
                points * 100
            );
        }
        self
    }

    /// A title of `points`.
    fn title(mut self, points: u32, attrs: &str) -> Slot {
        self.style = format!(
            r#"<a:lvl1pPr{attrs}><a:defRPr sz="{}"/></a:lvl1pPr>"#,
            points * 100
        );
        self
    }

    fn xml(&self, id: usize, language: &str) -> String {
        let text =
            |t: &str| format!(r#"<a:p><a:r><a:rPr lang="{language}"/><a:t>{t}</a:t></a:r></a:p>"#);
        let prompt = match self.prompt {
            Prompt::Title => text("Click to edit Master title style"),
            Prompt::Subtitle => text("Click to edit Master subtitle style"),
            Prompt::Text => text("Click to edit Master text styles"),
            Prompt::Picture => text("Click icon to add picture"),
            Prompt::Levels => {
                let mut s = text("Click to edit Master text styles");
                for (i, level) in ["Second", "Third", "Fourth", "Fifth"].iter().enumerate() {
                    let _ = write!(
                        s,
                        r#"<a:p><a:pPr lvl="{}"/><a:r><a:rPr lang="{language}"/><a:t>{level} level</a:t></a:r></a:p>"#,
                        i + 1
                    );
                }
                s
            }
            Prompt::SlideNumber => format!(
                r#"<a:p><a:fld id="{{7D1C6B52-3E0A-4B8F-9C55-2A64E1F0B730}}" type="slidenum"><a:rPr lang="{language}"/><a:t>‹#›</a:t></a:fld><a:endParaRPr lang="{language}"/></a:p>"#
            ),
            Prompt::None => format!(r#"<a:p><a:endParaRPr lang="{language}"/></a:p>"#),
        };
        shape(
            id,
            self.name,
            self.ph,
            self.rect,
            self.body,
            &self.style,
            &prompt,
        )
    }
}

fn shape(
    id: usize,
    name: &str,
    ph: &str,
    rect: Option<Rect>,
    body: &str,
    style: &str,
    text: &str,
) -> String {
    let emu = |inches: f64| (inches * 914_400.0).round() as i64;
    let place = rect.map_or(String::new(), |[x, y, w, h]| {
        format!(
            r#"<a:xfrm><a:off x="{}" y="{}"/><a:ext cx="{}" cy="{}"/></a:xfrm>"#,
            emu(x),
            emu(y),
            emu(w),
            emu(h)
        )
    });
    let style = if style.is_empty() {
        "<a:lstStyle/>".to_string()
    } else {
        format!("<a:lstStyle>{style}</a:lstStyle>")
    };
    // A placeholder of no type holds anything.
    let ph = if ph.is_empty() {
        "<p:ph/>".to_string()
    } else {
        format!("<p:ph {ph}/>")
    };
    format!(
        r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{name} {n}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>{ph}</p:nvPr></p:nvSpPr><p:spPr>{place}</p:spPr><p:txBody><a:bodyPr{body}/>{style}{text}</p:txBody></p:sp>"#,
        n = id - 1
    )
}

/// The shape tree of a slide, a layout or the master.
fn tree(shapes: &str) -> String {
    format!(
        r#"<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>{shapes}</p:spTree>"#
    )
}

fn slots<'a>(list: impl IntoIterator<Item = &'a Slot>, language: &str) -> String {
    // The tree itself is shape 1.
    let ids = 2..;
    ids.zip(list).map(|(id, s)| s.xml(id, language)).collect()
}

/// A layout: its type, the name it is picked by, and its placeholders; the
/// date, the footer and the slide number follow on each.
struct Layout {
    kind: &'static str,
    name: &'static str,
    slots: Vec<Slot>,
}

fn layouts() -> Vec<Layout> {
    const CENTRED: &str = r#" algn="ctr""#;
    const AT_THE_FOOT: &str = r#" anchor="b""#;
    const NO_LOOK: &str = "/>";
    const QUIET: &str = r#"><a:solidFill><a:schemeClr val="tx1"><a:lumMod val="65000"/><a:lumOff val="35000"/></a:schemeClr></a:solidFill></a:defRPr>"#;
    let title = || slot("Title", r#"type="title""#, None, Prompt::Title);
    let caption = |content: Slot| {
        vec![
            slot(
                "Title",
                r#"type="title""#,
                Some([0.92, 0.5, 4.3, 1.75]),
                Prompt::Title,
            )
            .body(AT_THE_FOOT)
            .title(32, ""),
            content,
            slot(
                "Text Placeholder",
                r#"type="body" sz="half" idx="2""#,
                Some([0.92, 2.25, 4.3, 4.17]),
                Prompt::Text,
            )
            .plain(16, "", NO_LOOK),
        ]
    };
    let heading = |ph, rect| {
        slot("Text Placeholder", ph, Some(rect), Prompt::Text)
            .body(AT_THE_FOOT)
            .plain(24, "", r#" b="1"/>"#)
    };
    let content = |ph, rect| slot("Content Placeholder", ph, rect, Prompt::Levels);
    let layout = |kind, name, slots| Layout { kind, name, slots };
    vec![
        layout(
            "title",
            "Title Slide",
            vec![
                slot(
                    "Title",
                    r#"type="ctrTitle""#,
                    Some([1.67, 1.23, 10.0, 2.61]),
                    Prompt::Title,
                )
                .body(AT_THE_FOOT)
                .title(60, CENTRED),
                slot(
                    "Subtitle",
                    r#"type="subTitle" idx="1""#,
                    Some([1.67, 3.94, 10.0, 1.81]),
                    Prompt::Subtitle,
                )
                .plain(24, CENTRED, NO_LOOK),
            ],
        ),
        layout(
            "obj",
            "Title and Content",
            vec![title(), content(r#"idx="1""#, None)],
        ),
        layout(
            "secHead",
            "Section Header",
            vec![
                slot(
                    "Title",
                    r#"type="title""#,
                    Some([0.92, 1.87, 11.5, 3.12]),
                    Prompt::Title,
                )
                .body(AT_THE_FOOT)
                .title(60, ""),
                slot(
                    "Text Placeholder",
                    r#"type="body" idx="1""#,
                    Some([0.92, 5.02, 11.5, 1.64]),
                    Prompt::Text,
                )
                .plain(24, "", QUIET),
            ],
        ),
        layout(
            "twoObj",
            "Two Content",
            vec![
                title(),
                content(r#"sz="half" idx="1""#, Some(LEFT_HALF)),
                content(r#"sz="half" idx="2""#, Some(RIGHT_HALF)),
            ],
        ),
        layout(
            "twoTxTwoObj",
            "Comparison",
            vec![
                title(),
                heading(r#"type="body" idx="1""#, [0.92, 1.84, 5.67, 0.9]),
                content(r#"sz="half" idx="2""#, Some([0.92, 2.74, 5.67, 4.03])),
                heading(
                    r#"type="body" sz="quarter" idx="3""#,
                    [6.75, 1.84, 5.67, 0.9],
                ),
                content(r#"sz="quarter" idx="4""#, Some([6.75, 2.74, 5.67, 4.03])),
            ],
        ),
        layout("titleOnly", "Title Only", vec![title()]),
        layout("blank", "Blank", Vec::new()),
        layout(
            "objTx",
            "Content with Caption",
            caption(content(r#"idx="1""#, Some([5.67, 1.08, 6.75, 5.33]))),
        ),
        layout(
            "picTx",
            "Picture with Caption",
            caption(
                slot(
                    "Picture Placeholder",
                    r#"type="pic" idx="1""#,
                    Some([5.67, 1.08, 6.75, 5.33]),
                    Prompt::Picture,
                )
                .plain(32, "", NO_LOOK),
            ),
        ),
        layout(
            "vertTx",
            "Title and Vertical Text",
            vec![
                title(),
                slot(
                    "Vertical Text Placeholder",
                    r#"type="body" orient="vert" idx="1""#,
                    None,
                    Prompt::Levels,
                )
                .body(r#" vert="eaVert""#),
            ],
        ),
        layout(
            "vertTitleAndTx",
            "Vertical Title and Text",
            vec![
                slot(
                    "Vertical Title",
                    r#"type="title" orient="vert""#,
                    Some([9.54, 0.4, 2.88, 6.36]),
                    Prompt::Title,
                )
                .body(r#" vert="eaVert""#),
                slot(
                    "Vertical Text Placeholder",
                    r#"type="body" orient="vert" idx="1""#,
                    Some([0.92, 0.4, 8.46, 6.36]),
                    Prompt::Levels,
                )
                .body(r#" vert="eaVert""#),
            ],
        ),
    ]
}

/// The date, the footer and the slide number: on the master with their
/// places and look, on a layout (`idx` from 10) as the master has them.
fn foot(master: bool) -> [Slot; 3] {
    let look = |align: &str| {
        format!(
            r#"<a:lvl1pPr algn="{align}"><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx1"><a:tint val="75000"/></a:schemeClr></a:solidFill></a:defRPr></a:lvl1pPr>"#
        )
    };
    let of = |name, on_master, on_layout, x, w, align: &str, prompt| {
        let ph = if master { on_master } else { on_layout };
        let mut s = slot(name, ph, master.then_some([x, 6.95, w, 0.4]), prompt);
        if master {
            s.body = r#" vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="ctr""#;
            s.style = look(align);
        }
        s
    };
    [
        of(
            "Date Placeholder",
            r#"type="dt" sz="half" idx="2""#,
            r#"type="dt" sz="half" idx="10""#,
            0.92,
            3.0,
            "l",
            Prompt::None,
        ),
        of(
            "Footer Placeholder",
            r#"type="ftr" sz="quarter" idx="3""#,
            r#"type="ftr" sz="quarter" idx="11""#,
            4.42,
            4.5,
            "ctr",
            Prompt::None,
        ),
        of(
            "Slide Number Placeholder",
            r#"type="sldNum" sz="quarter" idx="4""#,
            r#"type="sldNum" sz="quarter" idx="12""#,
            9.42,
            3.0,
            "r",
            Prompt::SlideNumber,
        ),
    ]
}

fn layout_xml(layout: &Layout, language: &str) -> String {
    let foot = foot(false);
    let all = layout.slots.iter().chain(&foot);
    let shapes = slots(all, language);
    format!(
        r#"{DECL}<p:sldLayout {NS} type="{}" preserve="1"><p:cSld name="{}">{}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#,
        layout.kind,
        layout.name,
        tree(&shapes)
    )
}

/// The faces and the colour of text that follows the theme.
fn run_look(points: u32, set: &str) -> String {
    format!(
        r#"<a:defRPr sz="{}" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+{set}-lt"/><a:ea typeface="+{set}-ea"/><a:cs typeface="+{set}-cs"/></a:defRPr>"#,
        points * 100
    )
}

/// The nine levels of a text style without bullets, half an inch apart.
fn levels(points: u32) -> String {
    let mut s = String::new();
    for level in 1..=9 {
        let _ = write!(
            s,
            r#"<a:lvl{level}pPr marL="{}" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1">{}</a:lvl{level}pPr>"#,
            (level - 1) * 457_200,
            run_look(points, "mn")
        );
    }
    s
}

fn text_styles() -> String {
    let mut body = String::new();
    for level in 1..=9_i64 {
        let points = match level {
            1 => 28,
            2 => 24,
            3 => 20,
            _ => 18,
        };
        let _ = write!(
            body,
            r#"<a:lvl{level}pPr marL="{}" indent="-228600" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="{}"/></a:spcBef><a:buFont typeface="Arial" panose="020B0604020202020204" pitchFamily="34" charset="0"/><a:buChar char="•"/>{}</a:lvl{level}pPr>"#,
            228_600 + (level - 1) * 457_200,
            if level == 1 { 1000 } else { 500 },
            run_look(points, "mn")
        );
    }
    format!(
        r#"<p:txStyles><p:titleStyle><a:lvl1pPr algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPct val="0"/></a:spcBef><a:buNone/>{}</a:lvl1pPr></p:titleStyle><p:bodyStyle>{body}</p:bodyStyle><p:otherStyle>{}</p:otherStyle></p:txStyles>"#,
        run_look(44, "mj"),
        levels(18)
    )
}

fn master_xml(layouts: usize, language: &str) -> String {
    const TEXT: &str =
        r#" vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0""#;
    const TITLE_TEXT: &str = r#" vert="horz" lIns="91440" tIns="45720" rIns="91440" bIns="45720" rtlCol="0" anchor="ctr""#;
    let mut all = vec![
        slot(
            "Title Placeholder",
            r#"type="title""#,
            Some(TITLE),
            Prompt::Title,
        )
        .body(TITLE_TEXT),
        slot(
            "Text Placeholder",
            r#"type="body" idx="1""#,
            Some(BODY),
            Prompt::Levels,
        )
        .body(TEXT),
    ];
    all.extend(foot(true));
    let mut ids = String::new();
    for i in 0..layouts {
        let _ = write!(
            ids,
            r#"<p:sldLayoutId id="{}" r:id="rId{}"/>"#,
            MASTER_ID + 1 + i as u32,
            i + 1
        );
    }
    format!(
        r#"{DECL}<p:sldMaster {NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>{}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst>{ids}</p:sldLayoutIdLst>{}</p:sldMaster>"#,
        tree(&slots(&all, language)),
        text_styles()
    )
}

/// The first id a master or a layout may have.
const MASTER_ID: u32 = 2_147_483_648;

/// The title slide, its placeholders where the layout has them.
fn slide_xml(language: &str) -> String {
    let empty = format!(r#"<a:p><a:endParaRPr lang="{language}"/></a:p>"#);
    let shapes = [
        ("Title", r#"type="ctrTitle""#),
        ("Subtitle", r#"type="subTitle" idx="1""#),
    ];
    let shapes: String = shapes
        .iter()
        .enumerate()
        .map(|(i, (name, ph))| shape(i + 2, name, ph, None, "", "", &empty))
        .collect();
    format!(
        r#"{DECL}<p:sld {NS}><p:cSld>{}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#,
        tree(&shapes)
    )
}

fn presentation_xml(language: &str) -> String {
    let (w, h) = SLIDE;
    format!(
        r#"{DECL}<p:presentation {NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="{MASTER_ID}" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="{w}" cy="{h}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:defPPr><a:defRPr lang="{language}"/></a:defPPr>{}</p:defaultTextStyle></p:presentation>"#,
        levels(18)
    )
}

/// The bytes of a blank `.pptx` whose text is in `language` (a BCP 47 tag;
/// what is none is read as American English).
pub fn blank(language: &str) -> Result<Vec<u8>, String> {
    let language = &paged_ooxml::xml::language_tag(language);
    let layouts = layouts();
    let mut types = ContentTypes::new();
    types.add_default(
        "rels",
        "application/vnd.openxmlformats-package.relationships+xml",
    );
    types.add_default("xml", "application/xml");

    let mut pkg = OpcPackage::default();
    // The table of types is written last and stands first.
    pkg.set_part(CONTENT_TYPES_PART, Vec::new());
    let mut put = |name: &str, kind: &str, xml: String, rels: &[(&str, &str)]| {
        types.add_override(&format!("/{name}"), kind);
        pkg.set_part(name, xml.into_bytes());
        if rels.is_empty() {
            return;
        }
        let mut graph = Relationships::new();
        for (kind, target) in rels {
            graph.add_next(&format!("{REL}/{kind}"), target, false);
        }
        pkg.set_part(
            &paged_ooxml::rels_part_name(name),
            graph.render().into_bytes(),
        );
    };
    let pml = |kind: &str| format!("{PML}.{kind}+xml");

    put(
        "ppt/presentation.xml",
        &pml("presentation.main"),
        presentation_xml(language),
        &[
            ("slideMaster", "slideMasters/slideMaster1.xml"),
            ("slide", "slides/slide1.xml"),
            ("theme", "theme/theme1.xml"),
            ("tableStyles", "tableStyles.xml"),
        ],
    );
    put(
        "ppt/slides/slide1.xml",
        &pml("slide"),
        slide_xml(language),
        &[("slideLayout", "../slideLayouts/slideLayout1.xml")],
    );
    let names: Vec<String> = (1..=layouts.len())
        .map(|n| format!("slideLayout{n}.xml"))
        .collect();
    let targets: Vec<String> = names
        .iter()
        .map(|n| format!("../slideLayouts/{n}"))
        .collect();
    let mut of_master: Vec<(&str, &str)> =
        targets.iter().map(|t| ("slideLayout", &t[..])).collect();
    of_master.push(("theme", "../theme/theme1.xml"));
    put(
        "ppt/slideMasters/slideMaster1.xml",
        &pml("slideMaster"),
        master_xml(layouts.len(), language),
        &of_master,
    );
    for (layout, name) in layouts.iter().zip(&names) {
        put(
            &format!("ppt/slideLayouts/{name}"),
            &pml("slideLayout"),
            layout_xml(layout, language),
            &[("slideMaster", "../slideMasters/slideMaster1.xml")],
        );
    }
    put(
        "ppt/theme/theme1.xml",
        "application/vnd.openxmlformats-officedocument.theme+xml",
        theme::office_part(HEADING_FACE, BODY_FACE),
        &[],
    );
    // The table style a new table takes: PowerPoint's "Medium Style 2 –
    // Accent 1", which it knows by this id.
    put(
        "ppt/tableStyles.xml",
        &pml("tableStyles"),
        format!(
            r#"{DECL}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}}"/>"#
        ),
        &[],
    );

    let mut root = Relationships::new();
    root.add_next(
        &format!("{REL}/officeDocument"),
        "ppt/presentation.xml",
        false,
    );
    pkg.set_part("_rels/.rels", root.render().into_bytes());
    pkg.set_part(CONTENT_TYPES_PART, types.render().into_bytes());
    pkg.write()
        .map_err(|e| format!("write the blank deck: {e}"))
}
