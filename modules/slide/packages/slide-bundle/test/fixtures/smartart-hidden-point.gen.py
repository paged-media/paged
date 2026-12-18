#!/usr/bin/env python3
#
# This file is part of paged (https://paged.media).
#
# paged is free software: you may redistribute it and/or modify it under the
# terms of the GNU Affero General Public License, version 3, as published by
# the Free Software Foundation, OR under the Paged Media Enterprise License
# (PMEL), a commercial license available from And The Next GmbH. Full
# copyright and license information is available in LICENSE.md, distributed
# with this source code.
#
# paged is distributed in the hope that it will be useful, but WITHOUT ANY
# WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
# FOR A PARTICULAR PURPOSE. See the licenses for details.
#
#  @copyright  Copyright (c) And The Next GmbH
#  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
"""Write smartart-hidden-point.pptx: one slide, one SmartArt diagram whose
data model has a point its layout shows no shape for.

  python3 smartart-hidden-point.gen.py <out.pptx>

The diagram's data (dgm:dataModel) is the outline "Prepare" (with "Score
the sheet" and "First fold" under it) and "Finish". The drawing (dsp) shows
"Prepare" and its two points as one block, a heading and two bullets, as
PowerPoint's block list draws a point with points under it. "Finish" has no
presentation point, no presOf connection and no drawing shape: what
PowerPoint writes for a point its layout does not show (the text pane lists
it with a red cross). Written by hand, not recorded: PowerPoint lays a
diagram out again when it saves one. The layout, style and colour parts are
empty definitions; only the data and the drawing are read. Deterministic:
fixed ids and dates."""
import sys
import zipfile

A = "http://schemas.openxmlformats.org/drawingml/2006/main"
P = "http://schemas.openxmlformats.org/presentationml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
DGM = "http://schemas.openxmlformats.org/drawingml/2006/diagram"
DSP = "http://schemas.microsoft.com/office/drawing/2008/diagram"
RT = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
PKG = "http://schemas.openxmlformats.org/package/2006/relationships"
CT = "application/vnd.openxmlformats-officedocument."
XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'


def gid(n):
    return "{00000000-0000-4000-8000-%012d}" % n


DOC, PREP, SCORE, FOLD, FINISH = (gid(i) for i in (1, 2, 3, 4, 5))
PRES_DIAGRAM, PRES_NODE = gid(10), gid(11)


def rels(items):
    body = "".join(
        f'<Relationship Id="{i}" Type="{t}" Target="{target}"/>'
        for i, t, target in items
    )
    return f'{XML}<Relationships xmlns="{PKG}">{body}</Relationships>'


def text(s):
    run = f'<a:r><a:rPr lang="en-US"/><a:t>{s}</a:t></a:r>' if s else '<a:endParaRPr lang="en-US"/>'
    return f"<dgm:t><a:bodyPr/><a:lstStyle/><a:p>{run}</a:p></dgm:t>"


def data_model():
    pts = [
        f'<dgm:pt modelId="{DOC}" type="doc"><dgm:prSet/><dgm:spPr/>{text("")}</dgm:pt>'
    ]
    cxns = []
    tree = [(DOC, PREP, 0, "Prepare"), (PREP, SCORE, 0, "Score the sheet"),
            (PREP, FOLD, 1, "First fold"), (DOC, FINISH, 1, "Finish")]
    n = 20
    for parent, node, order, words in tree:
        par, sib, cxn = gid(n), gid(n + 1), gid(n + 2)
        n += 3
        pts.append(f'<dgm:pt modelId="{node}"><dgm:prSet phldrT="[Text]"/><dgm:spPr/>{text(words)}</dgm:pt>')
        pts.append(f'<dgm:pt modelId="{par}" type="parTrans" cxnId="{cxn}"><dgm:prSet/><dgm:spPr/>{text("")}</dgm:pt>')
        pts.append(f'<dgm:pt modelId="{sib}" type="sibTrans" cxnId="{cxn}"><dgm:prSet/><dgm:spPr/>{text("")}</dgm:pt>')
        cxns.append(f'<dgm:cxn modelId="{cxn}" srcId="{parent}" destId="{node}" srcOrd="{order}" destOrd="0" parTransId="{par}" sibTransId="{sib}"/>')
    # The presentation: the diagram, and one block that shows "Prepare"
    # and its two points. Nothing presents "Finish".
    pts.append(f'<dgm:pt modelId="{PRES_DIAGRAM}" type="pres"><dgm:prSet presAssocID="{DOC}" presName="diagram" presStyleCnt="0"/><dgm:spPr/></dgm:pt>')
    pts.append(f'<dgm:pt modelId="{PRES_NODE}" type="pres"><dgm:prSet presAssocID="{PREP}" presName="node" presStyleLbl="node1" presStyleIdx="0" presStyleCnt="1"/><dgm:spPr/></dgm:pt>')
    for k, (src, dest, order) in enumerate(
        [(DOC, PRES_DIAGRAM, 0), (PREP, PRES_NODE, 0), (SCORE, PRES_NODE, 1), (FOLD, PRES_NODE, 2)]
    ):
        cxns.append(f'<dgm:cxn modelId="{gid(40 + k)}" type="presOf" srcId="{src}" destId="{dest}" srcOrd="0" destOrd="{order}"/>')
    cxns.append(f'<dgm:cxn modelId="{gid(50)}" type="presParOf" srcId="{PRES_DIAGRAM}" destId="{PRES_NODE}" srcOrd="0" destOrd="0"/>')
    ext = f'<dgm:extLst><a:ext uri="http://schemas.microsoft.com/office/drawing/2008/diagram"><dsp:dataModelExt xmlns:dsp="{DSP}" relId="rId3" minVer="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:ext></dgm:extLst>'
    return (
        f'{XML}<dgm:dataModel xmlns:dgm="{DGM}" xmlns:a="{A}"><dgm:ptLst>{"".join(pts)}</dgm:ptLst>'
        f'<dgm:cxnLst>{"".join(cxns)}</dgm:cxnLst><dgm:bg/><dgm:whole/>{ext}</dgm:dataModel>'
    )


