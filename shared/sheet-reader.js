/* CodeTantra Reports: read a spreadsheet in a background thread.
   <script src="RELATIVE/shared/sheet-reader.js"></script>  (after the xlsx library script)

   CTReadBook(arrayBuffer, options) returns a Promise of the same workbook XLSX.read(arrayBuffer, options)
   gives, but the reading runs in a Web Worker so a large file does not freeze the page. The worker loads
   the same xlsx script the page uses. If workers are unavailable, the worker cannot load the library, or
   the file cannot be read there, it reads the file on the page instead, so results and error messages are
   the same as before. */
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
})();
