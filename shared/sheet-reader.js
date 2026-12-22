/* CodeTantra Reports: read a spreadsheet in a background thread.
   <script src="RELATIVE/shared/sheet-reader.js"></script>  (after the xlsx library script)

   CTReadBook(arrayBuffer, options) returns a Promise of the same workbook XLSX.read(arrayBuffer, options)
   gives, but the reading runs in a Web Worker so a large file does not freeze the page. The worker loads
   the same xlsx script the page uses. If workers are unavailable, the worker cannot load the library, or
   the file cannot be read there, it reads the file on the page instead, so results and error messages are
   the same as before.

   CTFileProblem(name, arrayBuffer) and CTSheetEmpty(name) give the plain messages for files that are not
   spreadsheets, are empty or damaged, or have no rows. */
(function () {
  'use strict';
  var blobUrl = null;
  function libUrl() {
    var s = document.querySelector('script[src*="xlsx"]');
    return s ? s.src : null;
  }
  function readHere(buf, opts) { window.CTReadBook.lastPath = 'page'; return XLSX.read(buf, opts); }
  window.CTReadBook = function (buf, opts) {
    opts = opts || {type: 'array'};
    var lib = libUrl();
    if (!window.Worker || !window.Blob || !lib) {
      try { return Promise.resolve(readHere(buf, opts)); } catch (e) { return Promise.reject(e); }
    }
    return new Promise(function (resolve, reject) {
      var w = null, settled = false;
      var here = function () {
        if (settled) return;
        settled = true;
        try { if (w) w.terminate(); } catch (e) { /* already gone */ }
        try { resolve(readHere(buf, opts)); } catch (e) { reject(e); }
      };
      try {
        if (!blobUrl) {
          blobUrl = URL.createObjectURL(new Blob([
            'importScripts(' + JSON.stringify(lib) + ');' +
            'onmessage=function(e){try{postMessage({wb:XLSX.read(e.data.buf,e.data.opts)})}' +
            'catch(x){postMessage({err:String((x&&x.message)||x)})}};'
          ], {type: 'text/javascript'}));
        }
        w = new Worker(blobUrl);
      } catch (e) { here(); return; }
      w.onmessage = function (e) {
        if (settled) return;
        if (!e.data || e.data.err || !e.data.wb) { here(); return; }   // let the page report the error as before
        settled = true;
        w.terminate();
        window.CTReadBook.lastPath = 'worker';
        resolve(e.data.wb);
      };
      w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); here(); };
      // send a copy so the original buffer stays usable for the fallback
      w.postMessage({buf: buf.slice(0), opts: opts});
    });
  };

  /* CTFileProblem(name, arrayBuffer) returns a plain sentence saying why this file cannot be a spreadsheet
     export (wrong kind of file, empty, or a damaged .xlsx), or '' when it is worth reading. */
  window.CTFileProblem = function (name, buf) {
    var n = '"' + String(name || 'This file') + '"';
    var ext = (/\.([a-z0-9]+)$/i.exec(name || '') || [])[1];
    ext = ext ? ext.toLowerCase() : '';
    if (ext && !/^(xlsx|xlsm|xls|csv)$/.test(ext)) return n + ' is not an Excel (.xlsx, .xls) or CSV file.';
    if (!buf || !buf.byteLength) return n + ' is empty. Download it again from CodeTantra.';
    var b = new Uint8Array(buf, 0, Math.min(2048, buf.byteLength));
    var zip = b[0] === 0x50 && b[1] === 0x4B, ole = b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0;
    // some systems save a web-page table or plain CSV under an .xlsx name; the reader handles those, so let them through
    var head = '';
    for (var i = 0; i < b.length; i++) head += String.fromCharCode(b[i]);
    var table = /^\s*(\uFEFF|\xEF\xBB\xBF)?\s*</.test(head) || (/[\r\n]/.test(head) && /[,;\t]/.test(head));
    if ((ext === 'xlsx' || ext === 'xlsm') && !zip && !ole && !table)
      return n + ' is not a valid Excel file. It may be damaged, or a different kind of file renamed to .' + ext + '. Download it again from CodeTantra.';
    return '';
  };
  /* CTSheetEmpty(name) is the sentence for a file that opens but has no rows of data. */
  window.CTSheetEmpty = function (name) {
    return '"' + String(name || 'This file') + '" has no rows of data. Check that it is the full export from CodeTantra.';
  };
})();
