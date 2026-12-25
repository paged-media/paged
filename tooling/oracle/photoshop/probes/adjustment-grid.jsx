// Adjustment layers over the colour grid: 16 hues by 32 values by 32
// saturations. The colour sweep the other adjustment probes use has only
// full-value, fully saturated and neutral colours; these answers hold the
// formulas on muted mid-tones as well (image ADR 495). One adjustment layer
// above the grid, flattened, as a 16-bit PNG.
(function () {
  var P = PagedProbe;
  P.begin("adjustment-grid");
  var cid = P.cid;

  function adjLayer(cls, type) {
    var d = new ActionDescriptor();
    var r = new ActionReference();
    r.putClass(cid("AdjL"));
    d.putReference(cid("null"), r);
    var u = new ActionDescriptor();
    u.putObject(cid("Type"), cid(cls), type);
    d.putObject(cid("Usng"), cid("AdjL"), u);
    executeAction(cid("Mk  "), d, DialogModes.NO);
  }
  function rgb(c) {
    var d = new ActionDescriptor();
    d.putDouble(cid("Rd  "), c[0]);
    d.putDouble(cid("Grn "), c[1]);
    d.putDouble(cid("Bl  "), c[2]);
    return d;
  }
  function ints(a) {
    var l = new ActionList();
    var i;
    for (i = 0; i < a.length; i++) l.putInteger(a[i]);
    return l;
  }
  function vibrance(v, s) {
    var t = new ActionDescriptor();
    t.putInteger(cid("vibrance"), v);
    t.putInteger(cid("Strt"), s);
    adjLayer("vibrance", t);
  }
  function colorBalance(sh, mid, hi, keep) {
    var t = new ActionDescriptor();
    t.putList(cid("ShdL"), ints(sh));
    t.putList(cid("MdtL"), ints(mid));
    t.putList(cid("HghL"), ints(hi));
    t.putBoolean(cid("PrsL"), keep);
    adjLayer("ClrB", t);
  }
  // weights: reds, yellows, greens, cyans, blues, magentas
  function blackWhite(w, tint) {
    var t = new ActionDescriptor();
    t.putInteger(cid("Rd  "), w[0]);
    t.putInteger(cid("Yllw"), w[1]);
    t.putInteger(cid("Grn "), w[2]);
    t.putInteger(cid("Cyn "), w[3]);
    t.putInteger(cid("Bl  "), w[4]);
    t.putInteger(cid("Mgnt"), w[5]);
    t.putBoolean(cid("useTint"), tint !== null);
    if (tint !== null) t.putObject(cid("tintColor"), cid("RGBC"), rgb(tint));
    adjLayer("BanW", t);
  }
  // rows: red, green, blue output rows of [r, g, b, constant] percent
  function channelMixer(rows, mono) {
    var t = new ActionDescriptor();
    var keys = ["Rd  ", "Grn ", "Bl  "];
    var i;
    t.putBoolean(cid("Mnch"), mono);
    for (i = 0; i < (mono ? 1 : 3); i++) {
      var m = new ActionDescriptor();
      m.putUnitDouble(cid("Rd  "), cid("#Prc"), rows[i][0]);
      m.putUnitDouble(cid("Grn "), cid("#Prc"), rows[i][1]);
      m.putUnitDouble(cid("Bl  "), cid("#Prc"), rows[i][2]);
      m.putUnitDouble(cid("Cnst"), cid("#Prc"), rows[i][3]);
      t.putObject(cid(mono ? "Gry " : keys[i]), cid("ChMx"), m);
    }
    adjLayer("ChnM", t);
  }
  function posterize(levels) {
    var t = new ActionDescriptor();
    t.putInteger(cid("Lvls"), levels);
    adjLayer("Pstr", t);
  }
  function threshold(level) {
    var t = new ActionDescriptor();
    t.putInteger(cid("Lvl "), level);
    adjLayer("Thrs", t);
  }
  // stops: [[location 0..4096, [r, g, b]], ...]
  function gradientMap(stops, reverse, dither) {
    var t = new ActionDescriptor();
    var g = new ActionDescriptor();
    g.putString(cid("Nm  "), "Custom");
    g.putEnumerated(cid("GrdF"), cid("GrdF"), cid("CstS"));
    g.putDouble(cid("Intr"), 4096);
    var clrs = new ActionList();
    var i;
    for (i = 0; i < stops.length; i++) {
      var s = new ActionDescriptor();
      s.putObject(cid("Clr "), cid("RGBC"), rgb(stops[i][1]));
      s.putEnumerated(cid("Type"), cid("Clry"), cid("UsrS"));
      s.putInteger(cid("Lctn"), stops[i][0]);
      s.putInteger(cid("Mdpn"), 50);
      clrs.putObject(cid("Clrt"), s);
    }
    g.putList(cid("Clrs"), clrs);
    var trns = new ActionList();
    var ends = [0, 4096];
    for (i = 0; i < 2; i++) {
      var o = new ActionDescriptor();
      o.putUnitDouble(cid("Opct"), cid("#Prc"), 100);
      o.putInteger(cid("Lctn"), ends[i]);
      o.putInteger(cid("Mdpn"), 50);
      trns.putObject(cid("TrnS"), o);
    }
    g.putList(cid("Trns"), trns);
    t.putObject(cid("Grad"), cid("Grdn"), g);
    t.putBoolean(cid("Rvrs"), reverse);
    t.putBoolean(cid("Dthr"), dither);
    adjLayer("GdMp", t);
  }
  // ranges: [[colour code, c, m, y, k], ...]
  function selectiveColor(ranges, absolute) {
    var t = new ActionDescriptor();
    t.putEnumerated(cid("Mthd"), cid("CrcM"), cid(absolute ? "Absl" : "Rltv"));
    var l = new ActionList();
    var i;
    for (i = 0; i < ranges.length; i++) {
      var r = ranges[i];
      var c = new ActionDescriptor();
      c.putEnumerated(cid("Clrs"), cid("Clrs"), cid(r[0]));
      c.putUnitDouble(cid("Cyn "), cid("#Prc"), r[1]);
      c.putUnitDouble(cid("Mgnt"), cid("#Prc"), r[2]);
      c.putUnitDouble(cid("Ylw "), cid("#Prc"), r[3]);
      c.putUnitDouble(cid("Blck"), cid("#Prc"), r[4]);
      l.putObject(cid("ClrC"), c);
    }
    t.putList(cid("ClrC"), l);
    adjLayer("SlcC", t);
  }
  function photoFilter(r, g, b, density, keep) {
    var t = new ActionDescriptor();
    var c = new ActionDescriptor();
    c.putDouble(cid("Rd  "), r);
    c.putDouble(cid("Grn "), g);
    c.putDouble(cid("Bl  "), b);
    t.putObject(cid("Clr "), cid("RGBC"), c);
    t.putInteger(cid("Dnst"), density);
    t.putBoolean(cid("PrsL"), keep);
    adjLayer("photoFilter", t);
  }
  function brightness(b, c, legacy) {
    var t = new ActionDescriptor();
    t.putInteger(cid("Brgh"), b);
    t.putInteger(cid("Cntr"), c);
    t.putBoolean(cid("useLegacy"), legacy);
    adjLayer("BrgC", t);
  }

  var src = P.open("stimuli/colour-grid.png");
  function one(id, params, f) {
    P.run(id, src, params, f);
  }
  one("identity", { kind: "none" }, function () {});
  var vb = [[-100, 0], [-50, 0], [25, 0], [50, 0], [100, 0], [0, 50], [0, -50], [60, 30], [-40, 30]];
  for (var i = 0; i < vb.length; i++) {
    (function (v, s) {
      one("vib" + v + "_" + s, { kind: "vibA", vibrance: v, saturation: s }, function () {
        vibrance(v, s);
      });
    })(vb[i][0], vb[i][1]);
  }
  one("bc30_40", { kind: "brit", brightness: 30, contrast: 40 }, function () { brightness(30, 40, false); });
  one("bc-60_-30", { kind: "brit", brightness: -60, contrast: -30 }, function () { brightness(-60, -30, false); });
  one("pf_warm", { kind: "phfl", color: [236, 138, 0], density: 25, keep: true }, function () { photoFilter(236, 138, 0, 25, true); });
  one("pf_blue", { kind: "phfl", color: [0, 109, 255], density: 60, keep: false }, function () { photoFilter(0, 109, 255, 60, false); });
  one("cb", { kind: "blnc", shadows: [10, -20, 30], midtones: [-15, 25, 0], highlights: [5, 0, -40], keep: true }, function () { colorBalance([10, -20, 30], [-15, 25, 0], [5, 0, -40], true); });
  var rg = [["Rds ", 40, -30, 60, 0], ["Ntrl", 0, 20, -10, 10], ["Blks", 0, 0, 0, 20], ["Whts", 10, 0, 0, 0], ["Ylws", -20, 0, 30, 0]];
  one("sc_r", { kind: "selc", ranges: rg, absolute: false }, function () { selectiveColor(rg, false); });
  one("sc_a", { kind: "selc", ranges: rg, absolute: true }, function () { selectiveColor(rg, true); });
  var gs = [[0, [20, 10, 80]], [2048, [200, 60, 40]], [4096, [250, 240, 200]]];
  one("gm", { kind: "grdm", stops: gs }, function () { gradientMap(gs, false, false); });
  one("bw_tint", { kind: "blwh", weights: [40, 60, 40, 60, 20, 80], tint: [225, 211, 179] }, function () { blackWhite([40, 60, 40, 60, 20, 80], [225, 211, 179]); });

  return P.finish([src]);
})();
