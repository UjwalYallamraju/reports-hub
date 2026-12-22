/* CodeTantra Reports: one-page student report cards for the Group-wise tests report.
   Loaded after the page's own script; uses its analyze(), BANDS, state, slug(), saveFile(), toast(), today().

   A card shows one student: average score, rank in their section and in the whole batch, tests attempted,
   each test's marks against the section and batch averages, and a few plain observations (trend, the tests
   furthest above and below the section average, missed tests, pass status). Numbers come from the same
   analysis as the report, with the pass mark and "count absence as zero" setting chosen on the page.

   One student: a PDF named report-card-<member id>-<name>.pdf.
   Many students (the section chosen above, or everyone): a ZIP with one PDF per student and one combined
   PDF for printing. These downloads never get the report's cover page. */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var INK = [28, 31, 38], MUTED = [94, 100, 112], RULE = [227, 224, 216], HEAD = [241, 238, 231], TRACK = [236, 233, 226];
  var BLUE = [47, 93, 138], GREEN = [46, 125, 91], RED = [179, 38, 30], AMBER = [183, 121, 31];
  var BAND_RGB = {ex: GREEN, good: BLUE, avg: AMBER, low: RED};
  var T = function (s) {
    return String(s == null ? '' : s).replace(/[\u2013\u2014\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"').replace(/\u2026/g, '...').replace(/\u00a0/g, ' ').replace(/[^\x20-\x7E\u00A1-\u00FF]/g, '');
  };
  var pc = function (p) { return p == null ? '-' : Math.round(p * 100) + '%'; };
  var num = function (v) { return v == null ? '-' : (Math.round(v * 100) / 100).toString(); };
  var pts = function (d) { var n = Math.round(Math.abs(d) * 100); return n + (n === 1 ? ' point' : ' points'); };

  // Everything a card needs, worked out once for the whole download.
  function context() {
    var ds = state.ds, opts = state.opts;
    var all = analyze(ds, Object.assign({}, opts, {group: 'all'}));
    var bySection = {};
    ds.groups.forEach(function (g) { bySection[g] = analyze(ds, Object.assign({}, opts, {group: g})); });
    return {ds: ds, opts: opts, all: all, bySection: bySection, multi: ds.groups.length > 1};
  }
  function rowOf(A, st) {
    for (var i = 0; i < A.rows.length; i++) {
      var r = A.rows[i];
      if (st.id ? r.id === st.id : (r.name === st.name && r.group === st.group)) return r;
    }
    return null;
  }

  var zeroNote = function (ctx, row) { return ctx.opts.absentZero && row.att > 0 && row.att < ctx.ds.tests.length; };
  // Plain observations about one student, strongest first.
  function notes(ctx, st, row, secA) {
    var out = [], tests = ctx.ds.tests, pass = ctx.opts.pass / 100;
    if (row.att === 0) { out.push('Did not appear for any of the ' + tests.length + ' tests.'); return out; }
    var diffs = [];
    tests.forEach(function (t, i) {
      var v = st.scores[i], avg = secA.tests[i].avgPct;
      if (v != null && avg != null) diffs.push({label: t.label, d: v / t.max - avg});
    });
    if (row.att >= 2) {
      var firstI = st.scores.findIndex(function (v) { return v != null; });
      var lastI = st.scores.length - 1 - st.scores.slice().reverse().findIndex(function (v) { return v != null; });
      var d = row.delta;
      out.push(Math.abs(d) < 0.005
        ? 'Scores held steady from ' + tests[firstI].label + ' to ' + tests[lastI].label + ' (' + pc(row.first) + ').'
        : 'Scores went ' + (d > 0 ? 'up' : 'down') + ' from ' + pc(row.first) + ' in ' + tests[firstI].label + ' to ' + pc(row.last) + ' in ' + tests[lastI].label + ', ' + (d > 0 ? 'a rise' : 'a fall') + ' of ' + pts(d) + '.');
    }
    if (diffs.length) {
      var best = diffs.reduce(function (a, b) { return b.d > a.d ? b : a; });
      var worst = diffs.reduce(function (a, b) { return b.d < a.d ? b : a; });
      var who = ctx.multi ? 'the section' : 'the class';
      if (best.d > 0.005) out.push('Best result against ' + who + ': ' + best.label + ', ' + pts(best.d) + ' above the ' + (ctx.multi ? 'section' : 'class') + ' average.');
      if (worst.d < -0.005 && worst.label !== best.label) out.push('Most room to improve: ' + worst.label + ', ' + pts(worst.d) + ' below the ' + (ctx.multi ? 'section' : 'class') + ' average.');
    }
    var missed = tests.filter(function (t, i) { return st.scores[i] == null; }).map(function (t) { return t.label; });
    var and = function (a) { return a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0]; };
    if (missed.length) out.push('Did not appear for ' + (missed.length > 4 ? missed.length + ' tests (' + missed.slice(0, 4).join(', ') + ' and others)' : and(missed)) + '.' + (zeroNote(ctx, row) ? ' Missed tests count as zero in the ranks.' : ''));
    out.push(row.avgPct + 1e-9 >= pass
      ? 'The average across attempted tests (' + pc(row.avgPct) + ') is at or above the pass mark of ' + ctx.opts.pass + '%.'
      : 'The average across attempted tests (' + pc(row.avgPct) + ') is below the pass mark of ' + ctx.opts.pass + '%.');
    return out;
  }

  // Draws one card on the current page of doc.
  function drawCard(doc, ctx, st) {
    var W = 210, M = 15, CW = W - 2 * M, y = 16, MM = 0.3528;
    var cfg = state.cfg, A = ctx.all, secA = ctx.bySection[st.group] || A;
    var row = rowOf(A, st), srow = rowOf(secA, st);
    var font = function (style, size, color) { doc.setFont('helvetica', style); doc.setFontSize(size); var c = color || INK; doc.setTextColor(c[0], c[1], c[2]); };
    var fill = function (c) { doc.setFillColor(c[0], c[1], c[2]); };
    var draw = function (c) { doc.setDrawColor(c[0], c[1], c[2]); };

    // header: logo, college, report name
    var x0 = M;
    if (cfg.logo && cfg.logo.url) {
      try { var lh = 13, lw = Math.min(30, lh * cfg.logo.w / cfg.logo.h); doc.addImage(cfg.logo.url, 'PNG', M, y - 2, lw, lw * cfg.logo.h / cfg.logo.w); x0 = M + lw + 4; } catch (e) { x0 = M; }
    }
    font('bold', 10.5, INK); doc.text(T(cfg.institution || ''), x0, y + 2, {maxWidth: CW - (x0 - M) - 45});
    font('normal', 8.5, MUTED);
    var prog = [ctx.ds.meta.program, ctx.ds.meta.batch && 'Batch ' + ctx.ds.meta.batch].filter(Boolean).join(', ');
    doc.text(T(prog || cfg.title || 'Test results'), x0, y + 7, {maxWidth: CW - (x0 - M) - 45});
    font('bold', 8.5, MUTED); doc.text('STUDENT REPORT CARD', W - M, y + 2, {align: 'right'});
    font('normal', 8.5, MUTED); doc.text(T(today()), W - M, y + 7, {align: 'right'});
    y += 13;
    draw(INK); doc.setLineWidth(0.6); doc.line(M, y, W - M, y); y += 9;

    // the student
    font('bold', 18, INK); doc.text(T(st.name), M, y);
    y += 6.5;
    font('normal', 10, MUTED);
    doc.text(T([st.id && 'Member Id ' + st.id, ctx.multi && 'Section ' + st.group].filter(Boolean).join('   |   ')), M, y);
    y += 8;

    // four figures
    var band = row.avgPct == null ? null : bandOf(row.avgPct);
    // ranks follow the page's "Count absence as zero" setting; say so when it pulls this student down
    var rankNote = zeroNote(ctx, row) ? 'absences count as zero' : '';
    var tiles = [
      ['Average score', row.avgPct == null ? '-' : pc(row.avgPct), band ? band.short : 'No tests attempted', band ? BAND_RGB[band.key] : MUTED],
      [ctx.multi ? 'Rank in section' : 'Rank', srow && row.att ? srow.rank + ' of ' + secA.kpi.N : '-', rankNote || (ctx.multi ? st.group : 'all students'), INK],
      ['Rank in batch', row.att ? row.rank + ' of ' + A.kpi.N : '-', rankNote || 'all sections', INK],
      ['Tests attempted', row.att + ' of ' + ctx.ds.tests.length, row.att === ctx.ds.tests.length ? 'every test' : (ctx.ds.tests.length - row.att) + ' missed', row.att === ctx.ds.tests.length ? GREEN : AMBER]
    ];
    if (!ctx.multi) tiles.splice(2, 1);
    var gap = 4, tw = (CW - gap * (tiles.length - 1)) / tiles.length, th = 22;
    tiles.forEach(function (t, i) {
      var x = M + i * (tw + gap);
      draw(RULE); doc.setLineWidth(0.25); fill([255, 255, 255]); doc.rect(x, y, tw, th, 'FD');
      fill(t[3]); doc.rect(x, y, tw, 1.1, 'F');
      font('normal', 8, MUTED); doc.text(T(t[0]), x + 3, y + 6.5);
      font('bold', 15, INK); doc.text(T(t[1]), x + 3, y + 14);
      font('normal', 7.5, t[3] === INK ? MUTED : t[3]); doc.text(T(t[2]), x + 3, y + 19, {maxWidth: tw - 6});
    });
    y += th + 10;

    // test by test
    var who = ctx.multi ? 'Section' : 'Class';
    font('bold', 12, INK); doc.text('Test by test', M, y);
    font('normal', 8, MUTED); doc.text('Bar: this student.  Line: ' + who.toLowerCase() + ' average.' + (ctx.multi ? '  Batch average in the last column.' : ''), W - M, y, {align: 'right'});
    y += 4;
    var cols = ctx.multi
      ? [['Test', 30], ['', CW - 30 - 22 - 16 - 18 - 18], ['Marks', 22], ['Score', 16], [who, 18], ['Batch', 18]]
      : [['Test', 34], ['', CW - 34 - 24 - 18 - 20], ['Marks', 24], ['Score', 18], [who, 20]];
    var n = ctx.ds.tests.length, rh = n > 16 ? 5.2 : n > 10 ? 6.2 : 7.4;
    fill(HEAD); doc.rect(M, y, CW, 6.5, 'F');
    font('bold', 8, INK);
    var cx = M;
    cols.forEach(function (c, i) { if (c[0]) doc.text(c[0], i === 0 ? cx + 2 : cx + c[1] - 2, y + 4.4, {align: i === 0 ? 'left' : 'right'}); cx += c[1]; });
    y += 6.5;
    ctx.ds.tests.forEach(function (t, i) {
      var v = st.scores[i], p = v == null ? null : v / t.max, sAvg = secA.tests[i].avgPct, bAvg = A.tests[i].avgPct;
      if (i % 2 === 1) { fill([250, 249, 246]); doc.rect(M, y, CW, rh, 'F'); }
      var cx2 = M, mid = y + rh / 2 + 1.1;
      font('normal', 8.5, INK); doc.text(T(t.label), cx2 + 2, mid, {maxWidth: cols[0][1] - 3}); cx2 += cols[0][1];
      // bar with the average line
      var bw = cols[1][1] - 6, bx = cx2 + 3, bh = Math.min(3.6, rh - 2.4);
      fill(TRACK); doc.rect(bx, mid - 1.1 - bh / 2 - 0.2, bw, bh, 'F');
      if (p != null) { var b = bandOf(p); fill(BAND_RGB[b.key]); doc.rect(bx, mid - 1.1 - bh / 2 - 0.2, Math.max(0.6, bw * Math.min(1, Math.max(0, p))), bh, 'F'); }
      if (sAvg != null) { var lx = bx + bw * Math.min(1, sAvg); draw(INK); doc.setLineWidth(0.45); doc.line(lx, mid - 1.1 - bh / 2 - 1.3, lx, mid - 1.1 + bh / 2 + 0.9); }
      cx2 += cols[1][1];
      font('normal', 8.5, INK); doc.text(v == null ? 'Absent' : num(v) + ' / ' + num(t.max), cx2 + cols[2][1] - 2, mid, {align: 'right'}); cx2 += cols[2][1];
      font('bold', 8.5, p == null ? MUTED : INK); doc.text(pc(p), cx2 + cols[3][1] - 2, mid, {align: 'right'}); cx2 += cols[3][1];
      font('normal', 8.5, MUTED); doc.text(pc(sAvg), cx2 + cols[4][1] - 2, mid, {align: 'right'}); cx2 += cols[4][1];
      if (ctx.multi) { doc.text(pc(bAvg), cx2 + cols[5][1] - 2, mid, {align: 'right'}); }
      y += rh;
    });
    draw(RULE); doc.setLineWidth(0.25); doc.line(M, y, W - M, y);
    y += 10;

    // observations
    font('bold', 12, INK); doc.text('What stands out', M, y); y += 6;
    notes(ctx, st, row, secA).forEach(function (s) {
      font('normal', 9.5, INK);
      var ls = doc.splitTextToSize(T(s), CW - 6), lh = 9.5 * MM * 1.4;
      fill(INK); doc.circle(M + 1.2, y - 1.1, 0.65, 'F');
      doc.text(ls, M + 5, y, {lineHeightFactor: 1.4});
      y += ls.length * lh + 2;
    });

    // footer
    var H = 297;
    draw(RULE); doc.setLineWidth(0.25); doc.line(M, H - 16, W - M, H - 16);
    font('normal', 7.8, MUTED);
    var by = (cfg.preparedBy || '').trim();
    doc.text(T('Pass mark ' + ctx.opts.pass + '% of maximum marks.' + (by ? '  Prepared by ' + by + '.' : '')), M, H - 11);
    doc.text(T('Averages count students who appeared for that test.'), M, H - 7);
    doc.text('CodeTantra Reports', W - M, H - 11, {align: 'right'});
  }

  function newDoc() { return new window.jspdf.jsPDF({unit: 'mm', format: 'a4', compress: true}); }
  function cardFile(st) { return 'report-card-' + [st.id, st.name].filter(Boolean).map(slug).join('-') + '.pdf'; }
  function setMeta(doc, title) { doc.setProperties({title: T(title), creator: 'CodeTantra Reports', subject: 'Student report card'}); }

  function findStudent(text) {
    var q = String(text || '').trim().toLowerCase(); if (!q || !state.ds) return null;
    var list = state.ds.students;
    // "Name (Member Id)" as offered in the list, then an exact Member Id or name, then a unique partial match
    var m = /\(([^()]+)\)\s*$/.exec(q), idq = m ? m[1].trim() : q;
    var hit = list.filter(function (s) { return s.id && s.id.toLowerCase() === idq; });
    if (!hit.length) hit = list.filter(function (s) { return s.name.toLowerCase() === q.replace(/\s*\([^()]*\)\s*$/, ''); });
    if (!hit.length) hit = list.filter(function (s) { return s.name.toLowerCase().indexOf(q) >= 0 || (s.id && s.id.toLowerCase().indexOf(q) >= 0); });
    return hit.length === 1 ? hit[0] : hit.length ? {many: hit.length} : null;
  }

  async function one() {
    var msg = $('#rcMsg'), st = findStudent($('#rcStudent').value);
    msg.textContent = '';
    if (!st) { msg.textContent = 'No student matches that name or Member Id.'; return; }
    if (st.many) { msg.textContent = st.many + ' students match. Pick one from the list, or type the Member Id.'; return; }
    var doc = newDoc(); drawCard(doc, context(), st); setMeta(doc, st.name + ' report card');
    await saveFile(cardFile(st), doc.output('blob'));
  }

  async function many() {
    var btn = $('#btnCards'), msg = $('#rcMsg');
    msg.textContent = '';
    if (typeof JSZip === 'undefined') { toast('The ZIP tools did not load. Reload the page and try again.'); return; }
    var ctx = context(), g = state.opts.group;
    var list = ctx.ds.students.filter(function (s) { return g === 'all' || s.group === g; })
      .slice().sort(function (a, b) { return natural(a.group, b.group) || natural(a.name, b.name); });
    if (!list.length) return;
    var old = btn.textContent; btn.disabled = true;
    try {
      var zip = new JSZip(), folder = zip.folder('students'), book = newDoc();
      for (var i = 0; i < list.length; i++) {
        if (i % 10 === 0) { btn.textContent = 'Preparing card ' + (i + 1) + ' of ' + list.length + '\u2026'; await new Promise(function (r) { setTimeout(r, 0); }); }
        var d = newDoc(); drawCard(d, ctx, list[i]); setMeta(d, list[i].name + ' report card');
        folder.file(cardFile(list[i]), d.output('arraybuffer'));
        if (i) book.addPage();
        drawCard(book, ctx, list[i]);
      }
      var scope = g === 'all' ? 'all-students' : slug(g);
      setMeta(book, 'Report cards, ' + (g === 'all' ? 'all students' : g));
      zip.file('report-cards-' + scope + '-for-printing.pdf', book.output('arraybuffer'));
      btn.textContent = 'Packing the ZIP\u2026';
      var blob = await zip.generateAsync({type: 'blob', compression: 'DEFLATE'});
      await saveFile('report-cards-' + scope + '-' + isoDate() + '.zip', blob);
    } catch (e) { console.error(e); toast('The report cards could not be created. Try again.'); }
    finally { btn.disabled = false; btn.textContent = old; }
  }

  // the student list and the button label follow the file and the Section chosen above
  function sync() {
    if (!state.ds) return;
    var g = state.opts.group, list = state.ds.students.filter(function (s) { return g === 'all' || s.group === g; });
    $('#rcList').innerHTML = state.ds.students.map(function (s) { return '<option value="' + esc(s.name + (s.id ? ' (' + s.id + ')' : '')) + '">'; }).join('');
    $('#btnCards').textContent = 'Download cards for ' + (g === 'all' ? 'all ' + list.length + ' students' : g + ' (' + list.length + ')') + ' (ZIP)';
  }

  window.CTReportCards = {one: one, many: many, sync: sync, drawCard: drawCard, context: context, findStudent: findStudent};
  document.addEventListener('DOMContentLoaded', function () {
    $('#btnCard').addEventListener('click', one);
    $('#btnCards').addEventListener('click', many);
    $('#rcStudent').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); one(); } });
  });
})();
