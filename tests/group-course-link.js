/* CodeTantra Reports: compare course progress with test scores in the Group-wise tests report.
   Loaded after the page's own script; uses its state, analyze(), heat(), esc(), natural(), keepIds(),
   CTReadBook(), toast() and the PDF helpers passed in from buildPdf().

   Add a CodeTantra course progress export (Member Id, Name, Groups, one column per course with a
   completion % or "--" when the course is not enabled). Students are matched by Member Id, or by name
   when it is unique. Each course is compared with related tests (found from the names, for example
   "Aptitude Training" with "AptitudeTraining-Test-04"; changeable on the page) or with all tests:
   - the average test score of students who have not started the course, have done under half, half or
     more, or all of it;
   - one plain sentence per course;
   - "Behind on both": students below the pass mark in the related tests with under half the course done.
   The figures show what goes together, not what causes what; the report says so. */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var BANDS = [
    {key: 'none', label: 'Not started', test: function (v) { return v <= 0; }},
    {key: 'some', label: 'Under half', test: function (v) { return v > 0 && v < 50; }},
    {key: 'half', label: 'Half or more', test: function (v) { return v >= 50 && v < 100; }},
    {key: 'done', label: 'Completed', test: function (v) { return v >= 100; }}
  ];
  var MIN_GROUP = 5;   // fewer students than this on either side: too few to compare

  /* ---------- reading the course file ---------- */
  var ID_RE = /^(member\s*id|student\s*id|user\s*id|id|roll\s*(no|number)?\.?|reg(istration)?\.?\s*(no|number)\.?)$/i;
  var SKIP_RE = /^(s\.?\s*no\.?|sl\.?\s*no\.?|serial|name|full\s*name|student\s*name|e-?mail|email\s*id|groups?|section|batch(es)?|branch|class|status|created|last\s*login)/i;
  function splitCourse(h) {
    var s = String(h).replace(/\s*\(%\)\s*$/, '').trim(), i = s.indexOf(' - ');
    if (i < 0) return {label: s, code: ''};
    var a = s.slice(0, i).trim(), b = s.slice(i + 3).trim(), isCode = function (t) { return /^[A-Za-z]{0,6}[-_.]?\d[\w.-]{0,10}$/.test(t); };
    return isCode(a) && !isCode(b) ? {label: b, code: a} : {label: a, code: b};
  }
  // completion as 0-100, 0 for "not started" or blank, null when the course is not enabled ("--")
  function completion(text) {
    var t = String(text == null ? '' : text).trim();
    if (t === '') return 0;
    if (/^-+$/.test(t) || /^n\/?a$/i.test(t)) return null;
    if (/not\s*started/i.test(t)) return 0;
    var m = t.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
    if (!m) return null;
    return Math.min(100, Math.max(0, parseFloat(m[0])));
  }
  async function readCourses(file) {
    var wb = await CTReadBook(await file.arrayBuffer(), {type: 'array'});
    var ws = wb.Sheets[wb.SheetNames[0]];
    keepIds(ws);
    var rows = XLSX.utils.sheet_to_json(ws, {header: 1, raw: false, defval: null, blankrows: false});
    var hi = rows.findIndex(function (r, i) { return i < 10 && r && r.some(function (c) { return /^(member\s*id|name)$/i.test(String(c || '').trim()); }); });
    if (hi < 0) throw new Error('No header row with "Member Id" or "Name" was found in ' + file.name + '.');
    var head = rows[hi].map(function (c) { return String(c == null ? '' : c).trim(); });
    var col = function (re) { return head.findIndex(function (h) { return re.test(h); }); };
    var iId = col(ID_RE), iName = col(/^(name|full\s*name|student\s*name)$/i), iGroup = col(/^(groups?|section|batch(es)?|branch|class)$/i);
    var body = rows.slice(hi + 1).filter(function (r) { return r && ((iId >= 0 && r[iId]) || (iName >= 0 && r[iName])); });
    var courses = [];
    head.forEach(function (h, i) {
      if (!h || i === iId || i === iName || i === iGroup || SKIP_RE.test(h)) return;
      if (/\(\s*[\d.]+\s*m?\s*\)\s*$/i.test(h) || /^(total|overall|score|marks|percentage|result)\b/i.test(h)) return;   // test marks, not course progress
      var vals = body.map(function (r) { return r[i]; }).filter(function (v) { return v != null && String(v).trim() !== ''; });
      if (!vals.length) return;
      var ok = vals.filter(function (v) { var t = String(v).trim(); return /^-+$/.test(t) || /not\s*started/i.test(t) || /^-?\d+(\.\d+)?\s*%?$/.test(t.replace(/,/g, '')); });
      if (ok.length < vals.length * 0.9) return;    // a text column such as an email, not a course
      var s = splitCourse(h);
      courses.push({col: i, key: h, label: s.label, code: s.code});
    });
    // a course export writes completion with % signs, "--" or "Not started"; plain numbers alone are test marks
    var looksLikeProgress = courses.some(function (c) { return /\(%\)\s*$/.test(c.key) || body.some(function (r) { var t = String(r[c.col] == null ? '' : r[c.col]); return /%\s*$/.test(t) || /^-+$/.test(t.trim()) || /not\s*started/i.test(t); }); });
    if (!courses.length || !looksLikeProgress) throw new Error(file.name + ' does not look like a course progress export. It needs one column per course with a completion % (or "--" when the course is not enabled).');
    var students = body.map(function (r) {
      var v = {};
      courses.forEach(function (c) { v[c.key] = completion(r[c.col]); });
      return {id: iId >= 0 && r[iId] != null ? String(r[iId]).trim() : '', name: iName >= 0 && r[iName] != null ? String(r[iName]).trim() : '', values: v};
    });
    return {fileName: file.name, courses: courses, students: students};
  }

  /* ---------- linking courses to tests ---------- */
  var GENERIC = {test: 1, tests: 1, training: 1, course: 1, mock: 1, part: 1, level: 1, basics: 1, basic: 1, final: 1, assessment: 1, module: 1};
  var SAME = {python: 'coding', java: 'coding', programming: 'coding', program: 'coding', structures: 'coding', algorithms: 'coding', coding: 'coding',
    soft: 'verbal', communication: 'verbal', english: 'verbal', verbal: 'verbal', reasoning: 'aptitude', quantitative: 'aptitude', quant: 'aptitude', aptitude: 'aptitude'};
  function words(s) {
    return String(s).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(function (w) { return w.length >= 4 && !GENERIC[w]; })
      .map(function (w) { return SAME[w] || w; });
  }
  function autoLink(course, tests) {
    var cw = words(course.label);
    var hits = tests.map(function (t, i) { var tw = words(t.full); return cw.some(function (w) { return tw.indexOf(w) >= 0; }) ? i : -1; }).filter(function (i) { return i >= 0; });
    return hits.length ? hits : 'all';
  }
  function linkName(link, tests) {
    if (link === 'all') return 'all tests';
    var ls = link.map(function (i) { return tests[i].label; });
    return ls.length > 1 ? ls.slice(0, -1).join(', ') + ' and ' + ls[ls.length - 1] : ls[0];
  }

  /* ---------- the comparison ---------- */
  function analyse(A) {
    var C = state.courses; if (!C) return null;
    var tests = state.ds.tests, pass = A.opts.pass / 100;
    var byId = new Map(), byName = new Map(), nameCount = {};
    C.students.forEach(function (s) {
      if (s.id) byId.set(s.id.toLowerCase(), s);
      var n = s.name.toLowerCase(); nameCount[n] = (nameCount[n] || 0) + 1; byName.set(n, s);
    });
    var matched = [], byIdN = 0;
    A.rows.forEach(function (r) {
      var c = r.id ? byId.get(String(r.id).toLowerCase()) : null;
      if (c) byIdN++;
      else if (nameCount[r.name.toLowerCase()] === 1) c = byName.get(r.name.toLowerCase());
      if (c) matched.push({r: r, c: c});
    });
    var score = function (r, link) {
      if (link === 'all') return r.avgPct;
      var ps = link.map(function (i) { var v = r.scores[i]; return v == null ? null : v / tests[i].max; }).filter(function (p) { return p != null; });
      return ps.length ? ps.reduce(function (a, b) { return a + b; }, 0) / ps.length : null;
    };
    var mean = function (a) { return a.length ? a.reduce(function (x, y) { return x + y; }, 0) / a.length : null; };
    var behind = [];
    var per = C.courses.map(function (course) {
      if (!(course.key in state.courseLinks)) state.courseLinks[course.key] = autoLink(course, tests);
      var link = state.courseLinks[course.key];
      var pairs = matched.map(function (m) { return {m: m, v: m.c.values[course.key], s: score(m.r, link)}; })
        .filter(function (p) { return p.v != null && p.s != null; });
      var bands = BANDS.map(function (b) { var ss = pairs.filter(function (p) { return b.test(p.v); }).map(function (p) { return p.s; }); return {key: b.key, label: b.label, n: ss.length, avg: mean(ss)}; });
      var lo = pairs.filter(function (p) { return p.v < 50; }).map(function (p) { return p.s; }), hi = pairs.filter(function (p) { return p.v >= 50; }).map(function (p) { return p.s; });
      var against = linkName(link, tests), sentence;
      if (!pairs.length) sentence = 'No matched students have this course enabled and a score in ' + against + '.';
      else if (lo.length < MIN_GROUP || hi.length < MIN_GROUP) sentence = course.label + ': too few students on one side to compare (' + hi.length + ' have done half or more, ' + lo.length + ' less).';
      else {
        var d = mean(hi) - mean(lo), p = function (x) { return Math.round(x * 100) + '%'; }, pts = Math.round(Math.abs(d) * 100);
        sentence = pts < 3
          ? course.label + ': test scores are about the same whether students have done half of it or not (' + p(mean(hi)) + ' and ' + p(mean(lo)) + ' in ' + against + ').'
          : 'Students who have done at least half of ' + course.label + ' average ' + p(mean(hi)) + ' in ' + against + ', against ' + p(mean(lo)) + ' for those who have done less (' + hi.length + ' and ' + lo.length + ' students): ' + pts + ' points ' + (d > 0 ? 'higher' : 'lower') + '.';
      }
      pairs.forEach(function (p) { if (p.v < 50 && p.s + 1e-9 < pass) behind.push({r: p.m.r, course: course, v: p.v, s: p.s, against: against}); });
      return {course: course, link: link, against: against, n: pairs.length, bands: bands, sentence: sentence};
    });
    behind.sort(function (a, b) { return natural(a.r.group, b.r.group) || natural(a.r.name, b.r.name) || natural(a.course.label, b.course.label); });
    // one row per student for the page and the PDF: most courses behind first, then the lowest score
    var people = new Map();
    behind.forEach(function (x) { var k = x.r.id || x.r.name; if (!people.has(k)) people.set(k, {r: x.r, items: []}); people.get(k).items.push(x); });
    var students = Array.from(people.values()).map(function (p) { p.low = Math.min.apply(null, p.items.map(function (x) { return x.s; })); return p; })
      .sort(function (a, b) { return (b.items.length - a.items.length) || (a.low - b.low) || natural(a.r.name, b.r.name); });
    // compared with everyone in the test file, whatever section is selected
    var ids = new Set(state.ds.students.map(function (s) { return String(s.id || '').toLowerCase(); }));
    var names = new Set(state.ds.students.map(function (s) { return s.name.toLowerCase(); }));
    return {fileName: C.fileName, matched: matched.length, byId: byIdN, total: A.rows.length,
      courseOnly: C.students.filter(function (s) { return !(s.id && ids.has(s.id.toLowerCase())) && !names.has(s.name.toLowerCase()); }).length, per: per, behind: behind, students: students};
  }

  /* ---------- on the page ---------- */
  var pc = function (p) { return p == null ? '-' : Math.round(p * 100) + '%'; };
  var cell = function (b) { return b.n ? '<td class="num ' + heat(b.avg) + '">' + pc(b.avg) + ' <small>(' + b.n + ')</small></td>' : '<td class="num"><small>none</small></td>'; };
  var cap = 50;
  function sectionHTML(L, A) {
    var tests = state.ds.tests, nm = function (r) { return state.cfg.names ? esc(r.name) : esc(r.id || ('Rank ' + r.rank)); };
    var opts = function (c, link) {
      var auto = autoLink(c, tests), cur = link === 'all' ? 'all' : link.join(','), o = [['all', 'All tests']];
      if (auto !== 'all' && auto.length > 1) o.push([auto.join(','), linkName(auto, tests)]);
      tests.forEach(function (t, i) { o.push([String(i), t.label + (t.full && t.full !== t.label ? ' (' + t.full + ')' : '')]); });
      return o.map(function (x) { return '<option value="' + esc(x[0]) + '"' + (x[0] === cur ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('');
    };
    var lead = 'Matched ' + L.matched + ' of ' + L.total + ' students with the course file "' + esc(L.fileName) + '"' +
      (L.matched > L.byId ? ' (' + (L.matched - L.byId) + ' by name)' : ' by Member Id') + '.' +
      (L.courseOnly ? ' ' + L.courseOnly + (L.courseOnly === 1 ? ' student in the course file is' : ' students in the course file are') + ' not in these test results.' : '') +
      ' These figures show what goes together; they do not show that one causes the other.';
    var rows = L.per.map(function (p, i) {
      return '<tr><td>' + esc(p.course.label) + (p.course.code ? '<small>' + esc(p.course.code) + '</small>' : '') + '</td>' +
        '<td><select class="cl-link" data-course="' + esc(p.course.key) + '" aria-label="Tests to compare with ' + esc(p.course.label) + '">' + opts(p.course, p.link) + '</select></td>' +
        p.bands.map(cell).join('') + '</tr>';
    }).join('');
    var shown = L.students.slice(0, state.clAll ? L.students.length : cap);
    var behindRows = shown.map(function (p, i) {
      var list = p.items.map(function (x) { return esc(x.course.label) + ' <small>(' + Math.round(x.v) + '% done, ' + pc(x.s) + ' in ' + esc(x.against) + ')</small>'; }).join('<br>');
      return '<tr><td class="num">' + (i + 1) + '</td><td class="name">' + nm(p.r) + '</td><td>' + esc(p.r.group) + '</td><td class="num">' + p.items.length + '</td><td>' + list + '</td></tr>';
    }).join('');
    return '<section class="blk" id="s-courses" data-feature="courses"><h2>Course progress and test scores</h2>' +
      '<p class="lead">' + lead + '</p>' +
      '<ul class="obs">' + L.per.map(function (p) { return '<li class="info"><span><span class="sr">Note: </span>' + esc(p.sentence) + '</span></li>'; }).join('') + '</ul>' +
      '<h3 class="sub-h">Average test score by how much of each course is done</h3>' +
      '<p class="lead">Each cell is the average score in the tests chosen for that course, with the number of students in brackets. Change "Compared with" if a course goes with other tests.</p>' +
      '<div class="scroll"><table class="tbl"><thead><tr><th>Course</th><th>Compared with</th>' + BANDS.map(function (b) { return '<th class="num">' + b.label + '</th>'; }).join('') + '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<h3 class="sub-h">Behind on both (' + L.students.length + ' student' + (L.students.length === 1 ? '' : 's') + ')</h3>' +
      '<p class="lead">Students below the pass mark of ' + A.pass + '% in the tests compared with a course, who have done under half of that course. Students behind in the most courses come first.</p>' +
      (L.students.length
        ? '<div class="scroll"><table class="tbl"><thead><tr><th class="num">S.No</th><th>Name</th><th>Section</th><th class="num">Courses</th><th>Behind in</th></tr></thead><tbody>' + behindRows + '</tbody></table></div>' +
          (L.students.length > shown.length ? '<div class="tools"><button class="btn small" id="clAll">Show all ' + L.students.length + '</button></div>' : '')
        : '<div class="empty">No student is below the pass mark and under half of a course.</div>') +
      '</section>';
  }
  function render() {
    var old = $('#s-courses'); if (old) old.remove();
    if (!state.courses || !state.A || !state.A.kpi.attempts) return;
    var L = analyse(state.A); if (!L) return;
    var at = $('#s-all'), box = document.createElement('div');
    box.innerHTML = sectionHTML(L, state.A);
    if (at) at.parentNode.insertBefore(box.firstChild, at); else $('#report').appendChild(box.firstChild);
  }

  /* ---------- Excel and PDF ---------- */
  function sheets(A) {
    var L = state.courses && analyse(A); if (!L) return [];
    var r1 = function (p) { return p == null ? '' : Math.round(p * 1000) / 10; };
    var t = [['Course', 'Code', 'Compared with'].concat(BANDS.map(function (b) { return b.label + ' avg %'; }), BANDS.map(function (b) { return b.label + ' students'; }), ['Summary'])];
    L.per.forEach(function (p) { t.push([p.course.label, p.course.code, p.against].concat(p.bands.map(function (b) { return r1(b.avg); }), p.bands.map(function (b) { return b.n; }), [p.sentence])); });
    var b = [['Member Id', 'Name', 'Section', 'Course', 'Course done %', 'Test score %', 'Tests']];
    L.behind.forEach(function (x) { b.push([x.r.id, x.r.name, x.r.group, x.course.label, Math.round(x.v * 10) / 10, r1(x.s), x.against]); });
    return [{name: 'Courses and tests', rows: t}, {name: 'Behind on both', rows: b}];
  }
  function pdfData(A) { return state.courses ? analyse(A) : null; }

  /* ---------- the settings panel ---------- */
  function showFile() {
    var C = state.courses;
    $('#clName').textContent = C ? C.fileName + ': ' + C.students.length + ' students, ' + C.courses.length + ' courses' : '';
    $('#clFile').hidden = !C;
    $('#btnClAdd').textContent = C ? 'Replace course file' : 'Add course progress file';
  }
  async function add(file) {
    if (!file) return;
    try {
      state.courses = await readCourses(file);
      state.courseLinks = {}; state.clAll = false;
      showFile(); render();
      var s = $('#s-courses'); if (s) s.scrollIntoView({behavior: 'smooth', block: 'start'});
    } catch (e) { console.error(e); toast(e.message || 'That course file could not be read.'); }
  }
  document.addEventListener('DOMContentLoaded', function () {
    state.courses = null; state.courseLinks = {};
    var input = $('#clInput');
    $('#btnClAdd').addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () { add(input.files[0]); input.value = ''; });
    $('#btnClRemove').addEventListener('click', function () { state.courses = null; state.courseLinks = {}; showFile(); render(); });
    $('#report').addEventListener('change', function (e) {
      var s = e.target.closest('.cl-link'); if (!s) return;
      state.courseLinks[s.getAttribute('data-course')] = s.value === 'all' ? 'all' : s.value.split(',').map(Number);
      render();
      var again = document.querySelector('.cl-link[data-course="' + CSS.escape(s.getAttribute('data-course')) + '"]'); if (again) again.focus();
    });
    $('#report').addEventListener('click', function (e) { if (e.target.id === 'clAll') { state.clAll = true; render(); } });
  });

  window.CTCourseLink = {render: render, sheets: sheets, pdfData: pdfData, analyse: analyse, readCourses: readCourses, autoLink: autoLink, BANDS: BANDS};
})();