def para(words, level, size):
    bullet = '<a:buNone/>' if level == 0 else '<a:buChar char="&#8226;"/>'
    mar = 0 if level == 0 else 285750
    return (
        f'<a:p><a:pPr marL="{mar}" lvl="{level}" indent="{-mar}" algn="l">{bullet}</a:pPr>'
        f'<a:r><a:rPr lang="en-US" sz="{size}"/><a:t>{words}</a:t></a:r></a:p>'
    )


def drawing():
    box = '<a:off x="0" y="0"/><a:ext cx="6096000" cy="3048000"/>'
    paras = para("Prepare", 0, 3200) + para("Score the sheet", 1, 2400) + para("First fold", 1, 2400)
    sp = (
        f'<dsp:sp modelId="{PRES_NODE}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr>'
        f'<dsp:spPr><a:xfrm>{box}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        '<a:solidFill><a:srgbClr val="4472C4"/></a:solidFill></dsp:spPr>'
        '<dsp:txBody><a:bodyPr wrap="square" lIns="91440" tIns="91440" rIns="91440" bIns="91440" anchor="t"><a:noAutofit/></a:bodyPr>'
        f'<a:lstStyle/>{paras}</dsp:txBody><dsp:txXfrm>{box}</dsp:txXfrm></dsp:sp>'
    )
    return (
        f'{XML}<dsp:drawing xmlns:dgm="{DGM}" xmlns:dsp="{DSP}" xmlns:a="{A}"><dsp:spTree>'
        '<dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>'
        f"{sp}</dsp:spTree></dsp:drawing>"
    )


def theme():
    colors = "".join(
        f"<a:{k}><a:srgbClr val=\"{v}\"/></a:{k}>"
        for k, v in [("dk1", "000000"), ("lt1", "FFFFFF"), ("dk2", "44546A"), ("lt2", "E7E6E6"),
                     ("accent1", "4472C4"), ("accent2", "ED7D31"), ("accent3", "A5A5A5"),
                     ("accent4", "FFC000"), ("accent5", "5B9BD5"), ("accent6", "70AD47"),
                     ("hlink", "0563C1"), ("folHlink", "954F72")]
    )
    fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
    line = '<a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>'
    fmt = (
        f"<a:fmtScheme name=\"Office\"><a:fillStyleLst>{fill * 3}</a:fillStyleLst>"
        f"<a:lnStyleLst>{line * 3}</a:lnStyleLst>"
        f"<a:effectStyleLst>{'<a:effectStyle><a:effectLst/></a:effectStyle>' * 3}</a:effectStyleLst>"
        f"<a:bgFillStyleLst>{fill * 3}</a:bgFillStyleLst></a:fmtScheme>"
    )
    font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>'
    return (
        f'{XML}<a:theme xmlns:a="{A}" name="Office"><a:themeElements>'
        f'<a:clrScheme name="Office">{colors}</a:clrScheme>'
        f'<a:fontScheme name="Office"><a:majorFont>{font}</a:majorFont><a:minorFont>{font}</a:minorFont></a:fontScheme>'
        f"{fmt}</a:themeElements></a:theme>"
    )


TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'
CLRMAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'


def master():
    return (
        f'{XML}<p:sldMaster xmlns:a="{A}" xmlns:r="{R}" xmlns:p="{P}"><p:cSld><p:spTree>{TREE}</p:spTree></p:cSld>'
        f'<p:clrMap {CLRMAP}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>'
    )


