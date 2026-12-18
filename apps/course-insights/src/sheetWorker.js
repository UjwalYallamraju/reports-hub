// Reads a workbook off the main thread so a large file does not freeze the page.
import * as XLSX from "xlsx";

self.onmessage = (e) => {
  try { self.postMessage({ wb: XLSX.read(e.data.buf, e.data.opts) }); }
  catch (x) { self.postMessage({ err: String((x && x.message) || x) }); }
};
