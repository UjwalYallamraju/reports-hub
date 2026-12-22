/* CodeTantra Reports: say so plainly when a library a tool needs did not load.
   <script src="../shared/libcheck.js" data-need="XLSX,Chart,jspdf,autotable,JSZip"></script>
   Put it after the library scripts. Once the page has loaded it checks each name and, if any is missing,
   shows one notice at the bottom of the page with a Reload button. Without it the tool would just do
   nothing when a file is dropped, or fail on Download. */
(function () {
  'use strict';
  var me = document.currentScript;
  var need = ((me && me.getAttribute('data-need')) || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  var LABEL = {XLSX: 'the spreadsheet reader', Chart: 'the chart library', jspdf: 'the PDF writer', autotable: 'the PDF table writer', JSZip: 'the ZIP writer'};
  function present(n) {
    if (n === 'autotable') return !!(window.jspdf && window.jspdf.jsPDF && window.jspdf.jsPDF.API && window.jspdf.jsPDF.API.autoTable);
    return !!window[n];
  }
  function check() {
    var missing = need.filter(function (n) { return !present(n); });
    window.CTLibCheck = {missing: missing};
    if (!missing.length || document.querySelector('.ct-libfail')) return;
    var names = missing.map(function (n) { return LABEL[n] || n; });
    var list = names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0];
    var box = document.createElement('div');
    box.className = 'ct-libfail';
    box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:9999;max-width:640px;margin:0 auto;' +
      'display:flex;gap:14px;align-items:center;flex-wrap:wrap;padding:14px 16px;background:#FFFFFF;color:#1C1F26;' +
      'border:1px solid #D6D2C8;border-left:4px solid #B3261E;border-radius:6px;box-shadow:0 6px 24px rgba(28,31,38,.14);' +
      'font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
    var msg = document.createElement('div');
    msg.style.cssText = 'flex:1;min-width:220px';
    msg.textContent = 'Part of this tool did not load (' + list + '). ' +
      'Reload the page. If this keeps happening, your network may be blocking files from this site.';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Reload';
    btn.style.cssText = 'padding:8px 16px;border:0;border-radius:6px;background:#C2410C;color:#FFFFFF;font:600 14px system-ui,sans-serif;cursor:pointer';
    btn.addEventListener('click', function () { location.reload(); });
    box.appendChild(msg);
    box.appendChild(btn);
    document.body.appendChild(box);
  }
  if (document.readyState === 'complete') check();
  else window.addEventListener('load', check);
})();