def layout():
    return (
        f'{XML}<p:sldLayout xmlns:a="{A}" xmlns:r="{R}" xmlns:p="{P}" type="blank"><p:cSld name="Blank">'
        f"<p:spTree>{TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"
    )


def slide():
    frame = (
        '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="2" name="Fold sequence"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>'
        '<p:xfrm><a:off x="1524000" y="1524000"/><a:ext cx="6096000" cy="3048000"/></p:xfrm>'
        f'<a:graphic><a:graphicData uri="{DGM}"><dgm:relIds xmlns:dgm="{DGM}" r:dm="rId2" r:lo="rId4" r:qs="rId5" r:cs="rId6"/></a:graphicData></a:graphic></p:graphicFrame>'
    )
    return (
        f'{XML}<p:sld xmlns:a="{A}" xmlns:r="{R}" xmlns:p="{P}"><p:cSld><p:spTree>{TREE}{frame}</p:spTree></p:cSld>'
        "<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"
    )


def definition(tag):
    return f'{XML}<dgm:{tag} xmlns:dgm="{DGM}" xmlns:a="{A}"/>'


def content_types():
    over = [
        ("/ppt/presentation.xml", CT + "presentationml.presentation.main+xml"),
        ("/ppt/slideMasters/slideMaster1.xml", CT + "presentationml.slideMaster+xml"),
        ("/ppt/slideLayouts/slideLayout1.xml", CT + "presentationml.slideLayout+xml"),
        ("/ppt/slides/slide1.xml", CT + "presentationml.slide+xml"),
        ("/ppt/theme/theme1.xml", CT + "theme+xml"),
        ("/ppt/diagrams/data1.xml", CT + "drawingml.diagramData+xml"),
        ("/ppt/diagrams/drawing1.xml", "application/vnd.ms-office.drawingml.diagramDrawing+xml"),
        ("/ppt/diagrams/layout1.xml", CT + "drawingml.diagramLayout+xml"),
        ("/ppt/diagrams/quickStyle1.xml", CT + "drawingml.diagramStyle+xml"),
        ("/ppt/diagrams/colors1.xml", CT + "drawingml.diagramColors+xml"),
    ]
    body = "".join(f'<Override PartName="{n}" ContentType="{t}"/>' for n, t in over)
    return (
        f'{XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        f'<Default Extension="xml" ContentType="application/xml"/>{body}</Types>'
    )


PARTS = [
    ("[Content_Types].xml", content_types()),
    ("_rels/.rels", rels([("rId1", RT + "officeDocument", "ppt/presentation.xml")])),
    ("ppt/presentation.xml",
     f'{XML}<p:presentation xmlns:a="{A}" xmlns:r="{R}" xmlns:p="{P}">'
     '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>'
     '<p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst>'
     '<p:sldSz cx="9144000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>'),
    ("ppt/_rels/presentation.xml.rels", rels([
        ("rId1", RT + "slideMaster", "slideMasters/slideMaster1.xml"),
        ("rId2", RT + "slide", "slides/slide1.xml"),
        ("rId3", RT + "theme", "theme/theme1.xml"),
    ])),
    ("ppt/theme/theme1.xml", theme()),
    ("ppt/slideMasters/slideMaster1.xml", master()),
    ("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([
        ("rId1", RT + "slideLayout", "../slideLayouts/slideLayout1.xml"),
        ("rId2", RT + "theme", "../theme/theme1.xml"),
    ])),
    ("ppt/slideLayouts/slideLayout1.xml", layout()),
    ("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([
        ("rId1", RT + "slideMaster", "../slideMasters/slideMaster1.xml"),
    ])),
    ("ppt/slides/slide1.xml", slide()),
    ("ppt/slides/_rels/slide1.xml.rels", rels([
        ("rId1", RT + "slideLayout", "../slideLayouts/slideLayout1.xml"),
        ("rId2", RT + "diagramData", "../diagrams/data1.xml"),
        ("rId3", "http://schemas.microsoft.com/office/2007/relationships/diagramDrawing", "../diagrams/drawing1.xml"),
        ("rId4", RT + "diagramLayout", "../diagrams/layout1.xml"),
        ("rId5", RT + "diagramQuickStyle", "../diagrams/quickStyle1.xml"),
        ("rId6", RT + "diagramColors", "../diagrams/colors1.xml"),
    ])),
    ("ppt/diagrams/data1.xml", data_model()),
    ("ppt/diagrams/drawing1.xml", drawing()),
    ("ppt/diagrams/layout1.xml", definition("layoutDef")),
    ("ppt/diagrams/quickStyle1.xml", definition("styleDef")),
    ("ppt/diagrams/colors1.xml", definition("colorsDef")),
]

with zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED) as z:
    for name, body in PARTS:
        info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, body.encode("utf-8"))
