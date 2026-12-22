/* CodeTantra Reports: remember the settings chosen for a test, in this browser only.
   <script src="RELATIVE/shared/test-memory.js"></script>  (before the tool's own script)

   When someone changes a pass mark or cut-off, the tool saves its settings under the test's identity
   (usually its file name). Opening the same test again brings them back, with a short note saying so and
   a "Use the defaults" button. Only settings someone changed are saved; the 60 most recently used tests
   are kept (localStorage 'ctr.tests').

   CTTestMemory.get(tool, testId)        saved settings, or null
   CTTestMemory.put(tool, testId, obj)   save settings for that test
   CTTestMemory.forget(tool, testId)     go back to the defaults for that test
   CTTestMemory.note(text, onDefaults)   a small "Using the settings you chose last time" element */
(function () {
  'use strict';
  var KEY = 'ctr.tests', MAX = 60;
  function all() { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } }
  function save(m) { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch (e) { /* storage full or blocked: not remembered */ } }
  function id(tool, testId) { return tool + '|' + String(testId).toLowerCase().replace(/\s+/g, ' ').trim(); }

  // the note's look, light and dark (html[data-mode] is set by hub-nav.js); orange marks the clickable part only
  function style() {
    if (document.getElementById('ct-remembered-css')) return;
    var st = document.createElement('style');
    st.id = 'ct-remembered-css';
    st.textContent =
      '.ct-remembered{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin:10px 0;padding:8px 12px;border:1px solid #E3E0D8;' +
      'border-left:3px solid #1C1F26;border-radius:4px;font-size:13px;line-height:1.45;color:#5E6470;background:transparent}' +
      '.ct-remembered button{background:none;border:0;padding:0;font:inherit;font-weight:600;color:#C2410C;cursor:pointer;text-decoration:underline;text-underline-offset:2px}' +
      '.ct-remembered button:hover{color:#A8380A}' +
      '.ct-remembered button:focus-visible{outline:2px solid currentColor;outline-offset:2px;border-radius:2px}' +
      'html[data-mode="dark"] .ct-remembered{border-color:#2C3038;border-left-color:#ECEAE4;color:#A3A7AE}' +
      'html[data-mode="dark"] .ct-remembered button{color:#F08A4B}' +
      'html[data-mode="dark"] .ct-remembered button:hover{color:#F4A06E}';
    document.head.appendChild(st);
  }

  window.CTTestMemory = {
    get: function (tool, testId) {
      if (!testId) return null;
      var e = all()[id(tool, testId)];
      return e && e.v ? e.v : null;
    },
    put: function (tool, testId, v) {
      if (!testId) return;
      var m = all();
      m[id(tool, testId)] = {v: v, t: Date.now()};
      var keys = Object.keys(m);
      if (keys.length > MAX) {
        keys.sort(function (a, b) { return (m[a].t || 0) - (m[b].t || 0); });
        keys.slice(0, keys.length - MAX).forEach(function (k) { delete m[k]; });
      }
      save(m);
    },
    forget: function (tool, testId) {
      if (!testId) return;
      var m = all();
      delete m[id(tool, testId)];
      save(m);
    },
    note: function (text, onDefaults) {
      style();
      var box = document.createElement('div');
      box.className = 'ct-remembered';
      box.setAttribute('role', 'status');
      var span = document.createElement('span');
      span.textContent = text;
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Use the defaults';
      b.addEventListener('click', function () { box.remove(); onDefaults(); });
      box.appendChild(span);
      box.appendChild(b);
      return box;
    }
  };
})();
