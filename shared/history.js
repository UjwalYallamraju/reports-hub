/* CodeTantra Reports: semester history, kept in this browser on this computer only.
   <script src="RELATIVE/shared/history.js"></script>  (in <head>; the tool attaches when its script runs)

   A tool attaches with CTHistory.attach({tool, slot, entry}):
     tool   'single' | 'section' | 'cutoff' | 'course'
     slot() the element the "Semester history" panel goes in (it is moved back there if the page redraws)
     peek()  cheap: {title, scope} of the report on screen, or null (used to keep the Save button current)
     entry() the full report on screen, or null when there is none (used when saving):
       {title, date ('YYYY-MM-DD' or ''), scope, files: [names],
        metrics: [{key, label, kind: 'pct' | 'count'}], overall: {key: value},
        sections: [{name, values: {key: value}}],
        valueLabel: 'Score %', students: [{id, name, section, value (0-100 or null), status}]}
   Nothing is saved until "Save to semester history" is pressed. Saved reports are listed, drawn as a
   trend over the semester (overall and per section), and a student can be looked up across them.
   "Download history file" writes every tool's history to one file that "Load history file" reads on
   another computer. Storage is IndexedDB ('ctr-history'), which holds far more than localStorage. */
(function () {
  'use strict';
  var DB = 'ctr-history', STORE = 'entries', KIND = 'codetantra-reports-semester-history';
  var TOOL_NAME = {single: 'Single test report', section: 'Section-wise analysis', cutoff: 'Sectional cut-off report', course: 'Course progress insights'};
  var LINES = {light: ['#2F5D8A', '#2E7D5B', '#B7791F', '#2B7A8C', '#8A5A2B', '#5E6470', '#6B7A2E', '#9C4A2E'],
               dark: ['#7FA6CF', '#6DBE95', '#D9A441', '#6FB7C7', '#C9946A', '#A3A7AE', '#A9B86A', '#D98B6E']};

  /* ---------- storage ---------- */
  var dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (ok, no) {
      if (!window.indexedDB) { no(new Error('This browser cannot keep a history.')); return; }
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { var s = r.result.createObjectStore(STORE, {keyPath: 'id'}); s.createIndex('tool', 'tool'); };
      r.onsuccess = function () { ok(r.result); };
      r.onerror = function () { no(r.error); };
    });
    return dbp;
  }
  function tx(mode, fn) {
    return db().then(function (d) {
      return new Promise(function (ok, no) {
        var t = d.transaction(STORE, mode), s = t.objectStore(STORE), out = fn(s);
        t.oncomplete = function () { ok(out && out.result !== undefined ? out.result : out); };
        t.onerror = function () { no(t.error); };
      });
    });
  }
  function list(tool) { return tx('readonly', function (s) { return tool ? s.index('tool').getAll(tool) : s.getAll(); }).then(sortEntries); }
  function put(e) { return tx('readwrite', function (s) { s.put(e); }); }
  function del(id) { return tx('readwrite', function (s) { s.delete(id); }); }
  function when(e) { return e.date || (e.savedAt || '').slice(0, 10); }
  function sortEntries(a) { return (a || []).sort(function (x, y) { return when(x) < when(y) ? -1 : when(x) > when(y) ? 1 : (x.savedAt < y.savedAt ? -1 : 1); }); }

  /* ---------- helpers ---------- */
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]; }); };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var fmtDate = function (iso) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || ''); return m ? (+m[3]) + ' ' + MON[+m[2] - 1] + ' ' + m[1] : ''; };
  var fmtVal = function (v, kind) { return v == null || isNaN(v) ? '-' : kind === 'pct' ? Math.round(v) + '%' : String(Math.round(v * 10) / 10); };
  var dark = function () { return document.documentElement.getAttribute('data-mode') === 'dark'; };
  // any date the tools show ("12-11-2026", "22 December 2026", "2026-11-12") as YYYY-MM-DD, or ''
  function isoDate(s) {
    s = String(s || '').trim(); var m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return m[1] + '-' + m[2] + '-' + m[3];
    if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/.exec(s))) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    var t = Date.parse(s); if (!isNaN(t)) { var d = new Date(t); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
    return '';
  }
  function stKey(s) { return String(s.id || '').trim().toLowerCase() || 'name:' + String(s.name || '').trim().toLowerCase(); }

  /* ---------- the trend chart (SVG) ---------- */
  function chart(entries, metric) {
    var W = 720, H = 250, L = 46, R = 16, T = 16, B = 48, cw = W - L - R, ch = H - T - B, pal = LINES[dark() ? 'dark' : 'light'];
    var ink = dark() ? '#ECEAE4' : '#1C1F26', mut = dark() ? '#A3A7AE' : '#5E6470', grid = dark() ? '#2C3038' : '#E3E0D8';
    var names = [];
    entries.forEach(function (e) { (e.sections || []).forEach(function (s) { if (names.indexOf(s.name) < 0) names.push(s.name); }); });
    if (names.length > pal.length) names = names.slice(0, pal.length);
    var val = function (e, name) { var s = name == null ? e.overall : ((e.sections || []).filter(function (x) { return x.name === name; })[0] || {}).values; var v = s ? s[metric.key] : null; return v == null || isNaN(v) ? null : +v; };
    var all = []; entries.forEach(function (e) { all.push(val(e, null)); names.forEach(function (n) { all.push(val(e, n)); }); });
    all = all.filter(function (v) { return v != null; });
    var top = metric.kind === 'pct' ? 100 : Math.max(1, Math.ceil(Math.max.apply(null, all.concat([0])) * 1.1));
    var x = function (i) { return L + (entries.length === 1 ? cw / 2 : cw * i / (entries.length - 1)); };
    var y = function (v) { return T + ch - ch * v / top; };
    var out = ['<div class="ct-scroll"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(metric.label) + ' in each saved report" style="width:100%;max-width:760px;min-width:540px;height:auto;display:block">'];
    for (var k = 0; k <= 4; k++) {
      var gv = top * k / 4, gy = y(gv);
      out.push('<line x1="' + L + '" x2="' + (W - R) + '" y1="' + gy + '" y2="' + gy + '" stroke="' + grid + '" stroke-width="1"/>');
      out.push('<text x="' + (L - 8) + '" y="' + (gy + 4) + '" text-anchor="end" font-size="11" fill="' + mut + '">' + esc(fmtVal(gv, metric.kind)) + '</text>');
    }
    entries.forEach(function (e, i) {
      var name = e.label || e.title, lab = name.length > 16 ? name.slice(0, 15) + '\u2026' : name;
      // the first and last labels lean inwards so they are not cut off at the edges
      var anc = entries.length > 1 && i === 0 ? 'start' : entries.length > 1 && i === entries.length - 1 ? 'end' : 'middle';
      var lx = anc === 'start' ? x(i) - 6 : anc === 'end' ? x(i) + 6 : x(i);
      out.push('<text x="' + lx + '" y="' + (H - B + 18) + '" text-anchor="' + anc + '" font-size="11" fill="' + ink + '">' + esc(lab) + '</text>');
      out.push('<text x="' + lx + '" y="' + (H - B + 33) + '" text-anchor="' + anc + '" font-size="10.5" fill="' + mut + '">' + esc(fmtDate(when(e))) + '</text>');
    });
    var line = function (name, color, width, labels) {
      var pts = entries.map(function (e, i) { var v = val(e, name); return v == null ? null : [x(i), y(v), v]; });
      var d = '', on = false;
      pts.forEach(function (p) { if (!p) { on = false; return; } d += (on ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1) + ' '; on = true; });
      if (d) out.push('<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="' + width + '" stroke-linejoin="round" stroke-linecap="round"/>');
      pts.forEach(function (p) {
        if (!p) return;
        out.push('<circle cx="' + p[0] + '" cy="' + p[1] + '" r="' + (width > 2 ? 4 : 3) + '" fill="' + color + '"/>');
        if (labels) out.push('<text x="' + p[0] + '" y="' + (p[1] - 9) + '" text-anchor="middle" font-size="11.5" font-weight="700" fill="' + color + '">' + esc(fmtVal(p[2], metric.kind)) + '</text>');
      });
    };
    names.forEach(function (n, i) { line(n, pal[i], 1.6, false); });
    line(null, ink, 2.6, true);
    out.push('</svg></div>');
    var legend = '<div class="ct-hist-legend"><span><i style="background:' + ink + '"></i>All</span>' + names.map(function (n, i) { return '<span><i style="background:' + pal[i] + '"></i>' + esc(n) + '</span>'; }).join('') + '</div>';
    return out.join('') + legend;
  }

  /* ---------- look ---------- */
  function style() {
    if (document.getElementById('ct-hist-css')) return;
    var st = document.createElement('style'); st.id = 'ct-hist-css';
    st.textContent =
      '.ct-hist{margin:28px 0 8px;padding:22px 22px 18px;border:1px solid #E3E0D8;border-radius:8px;background:#FFFFFF;color:#1C1F26;font-size:14px;line-height:1.5}' +
      '.ct-hist h2{font-size:19px;margin:0 0 4px;font-weight:700}.ct-hist h3{font-size:15px;margin:22px 0 8px;font-weight:700}' +
      '.ct-hist .ct-note{color:#5E6470;font-size:13px;margin:0 0 14px;max-width:60em}' +
      '.ct-hist-save{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;margin:6px 0 4px}' +
      '.ct-hist input[type=text],.ct-hist input[type=search],.ct-hist select{font:inherit;font-size:14px;padding:7px 10px;border:1px solid #D6D2C8;border-radius:6px;background:#FFFFFF;color:#1C1F26;min-width:0}' +
      '.ct-hist input[type=text]{flex:1;min-width:220px}' +
      '.ct-hist .ct-btn{font:inherit;font-size:14px;font-weight:600;padding:8px 14px;border-radius:6px;cursor:pointer;border:1px solid #C2410C;background:#C2410C;color:#FFFFFF}' +
      '.ct-hist .ct-btn:hover{background:#A8380A;border-color:#A8380A}.ct-hist .ct-btn[disabled]{opacity:.45;cursor:not-allowed}' +
      '.ct-hist .ct-btn.alt{background:transparent;color:#C2410C}.ct-hist .ct-btn.alt:hover{background:#FBEFE7}' +
      '.ct-hist .ct-link{background:none;border:0;padding:0;font:inherit;font-size:13px;font-weight:600;color:#C2410C;cursor:pointer;text-decoration:underline;text-underline-offset:2px}' +
      '.ct-hist .ct-btn:focus-visible,.ct-hist .ct-link:focus-visible{outline:2px solid #C2410C;outline-offset:2px}' +
      '.ct-hist .ct-status{font-size:13px;color:#2E7D5B;font-weight:600;min-height:1em}.ct-hist .ct-status.err{color:#B3261E}' +
      '.ct-hist .ct-empty{padding:16px;border:1px dashed #D6D2C8;border-radius:6px;color:#5E6470;margin-top:12px}' +
      '.ct-hist-legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12.5px;color:#5E6470;margin:6px 0 0 4px}.ct-hist-legend i{display:inline-block;width:14px;height:3px;border-radius:2px;margin-right:6px;vertical-align:middle}' +
      '.ct-hist .ct-scroll{overflow-x:auto}.ct-hist table{width:100%;border-collapse:collapse;font-size:13px}' +
      '.ct-hist th{text-align:left;font-weight:600;background:#F1EEE7;padding:7px 9px;white-space:nowrap}.ct-hist td{padding:7px 9px;border-top:1px solid #E3E0D8;vertical-align:top}' +
      '.ct-hist .num{text-align:right;font-variant-numeric:tabular-nums}.ct-hist small{color:#5E6470}' +
      '.ct-hist .ct-row{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}' +
      '.ct-hist .ct-up{color:#2E7D5B;font-weight:600}.ct-hist .ct-down{color:#B3261E;font-weight:600}' +
      '.ct-hist .ct-tools{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;margin-top:18px;padding-top:14px;border-top:1px solid #E3E0D8}' +
      'html[data-mode="dark"] .ct-hist{background:#1C1F25;border-color:#2C3038;color:#ECEAE4}' +
      'html[data-mode="dark"] .ct-hist .ct-note,html[data-mode="dark"] .ct-hist small,html[data-mode="dark"] .ct-hist-legend,html[data-mode="dark"] .ct-hist .ct-empty{color:#A3A7AE}' +
      'html[data-mode="dark"] .ct-hist input,html[data-mode="dark"] .ct-hist select{background:#15171C;color:#ECEAE4;border-color:#3A3F48}' +
      'html[data-mode="dark"] .ct-hist th{background:#23262D}html[data-mode="dark"] .ct-hist td,html[data-mode="dark"] .ct-hist .ct-tools{border-color:#2C3038}' +
      'html[data-mode="dark"] .ct-hist .ct-btn{background:#F08A4B;border-color:#F08A4B;color:#15171C}html[data-mode="dark"] .ct-hist .ct-btn:hover{background:#F4A06E}' +
      'html[data-mode="dark"] .ct-hist .ct-btn.alt{background:transparent;color:#F08A4B}html[data-mode="dark"] .ct-hist .ct-btn.alt:hover{background:#2A2018}' +
      'html[data-mode="dark"] .ct-hist .ct-link{color:#F08A4B}html[data-mode="dark"] .ct-hist .ct-empty{border-color:#3A3F48}' +
      'html[data-mode="dark"] .ct-hist .ct-up{color:#6DBE95}html[data-mode="dark"] .ct-hist .ct-down{color:#E2716A}html[data-mode="dark"] .ct-hist .ct-status{color:#6DBE95}' +
      '@media print{.ct-hist{display:none}}';
    document.head.appendChild(st);
  }

  /* ---------- the panel ---------- */
  var A = null;            // the attached tool
  var panel = null, ui = {metric: null, student: ''}, entries = [], lastTitle = null;
  function build() {
    style();
    panel = document.createElement('section');
    panel.className = 'ct-hist'; panel.id = 'semester-history'; panel.setAttribute('data-feature', 'history'); panel.setAttribute('aria-labelledby', 'ct-hist-h');
    panel.innerHTML =
      '<h2 id="ct-hist-h">Semester history</h2>' +
      '<p class="ct-note">Save each report here to see how results change over the semester. Saved reports, including student names and scores, are kept in this browser on this computer only. Use "Download history file" to keep a copy or move it to another computer.</p>' +
      '<div class="ct-hist-save"><label class="ct-sr" for="ct-hist-label" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Name for this saved report</label>' +
      '<input type="text" id="ct-hist-label" placeholder="Name for this saved report" autocomplete="off">' +
      '<button type="button" class="ct-btn" id="ct-hist-save">Save to semester history</button></div>' +
      '<div class="ct-status" id="ct-hist-status" role="status" aria-live="polite"></div>' +
      '<div id="ct-hist-body"></div>' +
      '<div class="ct-tools"><button type="button" class="ct-link" id="ct-hist-export">Download history file</button>' +
      '<button type="button" class="ct-link" id="ct-hist-import">Load history file</button>' +
      '<button type="button" class="ct-link" id="ct-hist-clear">Clear this tool\'s history</button>' +
      '<input type="file" id="ct-hist-file" accept=".json,application/json" hidden data-extra-file></div>';
    panel.querySelector('#ct-hist-save').addEventListener('click', save);
    panel.querySelector('#ct-hist-label').addEventListener('keydown', function (e) { if (e.key === 'Enter') save(); });
    panel.querySelector('#ct-hist-export').addEventListener('click', exportFile);
    panel.querySelector('#ct-hist-import').addEventListener('click', function () { panel.querySelector('#ct-hist-file').click(); });
    panel.querySelector('#ct-hist-file').addEventListener('change', function (e) { var f = e.target.files[0]; e.target.value = ''; if (f) importFile(f); });
    panel.querySelector('#ct-hist-clear').addEventListener('click', clearTool);
    panel.addEventListener('change', function (e) {
      if (e.target.id === 'ct-hist-metric') { ui.metric = e.target.value; draw(); var m = panel.querySelector('#ct-hist-metric'); if (m) m.focus(); }
    });
    panel.addEventListener('input', function (e) { if (e.target.id === 'ct-hist-student') { ui.student = e.target.value; drawStudent(); } });
    panel.addEventListener('click', function (e) {
      var d = e.target.closest('[data-del]'); if (!d) return;
      var id = d.getAttribute('data-del'), name = d.getAttribute('data-name');
      if (d.getAttribute('data-sure') !== '1') { d.setAttribute('data-sure', '1'); d.textContent = 'Press again to remove'; return; }
      del(id).then(function () { status('Removed "' + name + '".'); refresh(); });
    });
  }
  function status(t, err) { var s = panel.querySelector('#ct-hist-status'); s.textContent = t || ''; s.className = 'ct-status' + (err ? ' err' : ''); }
  function current() { try { return A.entry(); } catch (e) { console.error(e); return null; } }
  // keep the panel in its slot and the Save button in step with the report on screen
  function place() {
    if (!A) return;
    var slot = A.slot(); if (!slot) return;
    if (panel.parentNode !== slot) slot.appendChild(panel);
    var e = null; try { e = A.peek ? A.peek() : A.entry(); } catch (x) { e = null; }
    var btn = panel.querySelector('#ct-hist-save'), lab = panel.querySelector('#ct-hist-label');
    btn.disabled = !e;
    panel.hidden = !e && !entries.length;   // an empty upload page with nothing saved shows no panel
    btn.title = e ? '' : 'Open a report first';
    var t = e ? e.title + (e.scope && e.scope !== 'All' ? ', ' + e.scope : '') : '';
    if (t !== lastTitle) { lab.value = t; lastTitle = t; }
  }
  function refresh() { return list(A.tool).then(function (es) { entries = es; draw(); place(); }, function (err) { status(err.message || 'The history could not be opened.', true); }); }

  function draw() {
    var body = panel.querySelector('#ct-hist-body');
    if (!entries.length) { body.innerHTML = '<div class="ct-empty">Nothing saved yet. Open a report and press "Save to semester history". Two or more saved reports show a trend.</div>'; return; }
    var metrics = entries[entries.length - 1].metrics || [];
    if (!ui.metric || !metrics.some(function (m) { return m.key === ui.metric; })) ui.metric = (metrics.filter(function (m) { return m.kind === 'pct'; })[0] || metrics[0] || {}).key;
    var metric = metrics.filter(function (m) { return m.key === ui.metric; })[0];
    var h = '';
    if (entries.length >= 2 && metric) {
      h += '<h3>Trend</h3><div class="ct-row"><label for="ct-hist-metric">Show</label><select id="ct-hist-metric">' +
        metrics.map(function (m) { return '<option value="' + esc(m.key) + '"' + (m.key === ui.metric ? ' selected' : '') + '>' + esc(m.label) + '</option>'; }).join('') + '</select></div>' +
        chart(entries, metric) + change(metric);
    }
    h += '<h3>Saved reports (' + entries.length + ')</h3><div class="ct-scroll"><table><thead><tr><th>Date</th><th>Report</th>' +
      metrics.map(function (m) { return '<th class="num">' + esc(m.label) + '</th>'; }).join('') + '<th></th></tr></thead><tbody>' +
      entries.map(function (e) {
        return '<tr><td>' + esc(fmtDate(when(e))) + '</td><td>' + esc(e.label || e.title) + (e.files && e.files.filter(function (f) { return f !== e.title && f !== e.label; }).length ? '<br><small>' + esc(e.files.join(', ')) + '</small>' : '') + '</td>' +
          metrics.map(function (m) { return '<td class="num">' + esc(fmtVal((e.overall || {})[m.key], m.kind)) + '</td>'; }).join('') +
          '<td><button type="button" class="ct-link" data-del="' + esc(e.id) + '" data-name="' + esc(e.label || e.title) + '">Remove</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    var names = {};
    entries.forEach(function (e) { (e.students || []).forEach(function (s) { var k = stKey(s); if (!names[k]) names[k] = s.name + (s.id ? ' (' + s.id + ')' : ''); }); });
    h += '<h3>One student across saved reports</h3><div class="ct-row"><label for="ct-hist-student">Student</label>' +
      '<input type="search" id="ct-hist-student" list="ct-hist-names" placeholder="Name or Member Id" autocomplete="off" value="' + esc(ui.student) + '" style="min-width:240px">' +
      '<datalist id="ct-hist-names">' + Object.keys(names).slice(0, 5000).map(function (k) { return '<option value="' + esc(names[k]) + '">'; }).join('') + '</datalist></div>' +
      '<div id="ct-hist-one"></div>';
    body.innerHTML = h;
    drawStudent();
  }
  // a sentence on the overall change from the first to the last saved report
  function change(metric) {
    var vals = entries.map(function (e) { var v = (e.overall || {})[metric.key]; return v == null || isNaN(v) ? null : +v; });
    var fi = vals.findIndex(function (v) { return v != null; }), li = vals.length - 1 - vals.slice().reverse().findIndex(function (v) { return v != null; });
    if (fi < 0 || li <= fi) return '';
    var d = vals[li] - vals[fi], unit = metric.kind === 'pct' ? ' points' : '';
    var size = Math.round(Math.abs(d) * 10) / 10;
    var txt = size === 0 ? 'No change' : (d > 0 ? '<span class="ct-up">Up ' : '<span class="ct-down">Down ') + size + unit + '</span>';
    return '<p class="ct-note" style="margin-top:8px">' + txt + ' in ' + esc(metric.label.toLowerCase()) + ' from ' + esc(entries[fi].label || entries[fi].title) + ' (' + esc(fmtVal(vals[fi], metric.kind)) + ') to ' +
      esc(entries[li].label || entries[li].title) + ' (' + esc(fmtVal(vals[li], metric.kind)) + ').</p>';
  }
  function drawStudent() {
    var box = panel.querySelector('#ct-hist-one'); if (!box) return;
    var q = ui.student.trim().toLowerCase();
    if (!q) { box.innerHTML = ''; return; }
    var m = /\(([^()]+)\)\s*$/.exec(q), idq = m ? m[1].trim() : q, nq = q.replace(/\s*\([^()]*\)\s*$/, '');
    var found = null, many = {};
    entries.forEach(function (e) {
      (e.students || []).forEach(function (s) {
        var id = String(s.id || '').toLowerCase(), nm = String(s.name || '').toLowerCase();
        if ((id && id === idq) || nm === nq) found = found || stKey(s);
        else if ((id && id.indexOf(q) >= 0) || nm.indexOf(q) >= 0) many[stKey(s)] = 1;
      });
    });
    if (!found) { var n = Object.keys(many).length; if (n === 1) found = Object.keys(many)[0]; else { box.innerHTML = '<p class="ct-note">' + (n ? n + ' students match. Pick one from the list.' : 'No saved report has a student with that name or Member Id.') + '</p>'; return; } }
    var rows = entries.map(function (e) {
      var s = (e.students || []).filter(function (x) { return stKey(x) === found; })[0];
      return {e: e, s: s};
    });
    var vl = (entries[entries.length - 1].valueLabel || 'Score %');
    var seen = rows.filter(function (r) { return r.s; }), first = seen[0];
    box.innerHTML = '<p class="ct-note" style="margin:6px 0">' + esc(first.s.name) + (first.s.id ? ' (' + esc(first.s.id) + ')' : '') + (first.s.section ? ', ' + esc(first.s.section) : '') +
      ': in ' + seen.length + ' of ' + entries.length + ' saved reports.</p>' +
      '<div class="ct-scroll"><table><thead><tr><th>Date</th><th>Report</th><th class="num">' + esc(vl) + '</th><th class="num">Change</th><th>Result</th></tr></thead><tbody>' +
      rows.map(function (r, i) {
        var prev = null; for (var j = i - 1; j >= 0; j--) if (rows[j].s && rows[j].s.value != null) { prev = rows[j].s.value; break; }
        var v = r.s ? r.s.value : null, d = v != null && prev != null ? v - prev : null;
        return '<tr><td>' + esc(fmtDate(when(r.e))) + '</td><td>' + esc(r.e.label || r.e.title) + '</td><td class="num">' + (r.s ? esc(fmtVal(v, 'pct')) : '<small>not in this report</small>') + '</td>' +
          '<td class="num">' + (d == null ? '' : '<span class="' + (d > 0.05 ? 'ct-up' : d < -0.05 ? 'ct-down' : '') + '">' + (d > 0 ? '+' : '') + Math.round(d) + '</span>') + '</td>' +
          '<td>' + (r.s ? esc(r.s.status || '') : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  /* ---------- save, remove, backup ---------- */
  function save() {
    var e = current(); if (!e) { status('Open a report first.', true); return; }
    var label = panel.querySelector('#ct-hist-label').value.trim() || e.title;
    var date = isoDate(e.date) || new Date().toISOString().slice(0, 10);
    var same = entries.filter(function (x) { return x.title === e.title && when(x) === date && (x.scope || '') === (e.scope || ''); })[0];
    var rec = {
      id: same ? same.id : A.tool + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      tool: A.tool, savedAt: new Date().toISOString(), date: date, title: e.title, label: label, scope: e.scope || '',
      files: e.files || [], metrics: e.metrics || [], overall: e.overall || {}, sections: e.sections || [],
      valueLabel: e.valueLabel || 'Score %', students: (e.students || []).map(function (s) {
        return {id: s.id || '', name: s.name || '', section: s.section || '', value: s.value == null || isNaN(s.value) ? null : Math.round(s.value * 10) / 10, status: s.status || ''};
      })
    };
    put(rec).then(function () {
      status(same ? 'Updated the saved copy of "' + label + '".' : 'Saved "' + label + '" to the semester history.');
      refresh();
    }, function (err) { status('Could not save: ' + (err && err.message || err), true); });
  }
  function exportFile() {
    list().then(function (all) {
      if (!all.length) { status('There is nothing saved to download yet.', true); return; }
      var blob = new Blob([JSON.stringify({kind: KIND, version: 1, exportedAt: new Date().toISOString(), entries: all}, null, 1)], {type: 'application/json'});
      var a = document.createElement('a'), u = URL.createObjectURL(blob);
      a.href = u; a.download = 'codetantra-reports-history-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
      status('Downloaded the history file (' + all.length + ' saved report' + (all.length === 1 ? '' : 's') + ', all tools).');
    });
  }
  function importFile(f) {
    var r = new FileReader();
    r.onload = function () {
      var data; try { data = JSON.parse(r.result); } catch (e) { data = null; }
      if (!data || data.kind !== KIND || !Array.isArray(data.entries)) { status(f.name + ' is not a CodeTantra Reports history file.', true); return; }
      var ok = data.entries.filter(function (e) { return e && e.id && TOOL_NAME[e.tool] && e.title; });
      Promise.all(ok.map(put)).then(function () {
        var here = ok.filter(function (e) { return e.tool === A.tool; }).length;
        status('Loaded ' + ok.length + ' saved report' + (ok.length === 1 ? '' : 's') + ' (' + here + ' for this tool). Reports already here with the same identity were replaced.');
        refresh();
      });
    };
    r.readAsText(f);
  }
  function clearTool() {
    var b = panel.querySelector('#ct-hist-clear');
    if (b.getAttribute('data-sure') !== '1') { b.setAttribute('data-sure', '1'); b.textContent = 'Press again to clear ' + entries.length + ' saved report' + (entries.length === 1 ? '' : 's'); return; }
    b.removeAttribute('data-sure'); b.textContent = 'Clear this tool\'s history';
    Promise.all(entries.map(function (e) { return del(e.id); })).then(function () { status('Cleared this tool\'s history.'); refresh(); });
  }

  window.CTHistory = {
    attach: function (adapter) {
      A = adapter; build();
      var go = function () {
        place(); refresh();
        var q = false;
        new MutationObserver(function (ms) {
          // changes inside the panel itself need no check
          if (ms.every(function (m) { return panel.contains(m.target) && m.target !== panel; })) return;
          if (!q) { q = true; setTimeout(function () { q = false; place(); }, 300); }
        }).observe(document.body, {childList: true, subtree: true, characterData: true});
        new MutationObserver(function () { draw(); }).observe(document.documentElement, {attributes: true, attributeFilter: ['data-mode']});
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go();
    },
    refresh: function () { if (A) { place(); } },
    list: list, isoDate: isoDate
  };
})();
