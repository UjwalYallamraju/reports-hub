/* CodeTantra Reports: optional features, switched on and off by the person using the tools.
   <script src="RELATIVE/shared/features.js"></script>  (in <head>, before the tool's own script)

   Every optional feature starts off. A "Features" button in the tool's top bar (placed there by cover.js)
   opens a list of switches for the features this tool has. A switch applies to every tool and is
   remembered in this browser (localStorage 'ctr.features').

   Anything marked data-feature="key" is hidden while that feature is off (html gets class ct-f-key when
   it is on). Code that does more than show or hide (the cover page added to PDFs, the course comparison
   in the PDF and Excel file) asks CTFeatures.on(key).

   CTFeatures.on(key)        true when the feature is switched on
   CTFeatures.set(key, on)   switch it (also used by the checks)
   CTFeatures.onChange(fn)   fn() after any switch changes, here or in another tab
   CTFeatures.button()       the "Features" button for the top bar */
(function () {
  'use strict';
  var KEY = 'ctr.features';
  var ALL = {
    whatif: {label: 'Try a different pass mark', note: 'A slider under the score chart that shows how many would pass at another mark.'},
    cards: {label: 'Student report cards', note: 'One-page report cards for one student, or a ZIP for a whole section.'},
    courses: {label: 'Course progress comparison', note: 'Add a course progress file to compare course completion with test scores.'},
    history: {label: 'Semester history', note: 'Save reports and follow results, sections and students over the semester.'},
    summary: {label: 'Copy summary', note: 'A button that copies a short summary to paste into WhatsApp or an email.'},
    cover: {label: 'Cover page', note: 'Adds a cover page to the main PDF, with its own settings.'}
  };
  var BY_TOOL = {
    single: ['whatif', 'history', 'summary', 'cover'],
    group: ['cards', 'courses', 'summary', 'cover'],
    section: ['history', 'summary', 'cover'],
    cutoff: ['history', 'summary', 'cover'],
    course: ['history', 'summary', 'cover']
  };
  var p = location.pathname;
  var here = /single-tests-report/.test(p) ? 'single' : /group-tests-report/.test(p) ? 'group' : /sectional-cutoff-report/.test(p) ? 'cutoff'
    : /section-report/.test(p) ? 'section' : /courses\/insights/.test(p) ? 'course' : '';

  function read() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } }
  var state = read(), fns = [];
  function apply() {
    var h = document.documentElement;
    Object.keys(ALL).forEach(function (k) { h.classList.toggle('ct-f-' + k, !!state[k]); });
  }
  function changed() { apply(); syncPanel(); fns.forEach(function (f) { try { f(); } catch (e) { console.error(e); } }); }

  // hide whatever is marked for a feature that is off; styled once, before the page draws
  (function css() {
    var st = document.createElement('style');
    st.id = 'ct-features-css';
    st.textContent = Object.keys(ALL).map(function (k) { return 'html:not(.ct-f-' + k + ') [data-feature~="' + k + '"]{display:none!important}'; }).join('') +
      '.ct-feat-pop{position:absolute;z-index:60;width:min(360px,calc(100vw - 24px));padding:14px 16px 10px;background:#FFFFFF;color:#1C1F26;border:1px solid #D6D2C8;border-radius:8px;box-shadow:0 10px 30px rgba(28,31,38,.16);font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:left}' +
      '.ct-feat-pop[hidden]{display:none}.ct-feat-pop h2{font-size:15px;margin:0 0 2px;font-weight:700}.ct-feat-pop>p{margin:0 0 8px;font-size:12.5px;color:#5E6470}' +
      '.ct-feat-row{display:grid;grid-template-columns:1fr auto;gap:2px 14px;align-items:center;padding:9px 0;border-top:1px solid #E3E0D8;cursor:pointer}' +
      '.ct-feat-row b{font-weight:600}.ct-feat-row small{grid-column:1;color:#5E6470;font-size:12.5px}' +
      '.ct-feat-row input{grid-column:2;grid-row:1/3;appearance:none;-webkit-appearance:none;width:38px;height:22px;border-radius:11px;background:#D6D2C8;position:relative;cursor:pointer;margin:0;transition:background .15s}' +
      '.ct-feat-row input::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#FFFFFF;transition:transform .15s}' +
      '.ct-feat-row input:checked{background:#2D4FBF}.ct-feat-row input:checked::after{transform:translateX(16px)}' +
      '.ct-feat-row input:focus-visible{outline:2px solid #2D4FBF;outline-offset:2px}' +
      '.ct-feat-btn b{font-weight:600;font-size:11px;padding:2px 6px;border-radius:6px;background:rgba(255,255,255,.08);color:#A3A7AE}' +
      '[data-mode="light"] .ct-feat-btn b{background:#F1EEE7;color:#5E6470}' +
      'html[data-mode="dark"] .ct-feat-pop{background:#1C1F25;color:#ECEAE4;border-color:#3A3F48;box-shadow:0 10px 30px rgba(0,0,0,.5)}' +
      'html[data-mode="dark"] .ct-feat-pop>p,html[data-mode="dark"] .ct-feat-row small{color:#A3A7AE}html[data-mode="dark"] .ct-feat-row{border-color:#2C3038}' +
      'html[data-mode="dark"] .ct-feat-row input{background:#3A3F48}html[data-mode="dark"] .ct-feat-row input:checked{background:#8FA8F0}' +
      '@media (prefers-reduced-motion:reduce){.ct-feat-row input,.ct-feat-row input::after{transition:none}}' +
      '@media print{.ct-feat-pop{display:none!important}}';
    (document.head || document.documentElement).appendChild(st);
  })();
  apply();
  window.addEventListener('storage', function (e) { if (e.key === KEY) { state = read(); changed(); } });

  /* ---------- the button and its list of switches ---------- */
  var btn = null, pop = null;
  var ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/></svg>';
  function count() { return (BY_TOOL[here] || []).filter(function (k) { return state[k]; }).length; }
  function syncPanel() {
    if (btn) btn.querySelector('b').textContent = count() + ' on';
    if (pop) [].forEach.call(pop.querySelectorAll('input[data-k]'), function (i) { i.checked = !!state[i.getAttribute('data-k')]; });
  }
  function close(focus) { if (!pop || pop.hidden) return; pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (focus) btn.focus(); }
  function open() {
    if (!pop) {
      pop = document.createElement('div');
      pop.className = 'ct-feat-pop'; pop.id = 'ct-features'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Features');
      pop.innerHTML = '<h2>Features</h2><p>Switch on the extras you want. Your choice applies to every tool and is remembered in this browser.</p>' +
        (BY_TOOL[here] || []).map(function (k) {
          return '<label class="ct-feat-row"><b>' + ALL[k].label + '</b><small>' + ALL[k].note + '</small>' +
            '<input type="checkbox" role="switch" data-k="' + k + '"></label>';
        }).join('');
      pop.addEventListener('change', function (e) { var k = e.target.getAttribute('data-k'); if (k) window.CTFeatures.set(k, e.target.checked); });
      pop.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(true); });
      document.body.appendChild(pop);
      document.addEventListener('click', function (e) { if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) close(false); });
      window.addEventListener('resize', function () { close(false); });
    }
    syncPanel();
    var r = btn.getBoundingClientRect(), w = Math.min(360, window.innerWidth - 24);
    pop.style.top = (r.bottom + window.scrollY + 8) + 'px';
    pop.style.left = Math.max(12, Math.min(r.right + window.scrollX - w, window.innerWidth + window.scrollX - w - 12)) + 'px';
    pop.hidden = false; btn.setAttribute('aria-expanded', 'true');
    var first = pop.querySelector('input'); if (first) first.focus();
  }

  window.CTFeatures = {
    here: here,
    on: function (k) { return !!state[k]; },
    set: function (k, on) {
      if (!ALL[k]) return;
      if (on) state[k] = true; else delete state[k];
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* not remembered, still applied */ }
      changed();
    },
    onChange: function (fn) { fns.push(fn); },
    list: function () { return (BY_TOOL[here] || []).slice(); },
    button: function () {
      if (btn) return btn;
      btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'ct-cover-btn ct-feat-btn';
      btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'ct-features');
      btn.innerHTML = ICON + '<span>Features</span><b></b>';
      btn.addEventListener('click', function () { if (pop && !pop.hidden) close(true); else open(); });
      syncPanel();
      return btn;
    }
  };
})();
