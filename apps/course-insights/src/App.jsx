import { useState, useMemo, useRef, useCallback, useEffect } from "react";
import { flushSync } from "react-dom";
import * as XLSX from "xlsx";
import { buildCoursePdf } from "./pdfReport.js";
import {
  FileSpreadsheet, X, Download, AlertTriangle, KeyRound,
  Users, GraduationCap, TrendingUp, ChevronDown, ChevronRight,
} from "lucide-react";

const DropIcon = () => (
  <span className="ct-drop-ic" aria-hidden="true">
    <svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><g className="arr"><path d="M12 18v-6.5M9.2 14.2 12 11.4l2.8 2.8"/></g></svg>
  </span>
);

// ---------- constants ----------
// "Report paper" palette, shared with the rest of the site: ink on paper, quiet data colours.
// The burnt-orange action colour is only for things you can click (var(--cip-action)).
const NAVY = "#1C1F26";
const NAVY_SOFT = "#2F5D8A"; // data blue (the "good" band)
const NAVY_DEEP = "#FFFFFF";
const MIST = "#5E6470";
const GOLD = "#2E7D5B";
const GOLD_SOFT = "var(--cip-icon)"; // icons and accents in the upload area (follows light / dark)
const PAPER = "#FFFFFF";
const PAPER_LINE = "#E3E0D8";
const INK = "#1C1F26";
const SLATE = "#5E6470";
const GREEN = "#2E7D5B";
const RUST = "#B3261E";
// Amber marks "average" and warnings.
const AMBER = "#B7791F";
const AMBER_DEEP = "#8F5E12";
// Amber is too light for small text: amber numbers are drawn in AMBER_DEEP, and numbers on an amber bar in ink,
// so they stay readable (4.5:1 or more).
const textOn = (c) => (c === AMBER ? AMBER_DEEP : c);
const labelOn = (c) => (c === AMBER ? INK : "#fff");

// Dark app shell around the light report "paper" (the report and its PDF/HTML exports stay light).
// Shell colours come from CSS variables (index.html) so the page follows light/dark mode.
const D_BG = "var(--cip-bg)";
const D_TEXT = "var(--cip-text)";
const D_MUTED = "var(--cip-muted)";
const D_FIELD = "var(--cip-field)";
const D_LINE = "var(--cip-line)";
const D_PANEL = "var(--cip-panel)";

const COMPLETE_THRESHOLD = 99.5;

// ---------- helpers ----------
// A course cell can mean three different things, and conflating them skews
// every average: a real percentage (progress), explicit "0.00 (Not Started)"
// text or a bare 0 (enrolled, hasn't begun), or "--" / blank-ish placeholder
// text (this course isn't even enabled for this student/section). Only the
// first two should count toward completion math; "--" must be excluded
// entirely rather than silently treated as 0%.
function parseCell(raw) {
  if (raw === null || raw === undefined || raw === "") {
    // A genuinely blank cell is treated as "enrolled, hasn't started" — distinct
    // from an explicit "--" placeholder, which means the course doesn't apply.
    return { value: 0, notStarted: true, enabled: true };
  }
  // Progress is a percentage, so anything outside 0-100 is clamped and flagged.
  if (typeof raw === "number") {
    const v = Math.min(100, Math.max(0, raw));
    return { value: v, notStarted: v <= 0, enabled: true, capped: v !== raw };
  }
  const str = String(raw).trim();
  // "--", "-", "—", "N/A", "NA" and similar dash/placeholder tokens with no digits
  // mean the course isn't enabled for this student/section — exclude entirely.
  if (!/\d/.test(str)) {
    return { value: null, notStarted: false, enabled: false };
  }
  const match = str.match(/-?\d+(\.\d+)?/);
  const raw0 = match ? parseFloat(match[0]) : 0;
  const num = Math.min(100, Math.max(0, raw0));
  const notStarted = /not started/i.test(str) || num <= 0;
  return { value: num, notStarted, enabled: true, capped: num !== raw0 };
}

// Section identity always comes from the actual "Groups" column value on the
// row itself (groupStr) — this is what lets a single combined workbook with
// many sections mixed into one sheet split apart correctly, and what lets
// individual per-section files still work the same way. The filename is only
// ever a fallback for the rare row with a blank Groups cell.
function parseSectionMeta(groupStr, fileName) {
  const source = (groupStr && String(groupStr).trim()) || fileName;
  // Section can be a single token ("A", "1") or a multi-part, hyphenated one
  // ("WINDOWS-2") — the third capture group allows internal hyphens so a
  // group like "2024-2028-CSE-WINDOWS-2" keeps its full section identifier
  // ("WINDOWS-2") instead of being truncated to just "WINDOWS".
  const m = String(source).match(/(\d{4}-\d{4})-([A-Za-z]+)-([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)/);
  if (m) {
    return {
      batch: m[1],
      branch: m[2].toUpperCase(),
      section: m[3].toUpperCase(),
      label: `${m[2].toUpperCase()}-${m[3].toUpperCase()}`,
    };
  }
  // No "batch-branch-section" pattern found — trust the raw Groups value
  // itself as the section identity rather than collapsing everything down
  // to the filename, which is what a combined multi-section sheet needs.
  return { batch: "—", branch: "General", section: source, label: source };
}

// Course headers come as "Name - Code" or "Code - Name" (for example
// "Python Programming - 101" or "101 - Python Programming"). A code is one
// short word with a digit in it; whichever side looks like a code is the code.
const isCode = (t) => /^[A-Za-z]{0,6}[-_.]?\d[\w.-]{0,10}$/.test(t);
function splitCourse(header) {
  const h = String(header).replace(/\s*\(%\)\s*$/i, "").trim();
  const i = h.indexOf(" - ");
  if (i < 0) return { label: h, code: "" };
  const a = h.slice(0, i).trim(), b = h.slice(i + 3).trim();
  if (isCode(a) && !isCode(b)) return { label: b, code: a };
  return { label: a, code: b };
}
const shortCourseLabel = (header) => splitCourse(header).label;
const courseCode = (header) => splitCourse(header).code;

function isFooterRow(row) {
  return row.some((c) => typeof c === "string" && /generated by/i.test(c));
}

// Shared by both parsers below: reads the first sheet into a plain header row
// plus filtered body rows (footer/blank rows stripped out).
// ID columns (Member Id, roll number and similar) keep the text the sheet shows, so "007" stays "007"
// instead of becoming 7. Long numbers keep every digit rather than Excel's "1.60422E+11".
const ID_HEAD=/^(member\s*id|student\s*id|user\s*id|id|roll\s*(no|number)?\.?|reg(istration)?\.?\s*(no|number)\.?|hall\s*ticket(\s*(no|number))?\.?|ht\s*no\.?|admission\s*(no|number)\.?|enrol?l?ment\s*(no|number)\.?)$/i;
function keepIds(ws) {if(!ws||!ws['!ref'])return;const U=XLSX.utils,R=U.decode_range(ws['!ref']);
 for(let r=R.s.r;r<=Math.min(R.e.r,R.s.r+9);r++){const cols=[];
  for(let c=R.s.c;c<=R.e.c;c++){const h=ws[U.encode_cell({r,c})];if(h&&h.v!=null&&ID_HEAD.test(String(h.v).trim()))cols.push(c)}
  if(!cols.length)continue;
  for(let rr=r+1;rr<=R.e.r;rr++)cols.forEach(c=>{const x=ws[U.encode_cell({r:rr,c})];if(!x||x.t!=='n')return;
   const w=x.w!=null?String(x.w).trim():'',t=/^\d+$/.test(w)?w:Number.isInteger(x.v)?String(x.v):(w||String(x.v));x.t='s';x.v=t;x.w=t});
  return}}

// XLSX.read in a Web Worker, so a large file does not freeze the page. Falls back to reading on the
// page (same result, same error messages) if a worker can't be started or can't read the file.
function readBook(buf, opts) {
  const here = () => XLSX.read(buf, opts);
  if (typeof Worker === "undefined") return Promise.resolve().then(here);
  return new Promise((resolve, reject) => {
    let w, settled = false;
    const fallback = () => {
      if (settled) return;
      settled = true;
      try { w && w.terminate(); } catch (e) { /* already gone */ }
      try { resolve(here()); } catch (e) { reject(e); }
    };
    try { w = new Worker(new URL("./sheetWorker.js", import.meta.url), { type: "module" }); } catch (e) { fallback(); return; }
    w.onmessage = (e) => {
      if (settled) return;
      if (!e.data || e.data.err || !e.data.wb) { fallback(); return; }
      settled = true; w.terminate(); resolve(e.data.wb);
    };
    w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); fallback(); };
    w.postMessage({ buf: buf.slice(0), opts });
  });
}

async function readWorkbookRows(file) {
  const buf = await file.arrayBuffer();
  const wb = await readBook(buf, { type: "array", cellNF: true });
  const ws = wb.Sheets[wb.SheetNames[0]];
  // A cell that shows "85%" in Excel can be stored as the number 0.85 with a
  // percentage format. Read it as 85 so it matches text cells like "85.00".
  Object.keys(ws).forEach((ref) => {
    const cell = ws[ref];
    if (ref[0] !== "!" && cell && cell.t === "n" && typeof cell.z === "string" && cell.z.includes("%")) {
      cell.v = cell.v * 100;
    }
  });
  keepIds(ws);
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, blankrows: false });
  if (!rows.length) throw new Error("Empty sheet");
  const header = rows[0].map((h) => (h === null ? "" : String(h).trim()));
  const filled = (c) => c !== null && c !== undefined && String(c).trim() !== "";
  const body = rows.slice(1).filter((r) => r && r.length && !isFooterRow(r) && r.some(filled));
  return { header, body };
}

function findColIdx(header, patterns) {
  for (const p of patterns) {
    const idx = header.findIndex((h) => p.test(String(h).trim()));
    if (idx !== -1) return idx;
  }
  return -1;
}

// Lenient password-not-set parser, used by the dedicated password dropzone.
// Unlike the combined uploader (which only recognizes a password report when
// the header literally contains "Created Time"), this matches Name / Email /
// Groups / a created-date-ish column by pattern, in any order, so an export
// with slightly different column names or ordering still renders correctly
// once the person tells us — by using this dropzone — that it IS a
// password-not-set file.
function parsePasswordSheetLenient(header, body, fileName) {
  const nameIdx = findColIdx(header, [/^name$/i]);
  const emailIdx = findColIdx(header, [/^e-?mail$/i]);
  const groupIdx = findColIdx(header, [/^group/i]);
  const timeIdx = findColIdx(header, [/created/i, /registered/i, /signed?\s*up/i, /date/i, /time/i]);
  if (nameIdx === -1 && emailIdx === -1) {
    throw new Error('Could not find a "Name" or "Email" column. Is this a password-not-set export?');
  }
  const has = (r, i) => i >= 0 && r[i] !== null && r[i] !== undefined && String(r[i]).trim() !== "";
  const entries = body.filter((r) => has(r, nameIdx) || has(r, emailIdx)).map((r) => ({
    name: nameIdx >= 0 ? r[nameIdx] ?? "" : "",
    email: emailIdx >= 0 ? r[emailIdx] ?? "" : "",
    groups: groupIdx >= 0 ? r[groupIdx] ?? "" : "",
    createdTime: timeIdx >= 0 ? r[timeIdx] ?? "" : "",
  }));
  const meta = parseSectionMeta(entries[0]?.groups, fileName);
  return { kind: "password", fileName, meta, entries };
}

async function parsePasswordWorkbook(file) {
  const { header, body } = await readWorkbookRows(file);
  return parsePasswordSheetLenient(header, body, file.name);
}

async function parseWorkbook(file) {
  const { header, body } = await readWorkbookRows(file);

  if (header.includes("Created Time")) {
    // password-not-set report: Name, Email, Groups, Created Time
    const nameIdx = header.indexOf("Name");
    const emailIdx = header.indexOf("Email");
    const groupIdx = header.indexOf("Groups");
    const timeIdx = header.indexOf("Created Time");
    const has = (r, i) => i >= 0 && r[i] !== null && r[i] !== undefined && String(r[i]).trim() !== "";
    const entries = body.filter((r) => has(r, nameIdx) || has(r, emailIdx)).map((r) => ({
      name: r[nameIdx] ?? "",
      email: r[emailIdx] ?? "",
      groups: r[groupIdx] ?? "",
      createdTime: timeIdx >= 0 ? r[timeIdx] ?? "" : "",
    }));
    // File-level meta is only an approximation (first row's Groups value) used
    // for the upload-list chip label. Real section grouping happens later,
    // per entry, off each entry's own `groups` value.
    const meta = parseSectionMeta(entries[0]?.groups, file.name);
    return { kind: "password", fileName: file.name, meta, entries };
  }

  if (header.includes("Member Id") || header.includes("Groups")) {
    // group-wise course progress report
    const idIdx = header.indexOf("Member Id");
    const nameIdx = header.indexOf("Name");
    const emailIdx = header.indexOf("Email");
    const groupIdx = header.indexOf("Groups");
    // Course columns are the ones after the last student-detail column. When
    // the sheet has no Groups column, Member Id / Name / Email must still be
    // skipped, or they get read as courses and drag every average down.
    const identityIdxs = [idIdx, nameIdx, emailIdx, groupIdx].filter((i) => i >= 0);
    const lastIdentityIdx = Math.max(-1, ...identityIdxs);
    const courseIdxs = header
      .map((h, i) => ({ h, i }))
      .filter(({ h, i }) => i > lastIdentityIdx && h && h !== "");
    if (!courseIdxs.length) {
      throw new Error("No course columns found after the Member Id / Name / Email / Groups columns.");
    }
    const courses = courseIdxs.map(({ h }) => ({
      key: h,
      label: shortCourseLabel(h),
      code: courseCode(h),
    }));

    // A student row needs a Member Id, a name or an email; a blank Member Id alone is fine.
    const has = (r, i) => i >= 0 && r[i] !== null && r[i] !== undefined && String(r[i]).trim() !== "";
    let capped = 0;
    const students = body.filter((r) => has(r, idIdx) || has(r, nameIdx) || has(r, emailIdx)).map((r) => {
      const courseValues = {};
      let sum = 0;
      let enabledCount = 0;
      courseIdxs.forEach(({ h, i }) => {
        const { value, notStarted, enabled, capped: cp } = parseCell(r[i]);
        if (cp) capped++;
        courseValues[h] = { value, notStarted, enabled };
        if (enabled) { sum += value; enabledCount++; }
      });
      // avg is null (not 0) when every course is "--" for this student — they
      // simply have no applicable course in this file, which is different
      // from having 0% progress on courses that do apply to them.
      const avg = enabledCount ? sum / enabledCount : null;
      return {
        id: idIdx >= 0 && r[idIdx] != null ? String(r[idIdx]).trim() : "",
        name: nameIdx >= 0 && r[nameIdx] != null ? String(r[nameIdx]).trim() : "",
        email: emailIdx >= 0 && r[emailIdx] != null ? String(r[emailIdx]).trim() : "",
        groups: groupIdx >= 0 ? r[groupIdx] : "",
        courseValues,
        avg,
      };
    });

    // Same story as above: file-level meta is only a display approximation.
    const meta = parseSectionMeta(students[0]?.groups, file.name);
    return { kind: "course", fileName: file.name, meta, courses, students, capped };
  }

  throw new Error("Unrecognised report format. Expected a 'group-wise course' or 'password-not-set' export.");
}

function fmtPct(n) {
  return `${n.toFixed(1)}%`;
}

// ---------- small UI atoms ----------
function StatCard({ icon: Icon, label, value, sub, accent }) {
  return (
    <div style={{
      background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4,
      padding: "18px 20px", flex: "1 1 160px", minWidth: 160,
      borderTop: `3px solid ${accent || INK}`,
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, color: SLATE, fontSize: 12, letterSpacing: 0.3 }}>
        <Icon size={14} />
        <span>{label}</span>
      </div>
      <div className="cip-kpi-v" style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 30, color: NAVY, marginTop: 6, fontWeight: 600 }}>
        {value}
      </div>
      {sub && <div style={{ fontSize: 12, color: SLATE, marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

function barColor(v) {
  if (v >= 70) return GREEN;
  if (v >= 40) return AMBER;
  return RUST;
}

// A single L-shaped corner mark. Four of these around a container read as a
// document-intake tray / scan target rather than a generic dashed dropzone —
// the one deliberate flourish on the upload screen.
function CornerBracket({ position, color }) {
  const size = 16;
  const thickness = 2;
  const base = { position: "absolute", width: size, height: size, transition: "border-color 0.15s" };
  const sides = {
    tl: { top: -1, left: -1, borderTop: `${thickness}px solid ${color}`, borderLeft: `${thickness}px solid ${color}` },
    tr: { top: -1, right: -1, borderTop: `${thickness}px solid ${color}`, borderRight: `${thickness}px solid ${color}` },
    bl: { bottom: -1, left: -1, borderBottom: `${thickness}px solid ${color}`, borderLeft: `${thickness}px solid ${color}` },
    br: { bottom: -1, right: -1, borderBottom: `${thickness}px solid ${color}`, borderRight: `${thickness}px solid ${color}` },
  };
  return <div style={{ ...base, ...sides[position] }} />;
}

// Plain HTML/CSS horizontal bar rows — used instead of an SVG chart library so long
// course names wrap naturally onto multiple lines (no fixed-height axis to overlap)
// and the block grows to whatever height the content actually needs, on screen and in print.
// flagThreshold is optional and course-level, distinct from barColor's fixed
// red/gold/green bands: it's a single user-configurable cutoff (courseRiskThreshold)
// used to badge individual course bars as "At Risk" so a SPOC can spot a weak
// course at a glance, separate from any per-student at-risk calculation.
function BarRows({ rows, labelWidth = 200, flagThreshold }) {
  const hasFlagging = typeof flagThreshold === "number";
  const badgeColWidth = 78;
  return (
    <div>
      <div style={{ display: "flex", gap: 10, marginBottom: 8, paddingLeft: labelWidth + 10 }}>
        <div style={{ flex: 1, position: "relative", height: 14 }}>
          {[0, 25, 50, 75, 100].map((v) => (
            <span
              key={v}
              style={{
                position: "absolute", left: `${v}%`, fontSize: 10.5, color: SLATE,
                transform: v === 0 ? "none" : v === 100 ? "translateX(-100%)" : "translateX(-50%)",
              }}
            >
              {v}%
            </span>
          ))}
        </div>
        <div style={{ width: 52, flexShrink: 0 }} />
        {hasFlagging && <div style={{ width: badgeColWidth, flexShrink: 0 }} />}
      </div>
      {rows.map((r, i) => {
        const flagged = hasFlagging && r.value < flagThreshold;
        return (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, margin: "10px 0" }}>
            <div style={{
              width: labelWidth, flexShrink: 0, fontSize: 12.5, color: INK, textAlign: "right",
              paddingRight: 4, lineHeight: 1.35, wordBreak: "break-word",
            }}>
              {r.label}
            </div>
            <div style={{
              flex: 1, background: "#F1EEE7", borderRadius: 3, height: 18, position: "relative",
              overflow: "hidden",
              backgroundImage: "linear-gradient(to right, transparent 24.6%, #E3E0D8 24.6%, #E3E0D8 25.2%, transparent 25.2%, transparent 49.6%, #E3E0D8 49.6%, #E3E0D8 50.2%, transparent 50.2%, transparent 74.6%, #E3E0D8 74.6%, #E3E0D8 75.2%, transparent 75.2%)",
              outline: flagged ? `1.5px solid ${RUST}` : "none",
              outlineOffset: 1,
            }}>
              <div style={{ height: "100%", borderRadius: 3, width: `${Math.max(1.5, Math.min(100, r.value))}%`, background: r.color }} />
            </div>
            <div style={{ width: 52, flexShrink: 0, fontSize: 12.5, color: INK, fontWeight: 600 }}>
              {fmtPct(r.value)}
            </div>
            {hasFlagging && (
              <div style={{ width: badgeColWidth, flexShrink: 0 }}>
                {flagged && (
                  <span style={{
                    display: "inline-flex", alignItems: "center", gap: 3,
                    background: "rgba(179,38,30,0.08)", border: `1px solid ${RUST}`, color: RUST,
                    fontSize: 10.5, fontWeight: 600, padding: "2px 7px", borderRadius: 4,
                    whiteSpace: "nowrap",
                  }}>
                    <AlertTriangle size={10} /> At Risk
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Horizontal bars scaled by raw student COUNT (not percent) — used for the
// performance-band chart, where the interesting number is "how many students
// fall in each band". Bar length is relative to the largest band so the
// biggest group always fills the track, and each row also shows what share
// of the measurable students that count represents.
function CountBars({ rows, labelWidth = 150 }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div>
      {rows.map((r, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, margin: "12px 0" }}>
          <div style={{
            width: labelWidth, flexShrink: 0, fontSize: 12.5, color: INK, textAlign: "right",
            paddingRight: 4, lineHeight: 1.35,
          }}>
            <div style={{ fontWeight: 600 }}>{r.label}</div>
            {r.sub && <div style={{ fontSize: 10.5, color: SLATE }}>{r.sub}</div>}
          </div>
          <div style={{ flex: 1, background: "#F1EEE7", borderRadius: 3, height: 24, overflow: "hidden" }}>
            <div style={{
              height: "100%", borderRadius: 3, background: r.color,
              width: r.value > 0 ? `${Math.max(1.5, (r.value / max) * 100)}%` : 0,
            }} />
          </div>
          <div style={{ width: 110, flexShrink: 0, fontSize: 13, color: INK, fontWeight: 700 }}>
            {r.value}{" "}
            <span style={{ fontWeight: 400, fontSize: 11.5, color: SLATE }}>({r.pct.toFixed(1)}%)</span>
          </div>
        </div>
      ))}
    </div>
  );
}

// One stacked bar per section, split into the performance bands, each segment
// labelled with its student count. Every bar fills the full track (segments are
// proportions of that section's own total), so sections of different sizes can
// be compared by mix rather than by headcount; the total sits at the right.
function StackedBandRows({ rows, bands, labelWidth = 130 }) {
  return (
    <div>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 10, paddingLeft: labelWidth + 10 }}>
        {bands.map((b) => (
          <span key={b.key} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, color: INK }}>
            <span style={{ width: 10, height: 10, borderRadius: 2, background: b.color, display: "inline-block" }} />
            {b.title}
          </span>
        ))}
      </div>
      {rows.map((r, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, margin: "10px 0" }}>
          <div style={{
            width: labelWidth, flexShrink: 0, fontSize: 12.5, color: INK, textAlign: "right",
            paddingRight: 4, lineHeight: 1.35, wordBreak: "break-word",
          }}>
            {r.label}
          </div>
          <div style={{ flex: 1, display: "flex", height: 26, borderRadius: 3, overflow: "hidden", background: "#F1EEE7" }}>
            {r.total > 0 && bands.map((b) => {
              const n = r.counts[b.key] || 0;
              if (!n) return null;
              return (
                <div
                  key={b.key}
                  style={{
                    width: `${(n / r.total) * 100}%`, background: b.color, color: labelOn(b.color),
                    fontSize: 11.5, fontWeight: 600, display: "flex", alignItems: "center",
                    justifyContent: "center", overflow: "hidden",
                  }}
                >
                  {n}
                </div>
              );
            })}
          </div>
          <div style={{ width: 60, flexShrink: 0, fontSize: 12.5, color: INK, fontWeight: 600 }}>
            {r.total} <span style={{ fontWeight: 400, fontSize: 11, color: SLATE }}>total</span>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function CourseInsightsApp() {
  const [courseFiles, setCourseFiles] = useState([]);
  const [passwordFiles, setPasswordFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const [pdfProgress, setPdfProgress] = useState({ done: 0, total: 0 });
  const [fileErrors, setFileErrors] = useState([]);
  const [threshold, setThreshold] = useState(40); // At Risk / Average boundary
  const [avgMax, setAvgMax] = useState(70); // Average / Good boundary
  const [goodMax, setGoodMax] = useState(90); // Good / Excellent boundary
  const [courseRiskThreshold, setCourseRiskThreshold] = useState(50); // course-level (not student-level) at-risk flag
  // Student-level tables (the per-band Student Performance section) are by far the
  // longest part of the report. They always show on screen, but only go into the
  // PDF / HTML export when this is ticked, so a summary-only submission stays short.
  const [includeStudentData, setIncludeStudentData] = useState(false);
  // College name and logo belong to the college profile every tool shares (shared/profile.js, loaded by
  // index.html): typing them here fills them in for the other tools, and changes made elsewhere show up here.
  const PROF = typeof window !== "undefined" ? window.CTProfile : null;
  const [collegeName, setCollegeName] = useState(() => (PROF && PROF.get().collegeName) || "");
  const [collegeLogo, setCollegeLogo] = useState(() => (PROF && PROF.get().collegeLogo) || ""); // data URL, embeds directly so the exported HTML has no external file dependency
  useEffect(() => { if (PROF) PROF.set({ collegeName: collegeName.trim() }); }, [collegeName]);
  useEffect(() => { if (PROF) PROF.set({ collegeLogo }); }, [collegeLogo]);
  useEffect(() => {
    if (!PROF) return;
    PROF.on((p) => {
      setCollegeName((cur) => (cur.trim() === (p.collegeName || "") ? cur : p.collegeName || ""));
      setCollegeLogo((cur) => (cur === (p.collegeLogo || "") ? cur : p.collegeLogo || ""));
    });
  }, []);
  // What is typed in the four threshold boxes. Applied only when all four are valid
  // (0 <= at risk < good < excellent <= 100, course 0-100); otherwise the last valid values stay.
  const [draft, setDraft] = useState({ risk: "40", good: "70", exc: "90", course: "50" });
  const [draftErr, setDraftErr] = useState({ msg: "", bad: [] });
  const setLimit = (field, value) => {
    const d = { ...draft, [field]: value };
    setDraft(d);
    const n = (k) => (String(d[k]).trim() === "" ? NaN : Number(d[k]));
    const r = n("risk"), g = n("good"), x = n("exc"), c = n("course");
    let msg = "", bad = [];
    const names = { risk: "At risk below", good: "Good from", exc: "Excellent from", course: "Course at risk below" };
    for (const k of ["risk", "good", "exc", "course"]) {
      const v = n(k);
      if (isNaN(v) || v < 0 || v > 100) { msg = `"${names[k]}" must be a percentage from 0 to 100.`; bad = [k]; break; }
    }
    if (!msg && !(r < g)) { msg = `"At risk below" (${r}%) must be lower than "Good from" (${g}%).`; bad = ["risk", "good"]; }
    else if (!msg && !(g < x)) { msg = `"Good from" (${g}%) must be lower than "Excellent from" (${x}%).`; bad = ["good", "exc"]; }
    setDraftErr({ msg, bad });
    if (msg) return;
    setThreshold(r); setAvgMax(g); setGoodMax(x); setCourseRiskThreshold(c);
  };
  const [dragOver, setDragOver] = useState(false);
  const [passwordDragOver, setPasswordDragOver] = useState(false);
  const [expandedSections, setExpandedSections] = useState({});
  // Long student tables show their first ROW_CAP rows on screen with a button for the rest:
  // drawing tens of thousands of rows at once froze the page. The HTML download sets
  // exportAll for a moment so it always contains every row; the PDF is built from data.
  const ROW_CAP = 50;
  const [showAll, setShowAll] = useState({});
  const [exportAll, setExportAll] = useState(false);
  // semester history (shared/history.js): what "Save to semester history" stores for this report
  const histRef = useRef({});
  useEffect(() => {
    if (!window.CTHistory) return;
    const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const d = new Date(), iso = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    window.CTHistory.attach({
      tool: "course",
      slot: () => document.getElementById("ct-hist-slot"),
      peek: () => (histRef.current.insights ? { title: "Course progress, " + MON[d.getMonth()] + " " + d.getFullYear(), scope: "All" } : null),
      entry: () => {
        const I = histRef.current.insights; if (!I) return null;
        const share = (n, of) => (of ? (n / of) * 100 : 0);
        const bandOf = (st) => (st.avg === null ? "No courses enabled" : ((I.categorizedStudents.find((c) => c.key !== "notApplicable" && c.test(st.avg)) || {}).title || ""));
        return {
          title: "Course progress, " + MON[d.getMonth()] + " " + d.getFullYear(), date: iso, scope: "All",
          files: (histRef.current.courseFiles || []).map((f) => f.fileName),
          metrics: [
            { key: "avg", label: "Average completion", kind: "pct" }, { key: "atRiskPct", label: "At risk", kind: "pct" },
            { key: "atRisk", label: "Students at risk", kind: "count" }, { key: "students", label: "Students", kind: "count" },
          ],
          overall: { avg: I.overallAvg, atRiskPct: share(I.totalAtRisk, I.totalEvaluable), atRisk: I.totalAtRisk, students: I.totalStudents },
          sections: I.sections.map((s) => ({ name: s.label, values: { avg: s.avgOfAvgs, atRiskPct: share(s.atRisk.length, s.studentCount - s.notApplicableCount), atRisk: s.atRisk.length, students: s.studentCount } })),
          valueLabel: "Completion %",
          students: I.allStudentsFlat.map((st) => ({ id: st.id, name: st.name, section: st.sectionLabel, value: st.avg, status: bandOf(st) })),
        };
      },
    });
  }, []);
  const capRows = (key, list) => (exportAll || showAll[key] || list.length <= ROW_CAP + 10 ? list : list.slice(0, ROW_CAP));
  const MoreRows = ({ k, shown, total }) => (shown < total ? (
    <button type="button" className="cip-btn no-print" onClick={() => setShowAll((p) => ({ ...p, [k]: true }))}
      style={{ marginTop: 8, background: "transparent", color: "var(--cip-action)", border: "1px solid var(--cip-action)", borderRadius: 4, padding: "6px 12px", fontSize: 12.5, fontWeight: 600 }}>
      Show all {total} students ({total - shown} more)
    </button>
  ) : null);
  const inputRef = useRef(null);
  const passwordInputRef = useRef(null);
  const logoInputRef = useRef(null);
  const reportRef = useRef(null);

  const handleLogoFile = useCallback((file) => {
    if (!file) return;
    if (!/^image\//.test(file.type)) return;
    const reader = new FileReader();
    reader.onload = () => setCollegeLogo(reader.result);
    reader.readAsDataURL(file);
  }, []);

  const handleFiles = useCallback(async (fileList) => {
    setBusy(true);
    const newErrors = [];
    const newCourse = [];
    const newPassword = [];
    for (const file of Array.from(fileList)) {
      if (!/\.xlsx?$/i.test(file.name)) {
        newErrors.push(`${file.name}: not an Excel file, skipped.`);
        continue;
      }
      try {
        const parsed = await parseWorkbook(file);
        if (parsed.kind === "course") newCourse.push(parsed);
        else newPassword.push(parsed);
      } catch (e) {
        newErrors.push(`${file.name}: ${e.message || "could not be read"}`);
      }
    }
    setCourseFiles((prev) => {
      const map = new Map(prev.map((f) => [f.fileName, f]));
      newCourse.forEach((f) => map.set(f.fileName, f));
      return Array.from(map.values());
    });
    setPasswordFiles((prev) => {
      const map = new Map(prev.map((f) => [f.fileName, f]));
      newPassword.forEach((f) => map.set(f.fileName, f));
      return Array.from(map.values());
    });
    setFileErrors(newErrors);
    setBusy(false);
  }, []);

  const onDrop = (e) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files?.length) handleFiles(e.dataTransfer.files);
  };

  // Dedicated path for password-not-set files: dropped here, they always go
  // through the lenient parser above rather than the combined auto-detector,
  // so a file whose header doesn't exactly match "Created Time" (different
  // wording, extra columns, reordered columns) still parses correctly instead
  // of silently falling through to the course-report branch and rendering
  // as garbled/empty data.
  const handlePasswordFiles = useCallback(async (fileList) => {
    setBusy(true);
    const newErrors = [];
    const newPassword = [];
    for (const file of Array.from(fileList)) {
      if (!/\.xlsx?$/i.test(file.name)) {
        newErrors.push(`${file.name}: not an Excel file, skipped.`);
        continue;
      }
      try {
        const parsed = await parsePasswordWorkbook(file);
        newPassword.push(parsed);
      } catch (e) {
        newErrors.push(`${file.name}: ${e.message || "could not be read"}`);
      }
    }
    setPasswordFiles((prev) => {
      const map = new Map(prev.map((f) => [f.fileName, f]));
      newPassword.forEach((f) => map.set(f.fileName, f));
      return Array.from(map.values());
    });
    setFileErrors(newErrors);
    setBusy(false);
  }, []);

  const onPasswordDrop = (e) => {
    e.preventDefault();
    setPasswordDragOver(false);
    if (e.dataTransfer.files?.length) handlePasswordFiles(e.dataTransfer.files);
  };

  const removeCourseFile = (name) => setCourseFiles((p) => p.filter((f) => f.fileName !== name));
  const removePasswordFile = (name) => setPasswordFiles((p) => p.filter((f) => f.fileName !== name));
  const clearAll = () => { setCourseFiles([]); setPasswordFiles([]); setFileErrors([]); setShowAll({}); };

  // ---------- aggregation ----------
  const insights = useMemo(() => {
    if (!courseFiles.length) return null;

    // Group every student by their own "Groups" cell value — not by which
    // file they came from. This is what makes a single combined workbook
    // (many sections stacked in one sheet) split apart into the right
    // sections, while multiple individual per-section files that happen to
    // share a Groups value still merge together correctly.
    // The same student can come in twice: a combined sheet plus a per-section
    // file, or a repeated row. Match on email, then Member Id, then name, and
    // keep the higher progress for each course (progress only goes up).
    const keyOf = (st) => (st.email && st.email.toLowerCase()) || (st.id && "id:" + st.id.toLowerCase()) || "nm:" + String(st.name).toLowerCase();
    const byKey = new Map();
    let mergedCount = 0;
    const firstFile = new Map();
    courseFiles.forEach((f) => {
      f.students.forEach((st) => {
        const k = keyOf(st);
        const o = byKey.get(k);
        if (!o) { byKey.set(k, { ...st, courseValues: { ...st.courseValues } }); firstFile.set(k, f.fileName); return; }
        mergedCount++;
        Object.entries(st.courseValues).forEach(([h, cv]) => {
          const ov = o.courseValues[h];
          if (!ov || !ov.enabled || (cv.enabled && cv.value > ov.value)) o.courseValues[h] = cv;
        });
        if (!o.id && st.id) o.id = st.id;
        if (!o.email && st.email) o.email = st.email;
        if (!(o.groups && String(o.groups).trim()) && st.groups) o.groups = st.groups;
        const en = Object.values(o.courseValues).filter((cv) => cv.enabled);
        o.avg = en.length ? en.reduce((a, cv) => a + cv.value, 0) / en.length : null;
      });
    });
    const totalCapped = courseFiles.reduce((a, f) => a + (f.capped || 0), 0);
    const allCourses = new Map();
    courseFiles.forEach((f) => f.courses.forEach((c) => { if (!allCourses.has(c.key)) allCourses.set(c.key, c); }));

    const sectionMap = new Map();
    byKey.forEach((st, k) => {
      const fileName = firstFile.get(k);
      const rawGroup = (st.groups && String(st.groups).trim()) || "";
      const meta = parseSectionMeta(rawGroup, fileName);
      const key = meta.label;
      if (!sectionMap.has(key)) {
        sectionMap.set(key, { ...meta, fileNames: new Set(), courseMap: new Map(), students: [] });
      }
      const entry = sectionMap.get(key);
      entry.fileNames.add(fileName);
      Object.keys(st.courseValues).forEach((h) => { if (!entry.courseMap.has(h) && allCourses.has(h)) entry.courseMap.set(h, allCourses.get(h)); });
      entry.students.push(st);
    });

    const sections = Array.from(sectionMap.values())
      .map((sec) => {
        const courses = Array.from(sec.courseMap.values());
        const studentCount = sec.students.length;
        // Students with avg === null have no course in this file enabled for
        // them at all ("--" everywhere) — exclude them from the average so
        // they don't quietly drag the section's completion rate toward 0.
        const evaluableStudents = sec.students.filter((s) => s.avg !== null);
        const avgOfAvgs = evaluableStudents.length
          ? evaluableStudents.reduce((s, st) => s + st.avg, 0) / evaluableStudents.length
          : 0;
        const perCourse = courses
          .map((c) => {
            let sum = 0, notStartedCount = 0, completeCount = 0, seen = 0;
            sec.students.forEach((st) => {
              const cv = st.courseValues[c.key];
              if (!cv || !cv.enabled) return; // course wasn't provided, or is explicitly "--" (not enabled) for this student
              seen++;
              sum += cv.value;
              if (cv.notStarted) notStartedCount++;
              if (cv.value >= COMPLETE_THRESHOLD) completeCount++;
            });
            return {
              ...c,
              avg: seen ? sum / seen : 0,
              notStartedCount,
              completeCount,
              notStartedRate: seen ? notStartedCount / seen : 0,
              enabledCount: seen,
            };
          })
          // A course nobody in this section has enabled (every student showed
          // "--" for it) isn't part of this section's curriculum at all —
          // drop it here so it doesn't show up as a misleading 0.0% bar. This
          // is evaluated per section (not globally, and not against any fixed
          // expected course count), so a section where only 2 of the file's
          // courses are enabled, and another where all 3 are, are each
          // reported against just the courses that actually apply to them.
          .filter((c) => c.enabledCount > 0);
        const atRisk = evaluableStudents.filter((s) => s.avg < threshold);
        const startedCount = sec.students.filter((s) => Object.values(s.courseValues).some((cv) => cv.enabled && !cv.notStarted)).length;
        const notApplicableCount = sec.students.filter((s) => s.avg === null).length;
        const notStartedCount = studentCount - startedCount - notApplicableCount;
        return {
          batch: sec.batch, branch: sec.branch, section: sec.section, label: sec.label,
          fileName: Array.from(sec.fileNames).join(", "),
          studentCount, evaluableCount: evaluableStudents.length, avgOfAvgs, perCourse, atRisk, startedCount, notStartedCount, notApplicableCount,
          students: sec.students, courses,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label));

    const totalStudents = sections.reduce((s, sec) => s + sec.studentCount, 0);
    const totalEvaluable = sections.reduce((s, sec) => s + sec.evaluableCount, 0);
    // Weighted by evaluable students (those with at least one enabled course),
    // not total headcount, so sections full of "--" placeholders don't drag
    // the overall figure down with averages that were never really 0%.
    const overallAvg = totalEvaluable
      ? sections.reduce((s, sec) => s + sec.avgOfAvgs * sec.evaluableCount, 0) / totalEvaluable
      : 0;
    const totalAtRisk = sections.reduce((s, sec) => s + sec.atRisk.length, 0);
    const totalNotApplicable = sections.reduce((s, sec) => s + sec.notApplicableCount, 0);

    // password issues joined to sections — grouped the same way, by each
    // entry's own Groups value, so a combined password export splits apart
    // just like the combined course export does.
    const pwBySection = {};
    passwordFiles.forEach((f) => {
      f.entries.forEach((entry) => {
        const rawGroup = (entry.groups && String(entry.groups).trim()) || "";
        const meta = parseSectionMeta(rawGroup, f.fileName);
        const key = meta.label;
        if (!pwBySection[key]) pwBySection[key] = { meta, entries: [] };
        pwBySection[key].entries.push(entry);
      });
    });
    const totalPasswordIssues = Object.values(pwBySection).reduce((s, g) => s + g.entries.length, 0);

    // enrollment/activation summary table (mirrors the CodeTantra group dashboard view)
    const enrollment = sections.map((sec) => {
      const passwordNotSet = pwBySection[sec.label]?.entries.length || 0;
      return {
        label: sec.label,
        started: sec.startedCount,
        notStarted: sec.notStartedCount,
        notApplicable: sec.notApplicableCount,
        passwordNotSet,
        subTotal: sec.studentCount + passwordNotSet,
      };
    });
    const enrollmentTotals = enrollment.reduce((acc, r) => ({
      started: acc.started + r.started,
      notStarted: acc.notStarted + r.notStarted,
      notApplicable: acc.notApplicable + r.notApplicable,
      passwordNotSet: acc.passwordNotSet + r.passwordNotSet,
      subTotal: acc.subTotal + r.subTotal,
    }), { started: 0, notStarted: 0, notApplicable: 0, passwordNotSet: 0, subTotal: 0 });

    // branch grouping for course comparison charts
    const branches = {};
    sections.forEach((sec) => {
      if (!branches[sec.branch]) branches[sec.branch] = { sections: [], courseAgg: new Map() };
      branches[sec.branch].sections.push(sec);
      sec.perCourse.forEach((c) => {
        const agg = branches[sec.branch].courseAgg.get(c.key) || {
          label: c.label, code: c.code, sumPct: 0, students: 0, notStarted: 0,
        };
        // Weight by students the course is enabled for, not the whole section,
        // so "--" (not enabled) students don't skew the branch average.
        agg.sumPct += c.avg * c.enabledCount;
        agg.students += c.enabledCount;
        agg.notStarted += c.notStartedCount;
        branches[sec.branch].courseAgg.set(c.key, agg);
      });
    });
    const branchCharts = Object.entries(branches).map(([branch, data]) => ({
      branch,
      courses: Array.from(data.courseAgg.values()).map((c) => ({
        ...c,
        avg: c.students ? c.sumPct / c.students : 0,
        notStartedRate: c.students ? c.notStarted / c.students : 0,
      })),
    }));

    // Every student, flattened across all sections, with section label and
    // not-started course list attached — the base list the performance
    // categories below are filtered from. notStartedCourses only lists
    // courses that are actually enabled for the student; a "--" course
    // isn't something they "haven't started", it just doesn't apply to them.
    const allStudentsFlat = sections.flatMap((sec) => sec.students.map((s) => ({
      ...s,
      sectionLabel: sec.label,
      notStartedCourses: sec.courses
        .filter((c) => s.courseValues[c.key] && s.courseValues[c.key].enabled && s.courseValues[c.key].notStarted)
        .map((c) => c.label),
    })));

    // Full-picture performance bands: everyone with a measurable average is
    // shown, not just the at-risk group, so the report covers at-risk /
    // average / good / excellent completion. Boundaries are user-configurable
    // (threshold, avgMax, goodMax) rather than fixed, since what counts as
    // "good" varies by cohort, course difficulty, and how far into the term
    // it is. Guard against the boundaries being dragged out of order so the
    // bands never invert into an impossible range.
    const b1 = threshold;
    const b2 = Math.max(avgMax, b1);
    const b3 = Math.max(goodMax, b2);
    const categoryDefs = [
      { key: "excellent", title: "Excellent", range: `${b3}% and above`, color: GREEN, test: (avg) => avg >= b3 },
      { key: "good", title: "Good", range: `${b2}%–${(b3 - 0.1).toFixed(1)}%`, color: NAVY_SOFT, test: (avg) => avg >= b2 && avg < b3 },
      { key: "average", title: "Average", range: `${b1}%–${(b2 - 0.1).toFixed(1)}%`, color: AMBER, test: (avg) => avg >= b1 && avg < b2 },
      { key: "atRisk", title: "At Risk", range: `below ${b1}%`, color: RUST, test: (avg) => avg < b1 },
    ];
    // Students with avg === null have zero enabled courses in this dataset
    // ("--" across the board) — they can't be scored into any completion
    // band, so they get their own bucket instead of silently vanishing or
    // dragging "At Risk" down with a fake 0%.
    const evaluableFlat = allStudentsFlat.filter((s) => s.avg !== null);
    const notApplicableFlat = allStudentsFlat.filter((s) => s.avg === null);
    const categorizedStudents = categoryDefs.map((c) => ({
      ...c,
      students: evaluableFlat.filter((s) => c.test(s.avg)).sort((a, b) => b.avg - a.avg),
    }));
    if (notApplicableFlat.length) {
      categorizedStudents.push({
        key: "notApplicable",
        title: "No Enabled Courses",
        range: `no course in this report applies to them`,
        color: SLATE,
        students: notApplicableFlat.sort((a, b) => a.name.localeCompare(b.name)),
      });
    }
    const atRiskAll = categorizedStudents.find((c) => c.key === "atRisk").students;

    // Per-section student counts for each of the four scored bands, feeding
    // the stacked "performance bands by section" chart. Uses the same
    // categorizedStudents lists as the tables below, so the chart and the
    // Student Performance tables can never disagree.
    const bandKeys = categoryDefs.map((c) => c.key);
    const bandBySection = sections.map((sec) => {
      const counts = {};
      bandKeys.forEach((k) => {
        counts[k] = categorizedStudents.find((c) => c.key === k).students.filter((s) => s.sectionLabel === sec.label).length;
      });
      const total = bandKeys.reduce((sum, k) => sum + counts[k], 0);
      return { label: sec.label, counts, total };
    });

    const topPerformers = [...evaluableFlat].sort((a, b) => b.avg - a.avg).slice(0, 5);

    const sortedByAvg = [...sections].sort((a, b) => a.avgOfAvgs - b.avgOfAvgs);
    const weakestSection = sortedByAvg[0];
    const strongestSection = sortedByAvg[sortedByAvg.length - 1];

    let weakestCourse = null;
    branchCharts.forEach((b) => {
      b.courses.forEach((c) => {
        if (!weakestCourse || c.notStartedRate > weakestCourse.notStartedRate) {
          weakestCourse = { ...c, branch: b.branch };
        }
      });
    });

    const batches = Array.from(new Set(sections.map((s) => s.batch))).filter((b) => b !== "—");

    return {
      sections, totalStudents, totalEvaluable, overallAvg, totalAtRisk, totalNotApplicable, pwBySection, totalPasswordIssues,
      branchCharts, allStudentsFlat, categorizedStudents, bandBySection, atRiskAll, topPerformers,
      weakestSection, strongestSection, weakestCourse, batches, enrollment, enrollmentTotals,
      mergedCount, totalCapped, branchCount: branchCharts.length,
    };
  }, [courseFiles, passwordFiles, threshold, avgMax, goodMax]);
  histRef.current = { insights, courseFiles };   // for the semester history panel

  // Course-level at-risk count: how many (section, course) pairs fall below the
  // configurable course-risk threshold. Kept outside the insights useMemo since it
  // only re-slices sec.perCourse (already computed there) by courseRiskThreshold —
  // recomputing this alone on every threshold tweak is cheap and avoids widening
  // the memo's dependency list.
  const totalAtRiskCourses = insights
    ? insights.sections.reduce((sum, sec) => sum + sec.perCourse.filter((c) => c.avg < courseRiskThreshold).length, 0)
    : 0;

  const generatedDate = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });

  const toggleSection = (label) => setExpandedSections((p) => ({ ...p, [label]: !p[label] }));

  // Printing straight from the app is unreliable in some browsers,
  // so instead we package the rendered report into a standalone HTML file the
  // person can open in a normal browser tab, where "Print / Save as PDF" always works.
  const downloadReport = () => {
    if (!reportRef.current) return;
    flushSync(() => setExportAll(true));   // every student row, not just the first ROW_CAP
    const clone = reportRef.current.cloneNode(true);
    setExportAll(false);
    if (!includeStudentData) {
      clone.querySelectorAll('[data-student-data="true"]').forEach((el) => el.remove());
    }
    const contentHTML = clone.outerHTML;
    const cleanCollege = collegeName.trim();
    const escapedCollege = cleanCollege.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const docTitle = cleanCollege ? `${escapedCollege} · Course Progress Report` : "Course Progress Report";
    const faviconHref = collegeLogo || "data:image/svg+xml," + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="18" fill="${NAVY}"/><circle cx="50" cy="50" r="24" fill="#C2410C"/></svg>`
    );
    const doc = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<link rel="icon" href="${faviconHref}" />
<title>${docTitle}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap');
  * { box-sizing: border-box; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; color-adjust: exact; }
  body { font-family: 'Inter', -apple-system, sans-serif; background: ${PAPER}; margin: 0; padding: 28px; color: ${INK}; }
  table.cip-table { width: 100%; border-collapse: collapse; font-size: 13px; }
  table.cip-table th { text-align: left; font-weight: 600; color: ${SLATE}; font-size: 11px;
    letter-spacing: 0.4px; text-transform: uppercase; padding: 8px 10px; border-bottom: 2px solid ${NAVY}; }
  table.cip-table td { padding: 8px 10px; border-bottom: 1px solid ${PAPER_LINE}; }
  table.cip-table tr:last-child td { border-bottom: none; }
  .print-bar { position: sticky; top: 0; display: flex; justify-content: flex-end; padding: 10px 0 18px; background: ${PAPER}; z-index: 10; }
  .print-btn { background: #C2410C; color: #FFFFFF; font-weight: 600; font-size: 14px; border: none;
    padding: 10px 20px; border-radius: 4px; cursor: pointer; font-family: 'Inter', sans-serif; }
  /* Let cards flow and pack naturally onto pages — only keep a single card from
     splitting across a page boundary. No forced page-before, so the print engine
     fits as many cards as actually fit on each page based on real height. */
  .cip-card, .cip-chart-card { break-inside: avoid; -webkit-column-break-inside: avoid; page-break-inside: avoid; }
  table.cip-table tr { break-inside: avoid; page-break-inside: avoid; }
  @media print {
    .print-bar { display: none; }
    .print-bar-hint { display: none; }
    body { padding: 0; background: #fff; }
    * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; }
  }
</style>
</head>
<body>
  <div class="print-bar"><button class="print-btn" onclick="window.print()">Print / Save as PDF</button></div>
  <div style="font-size: 12px; color: ${SLATE}; text-align: right; margin-top: -8px;" class="print-bar-hint">
    Tip: in the print dialog, turn <strong>"Background graphics"</strong> ON (so bars/shading show up) and
    <strong>"Headers and footers"</strong> OFF (so the browser doesn't add its own date/time and file path to each page).
  </div>
  ${contentHTML}
</body>
</html>`;
    const blob = new Blob([doc], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const slug = reportFileSlug();
    a.download = slug ? `${slug}-course-progress-report.html` : "course-progress-report.html";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const reportFileSlug = () => {
    const clean = collegeName.trim();
    return clean ? clean.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") : "";
  };

  // Excel copy of the report: plain numbers so every sheet can be sorted and filtered.
  const [xlsxError, setXlsxError] = useState("");
  const downloadXlsx = () => {
    if (!insights) return;
    setXlsxError("");
    try {
      const r1 = (x) => Math.round(x * 10) / 10;
      const wb = XLSX.utils.book_new();
      const add = (name, aoa, widths) => {
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws["!cols"] = widths.map((w) => ({ wch: w }));
        XLSX.utils.book_append_sheet(wb, ws, name);
      };
      const I = insights;
      const band = (key) => I.categorizedStudents.find((c) => c.key === key);
      const bandOf = (st) => (st.avg === null ? "No enabled courses" : (I.categorizedStudents.find((c) => c.key !== "notApplicable" && c.test(st.avg)) || {}).title || "");
      add("Summary", [
        ["College / Institute", collegeName.trim()],
        ["Generated", generatedDate],
        ["Sections", I.sections.length],
        ["Students", I.totalStudents],
        ["Overall average completion (%)", r1(I.overallAvg)],
        ["At risk below (%)", threshold],
        ["Good from (%)", avgMax],
        ["Excellent from (%)", goodMax],
        ["Course at risk below (%)", courseRiskThreshold],
        ["At risk students", I.totalAtRisk],
        ["Average students", band("average").students.length],
        ["Good students", band("good").students.length],
        ["Excellent students", band("excellent").students.length],
        ["Students with no enabled course", I.totalNotApplicable],
        ["Passwords not set", I.totalPasswordIssues],
        ["Repeated rows merged", I.mergedCount],
        ["Values set to 0-100%", I.totalCapped],
      ], [32, 40]);
      add("Sections", [
        ["Section", "Students", "Started", "Not started", "No enabled course", "Password not set", "Average completion (%)", "At risk"],
        ...I.sections.map((sec, i) => [sec.label, sec.studentCount, sec.startedCount, sec.notStartedCount, sec.notApplicableCount,
          I.enrollment[i].passwordNotSet, r1(sec.avgOfAvgs), sec.atRisk.length]),
      ], [18, 10, 10, 12, 18, 16, 22, 10]);
      add("Courses", [
        ["Section", "Course", "Code", "Students enabled", "Average completion (%)", "Not started", "Completed", "Course at risk"],
        ...I.sections.flatMap((sec) => sec.perCourse.map((c) => [sec.label, c.label, c.code, c.enabledCount, r1(c.avg), c.notStartedCount, c.completeCount, c.avg < courseRiskThreshold ? "Yes" : "No"])),
      ], [18, 30, 10, 16, 22, 12, 12, 14]);
      const courseList = [];
      I.sections.forEach((sec) => sec.courses.forEach((c) => { if (!courseList.some((x) => x.key === c.key)) courseList.push(c); }));
      add("Students", [
        ["Member Id", "Name", "Email", "Section", ...courseList.map((c) => c.label + " (%)"), "Average (%)", "Band", "Courses not started"],
        ...I.allStudentsFlat.slice().sort((a, b) => a.sectionLabel.localeCompare(b.sectionLabel) || (b.avg ?? -1) - (a.avg ?? -1)).map((st) => [
          st.id, st.name, st.email, st.sectionLabel,
          ...courseList.map((c) => { const cv = st.courseValues[c.key]; return cv && cv.enabled ? r1(cv.value) : "Not enabled"; }),
          st.avg === null ? "" : r1(st.avg), bandOf(st), st.notStartedCourses.join(", "),
        ]),
      ], [14, 24, 28, 16, ...courseList.map(() => 16), 12, 18, 30]);
      const pw = Object.values(I.pwBySection).flatMap((g) => g.entries.map((e) => [g.meta.label, e.name, e.email, e.createdTime]));
      if (pw.length) add("Password not set", [["Section", "Name", "Email", "Created"], ...pw], [16, 24, 30, 20]);
      const slug = reportFileSlug();
      XLSX.writeFile(wb, slug ? `${slug}-course-progress-report.xlsx` : "course-progress-report.xlsx");
    } catch (err) {
      console.error(err);
      setXlsxError("Couldn't create the Excel file: " + (err.message || err));
    }
  };

  // Direct-to-PDF export: the report is written as a real PDF (searchable text, vector charts,
  // tables that break between rows and repeat their headings), see pdfReport.js.
  const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0));
  const downloadPdf = async () => {
    if (!insights) return;
    setGeneratingPdf(true);
    setPdfError("");
    setPdfProgress({ done: 0, total: 0 });
    await yieldToBrowser(); // let the "Generating PDF…" button state paint before the work starts
    try {
      const pdf = buildCoursePdf({
        insights, collegeName, collegeLogo, generatedDate, threshold, avgMax, goodMax,
        courseRiskThreshold, totalAtRiskCourses, includeStudentData,
      });
      const slug = reportFileSlug();
      pdf.save(slug ? `${slug}-course-progress-report.pdf` : "course-progress-report.pdf");
    } catch (err) {
      console.error(err);
      setPdfError("Couldn't generate the PDF in this browser. Try the HTML download and print it instead.");
    } finally {
      setGeneratingPdf(false);
    }
  };

  return (
    <div className="cip-shell" style={{
      fontFamily: "'Inter', -apple-system, sans-serif", minHeight: "100vh", color: D_TEXT, paddingBottom: 60,
      background: "var(--cip-shell)",
      backgroundAttachment: "fixed",
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@500;600;700&family=Inter:wght@400;500;600;700&family=Sora:wght@600;700&display=swap');
        * { box-sizing: border-box; }
        html, body { margin: 0; background: ${D_BG}; }
        .cip-shell input::placeholder { color: var(--cip-muted); }
        .cip-btn { cursor: pointer; border: none; font-family: inherit; }
        .cip-btn:disabled { opacity: 0.5; cursor: not-allowed; }
        table.cip-table { width: 100%; border-collapse: collapse; font-size: 13px; }
        table.cip-table th { text-align: left; font-weight: 600; color: ${SLATE}; font-size: 11px;
          letter-spacing: 0.4px; text-transform: uppercase; padding: 8px 10px; border-bottom: 2px solid ${NAVY}; }
        table.cip-table td { padding: 8px 10px; border-bottom: 1px solid ${PAPER_LINE}; }
        table.cip-table tr:last-child td { border-bottom: none; }
        @media print {
          .no-print { display: none !important; }
          body, .cip-root { background: #fff !important; }
          .cip-page { box-shadow: none !important; margin: 0 !important; padding: 0 !important; max-width: none !important; }
          .cip-card, .cip-chart-card { break-inside: avoid; page-break-inside: avoid; }
          table.cip-table tr { break-inside: avoid; page-break-inside: avoid; }
          * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; }
        }
      `}</style>

      {/* ---------- tool header, same as every other tool (styled by shared/skin/tool.css) ---------- */}
      <div className="no-print ct-bar ct-bar-solo">
        <div className="ct-bar-in">
          <a className="ct-back" href="../index.html" aria-label="Back to all course reports">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
            <span>All courses</span>
          </a>
          <div className="ct-th">
            <span className="ct-th-ic c" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M2 8l10-4 10 4-10 4z" /><path d="M6 10v5c0 1.7 2.7 3 6 3s6-1.3 6-3v-5" /></svg></span>
            <div className="ct-th-t"><b>Course progress insights</b><small>Course completion by section, for your SPOC</small></div>
          </div>
        </div>
      </div>

      {/* ---------- Upload / control zone (no-print) ---------- */}
      <div className="no-print" style={{ background: "var(--cip-bar)", borderBottom: "1px solid var(--cip-line2)", backdropFilter: "blur(6px)" }}>
        <div style={{ height: 1, background: "var(--cip-line2)" }} />
        <div style={{ padding: "34px 32px 26px" }}>
          <div style={{ maxWidth: 1080, margin: "0 auto" }}>

            {/* masthead: seal + wordmark beside the document-intake tray */}
            <div style={{ display: "flex", gap: 36, flexWrap: "wrap", marginBottom: 24 }}>
              <div style={{ flex: "1 1 360px", minWidth: 280 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 14 }}>
                  <div style={{
                    width: 46, height: 46, borderRadius: "50%", border: `1.5px solid ${GOLD_SOFT}`,
                    display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                    background: "transparent",
                  }}>
                    <GraduationCap size={20} color="currentColor" style={{ color: GOLD_SOFT }} />
                  </div>
                  <div>
                    <h1 style={{ margin: 0, fontFamily: "'Sora', 'Inter', sans-serif", fontSize: 25, fontWeight: 700, color: D_TEXT, lineHeight: 1.15 }}>
                      See how every section is progressing
                    </h1>
                    <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontStyle: "italic", fontSize: 13.5, color: D_MUTED, marginTop: 3 }}>
                      Compiled for your SPOC, section by section
                    </div>
                  </div>
                </div>
                <div style={{ color: D_MUTED, fontSize: 13, lineHeight: 1.75, maxWidth: 440 }}>
                  Upload section-wise CodeTantra course reports: individual per-section files, or one combined
                  workbook with every section stacked together. Sections are always read from each row's
                  "Groups" column, and everything compiles into a single consolidated report.
                </div>
              </div>

              <div style={{ flex: "1 1 320px", minWidth: 280, display: "flex", flexDirection: "column" }}>
                <div
                  className={"cip-drop ct-drop" + (dragOver ? " ct-over" : "") + (courseFiles.length ? " ct-drop-compact" : "")}
                  role="button" tabIndex={0}
                  onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={onDrop}
                  onClick={() => inputRef.current?.click()}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inputRef.current?.click(); } }}
                  style={courseFiles.length ? undefined : { flex: "1 1 auto" }}
                >
                  <DropIcon />
                  <strong className="ct-drop-t">{busy ? "Reading files…" : courseFiles.length ? "Drop more exports to add them" : "Drop your Excel exports here"}</strong>
                  <span className="ct-drop-s">or <u>click to browse</u></span>
                  <span className="ct-drop-fmt"><i>.xlsx</i><i>.xls</i></span>
                  <span className="ct-drop-note">
                    Group-wise course reports and password-not-set reports, one section per file or one combined sheet, any number at once
                  </span>
                  <input
                    ref={inputRef} type="file" multiple accept=".xlsx,.xls"
                    style={{ display: "none" }}
                    onChange={(e) => e.target.files?.length && handleFiles(e.target.files)}
                  />
                </div>

                {!courseFiles.length && <div className="ct-sample">
                  <button type="button" onClick={() => window.CTDetect && window.CTDetect.samples("course")}>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l4 4v14H7z" /><path d="M14 3v4h4M10 13h5M10 17h5" /></svg>
                    Try it with sample data
                  </button>
                </div>}

                {/* Dedicated password-not-set dropzone. Separate from the box above
                    so a password export that isn't being detected/rendered correctly
                    through the combined uploader can be dropped here instead — this
                    path always parses it as a password report using flexible column
                    matching, rather than relying on an exact "Created Time" header. */}
                <div
                  className={"cip-drop ct-drop ct-drop-mini" + (passwordDragOver ? " ct-over" : "")}
                  role="button" tabIndex={0}
                  onDragOver={(e) => { e.preventDefault(); setPasswordDragOver(true); }}
                  onDragLeave={() => setPasswordDragOver(false)}
                  onDrop={onPasswordDrop}
                  onClick={() => passwordInputRef.current?.click()}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); passwordInputRef.current?.click(); } }}
                  style={{ marginTop: 10 }}
                >
                  <span className="ct-drop-ic" aria-hidden="true"><KeyRound size={17} /></span>
                  <span style={{ minWidth: 0 }}>
                    <strong className="ct-drop-t">{busy ? "Reading…" : "Password-not-set file not showing right? Drop it here"}</strong>
                    <span className="ct-drop-s">Read as a password report, whatever the column names or order</span>
                  </span>
                  <input
                    ref={passwordInputRef} type="file" multiple accept=".xlsx,.xls"
                    style={{ display: "none" }}
                    onChange={(e) => e.target.files?.length && handlePasswordFiles(e.target.files)}
                  />
                </div>
              </div>
            </div>

            {/* letterhead fields — college name & logo, set off from the masthead by a hairline */}
            <div style={{
              borderTop: "1px solid var(--cip-line2)", paddingTop: 18,
              display: "flex", gap: 20, flexWrap: "wrap",
            }}>
              <label style={{ display: "block", flex: "1 1 320px" }}>
                <div style={{ color: D_MUTED, fontSize: 12.5, marginBottom: 5 }}>College / Institute name (shown on the report)</div>
                <input
                  type="text"
                  value={collegeName}
                  onChange={(e) => setCollegeName(e.target.value)}
                  placeholder="e.g. Sreenidhi Institute of Science and Technology"
                  style={{
                    width: "100%", maxWidth: 420, padding: "8px 10px", borderRadius: 4,
                    border: `1px solid ${D_LINE}`, background: D_FIELD, color: D_TEXT, fontSize: 13.5,
                  }}
                />
              </label>

              <div style={{ flex: "0 0 auto" }}>
                <div style={{ color: D_MUTED, fontSize: 12.5, marginBottom: 5 }}>College logo (optional)</div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {collegeLogo && (
                    <img
                      src={collegeLogo} alt="College logo preview"
                      style={{ height: 34, maxWidth: 90, objectFit: "contain", background: "#FFFFFF", borderRadius: 3, padding: 2, border: `1px solid ${PAPER_LINE}` }}
                    />
                  )}
                  <button
                    type="button"
                    className="cip-btn"
                    onClick={() => logoInputRef.current?.click()}
                    style={{
                      background: D_PANEL, color: D_TEXT, fontSize: 12.5,
                      border: `1px solid ${D_LINE}`, borderRadius: 4, padding: "7px 12px",
                    }}
                  >
                    {collegeLogo ? "Change logo" : "Upload logo"}
                  </button>
                  {collegeLogo && (
                    <X
                      size={16}
                      style={{ cursor: "pointer", color: D_MUTED }}
                      onClick={() => setCollegeLogo("")}
                    />
                  )}
                  <input
                    ref={logoInputRef} type="file" accept="image/*"
                    style={{ display: "none" }}
                    onChange={(e) => handleLogoFile(e.target.files?.[0])}
                  />
                </div>
              </div>
            </div>

            {fileErrors.length > 0 && (
              <div style={{ marginTop: 16, background: "rgba(179,38,30,0.1)", border: `1px solid ${RUST}`, borderRadius: 4, padding: "10px 14px" }}>
                {fileErrors.map((e, i) => (
                  <div key={i} style={{ color: "var(--cip-danger)", fontSize: 12.5, display: "flex", gap: 6, alignItems: "flex-start" }}>
                    <AlertTriangle size={13} style={{ marginTop: 2, flexShrink: 0 }} /> {e}
                  </div>
                ))}
              </div>
            )}

            {(courseFiles.length > 0 || passwordFiles.length > 0) && (
              <div style={{ marginTop: 16, display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                {courseFiles.map((f) => {
                  const distinctGroups = new Set(
                    f.students.map((s) => (s.groups && String(s.groups).trim()) || "Unspecified")
                  ).size;
                  return (
                    <span key={f.fileName} style={{
                      display: "inline-flex", alignItems: "center", gap: 6,
                      background: D_PANEL, border: `1px solid ${D_LINE}`,
                      color: D_TEXT, fontSize: 12, padding: "5px 6px 5px 10px", borderRadius: 3,
                    }}>
                      <FileSpreadsheet size={12} color="currentColor" style={{ color: GOLD_SOFT }} />
                      {f.fileName}{" "}
                      <span style={{ color: D_MUTED }}>
                        · {f.students.length} students{distinctGroups > 1 ? ` · ${distinctGroups} sections` : ""}
                      </span>
                      <X size={13} style={{ cursor: "pointer", marginLeft: 2 }} onClick={() => removeCourseFile(f.fileName)} />
                    </span>
                  );
                })}
                {passwordFiles.map((f) => {
                  const distinctGroups = new Set(
                    f.entries.map((e) => (e.groups && String(e.groups).trim()) || "Unspecified")
                  ).size;
                  return (
                    <span key={f.fileName} style={{
                      display: "inline-flex", alignItems: "center", gap: 6,
                      background: D_PANEL, border: `1px solid ${D_LINE}`,
                      color: D_TEXT, fontSize: 12, padding: "5px 6px 5px 10px", borderRadius: 3,
                    }}>
                      <KeyRound size={12} color="currentColor" style={{ color: GOLD_SOFT }} />
                      {f.fileName}{" "}
                      <span style={{ color: D_MUTED }}>
                        · {f.entries.length} no password{distinctGroups > 1 ? ` · ${distinctGroups} sections` : ""}
                      </span>
                      <X size={13} style={{ cursor: "pointer", marginLeft: 2 }} onClick={() => removePasswordFile(f.fileName)} />
                    </span>
                  );
                })}
                <button className="cip-btn" onClick={clearAll} style={{
                  background: "none", color: D_MUTED, fontSize: 12, textDecoration: "underline", padding: "4px 6px",
                }}>
                  clear all
                </button>
              </div>
            )}

            {insights && (insights.mergedCount > 0 || insights.totalCapped > 0) && (
              <div role="status" style={{ marginTop: 12, color: D_MUTED, fontSize: 12.5, lineHeight: 1.6 }}>
                {insights.mergedCount > 0 && (
                  <div>{insights.mergedCount} repeated student row{insights.mergedCount !== 1 ? "s were" : " was"} merged (same email or Member Id). Each course keeps the higher progress.</div>
                )}
                {insights.totalCapped > 0 && (
                  <div>{insights.totalCapped} progress value{insights.totalCapped !== 1 ? "s were" : " was"} outside 0-100% and {insights.totalCapped !== 1 ? "were" : "was"} set to the nearest limit.</div>
                )}
              </div>
            )}

            {insights && (
              <div style={{ marginTop: 18, display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                  {[
                    ["risk", "At risk below (average %)", "Students below this are At Risk; from here up they are Average"],
                    ["good", "Good from (average %)", ""],
                    ["exc", "Excellent from (average %)", ""],
                    ["course", "Course at risk below (course average %)", "Flags a course in a section, not a student"],
                  ].map(([k, label, tip]) => (
                    <label key={k} title={tip || undefined} style={{ color: D_MUTED, fontSize: 12.5, display: "flex", alignItems: "center", gap: 8 }}>
                      {label}
                      <input
                        type="number" min={0} max={100} step="any" value={draft[k]}
                        aria-invalid={draftErr.bad.includes(k) ? "true" : undefined}
                        onChange={(e) => setLimit(k, e.target.value)}
                        style={{ width: 60, padding: "4px 6px", borderRadius: 4, border: `1px solid ${draftErr.bad.includes(k) ? RUST : D_LINE}`, background: D_FIELD, color: D_TEXT }}
                      />
                    </label>
                  ))}
                  {draftErr.msg && (
                    <div role="alert" style={{ width: "100%", color: "var(--cip-danger)", fontSize: 12.5, fontWeight: 600 }}>
                      {draftErr.msg} The report still uses the last valid values.
                    </div>
                  )}
                </div>
                <label style={{
                  color: D_TEXT, fontSize: 12.5, display: "flex", alignItems: "center", gap: 8, cursor: "pointer",
                  background: D_PANEL,
                  border: `1px solid ${includeStudentData ? "var(--cip-action)" : D_LINE}`, borderRadius: 4, padding: "6px 10px",
                }}>
                  <input
                    type="checkbox" checked={includeStudentData}
                    onChange={(e) => setIncludeStudentData(e.target.checked)}
                    style={{ accentColor: "var(--cip-action)", width: 15, height: 15, cursor: "pointer" }}
                  />
                  Include student-level data in export
                  <span style={{ color: D_MUTED }}>({insights.totalEvaluable + insights.totalNotApplicable} students)</span>
                </label>
                <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: 10 }}>
                  <button
                    className="cip-btn"
                    onClick={downloadReport}
                    style={{
                      display: "inline-flex", alignItems: "center", gap: 6,
                      background: "none", color: D_MUTED, fontSize: 12.5,
                      padding: "9px 4px", textDecoration: "underline",
                    }}
                  >
                    Download as HTML instead
                  </button>
                  <button
                    className="cip-btn"
                    onClick={downloadXlsx}
                    style={{
                      display: "inline-flex", alignItems: "center", gap: 8,
                      background: "transparent", color: "var(--cip-action)", fontWeight: 600, fontSize: 13.5,
                      padding: "8px 16px", borderRadius: 4, border: "1px solid var(--cip-action)",
                    }}
                  >
                    <FileSpreadsheet size={15} />
                    Download Excel
                  </button>
                  <button
                    className="cip-btn"
                    onClick={downloadPdf}
                    disabled={generatingPdf}
                    style={{
                      display: "inline-flex", alignItems: "center", gap: 8,
                      background: "var(--cip-action)", color: "var(--cip-on-action)", fontWeight: 600, fontSize: 13.5,
                      padding: "9px 18px", borderRadius: 4, border: "none",
                    }}
                  >
                    <Download size={15} />
                    {generatingPdf
                      ? pdfProgress.total > 0
                        ? `Generating PDF… (${pdfProgress.done}/${pdfProgress.total})`
                        : "Generating PDF…"
                      : "Download PDF report"}
                  </button>
                </div>
                {xlsxError && (
                  <div style={{ width: "100%", color: "var(--cip-danger)", fontSize: 12.5, display: "flex", gap: 6, alignItems: "flex-start" }}>
                    <AlertTriangle size={13} style={{ marginTop: 2, flexShrink: 0 }} /> {xlsxError}
                  </div>
                )}
                {pdfError && (
                  <div style={{ width: "100%", color: "var(--cip-danger)", fontSize: 12.5, display: "flex", gap: 6, alignItems: "flex-start" }}>
                    <AlertTriangle size={13} style={{ marginTop: 2, flexShrink: 0 }} /> {pdfError}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ---------- Report ---------- */}
      {!insights && (
        <div style={{ maxWidth: 560, margin: "56px auto", textAlign: "center" }}>
          <div style={{ background: "var(--cip-card)", border: "1px solid var(--cip-line2)", borderRadius: 16, padding: "40px 32px" }}>
            <span className="ct-sleepy" aria-hidden="true">
              <img src="../../shared/brand/logo-hero.png" alt="" />
            </span>
            <div style={{ fontFamily: "'Sora', 'Inter', sans-serif", fontSize: 19, fontWeight: 600, color: D_TEXT, marginBottom: 8 }}>
              Nothing to report yet
            </div>
            <div style={{ fontSize: 13.5, color: D_MUTED, lineHeight: 1.75 }}>
              Upload at least one group-wise course report above to build the insights report. Every section
              is read automatically from the "Groups" column on each row: one file per section, or a single
              combined workbook with all sections together.
            </div>
          </div>
        </div>
      )}


      {insights && (
        <div ref={reportRef} className="cip-page" style={{ maxWidth: 1080, margin: "28px auto 0", padding: "32px 36px", background: PAPER, color: INK, borderRadius: 8, boxShadow: "var(--cip-paper-shadow)" }}>

          {/* report header */}
          <div data-pdf-block="true" style={{ display: "flex", alignItems: "center", gap: 16, borderBottom: `3px solid ${NAVY}`, paddingBottom: 14, marginBottom: 22 }}>
            {collegeLogo && (
              <img
                src={collegeLogo} alt="College logo"
                style={{ height: 52, maxWidth: 100, objectFit: "contain", flexShrink: 0 }}
              />
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              {collegeName.trim() && (
                <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 15, fontWeight: 600, color: INK, letterSpacing: 0.3, marginBottom: 4, textTransform: "uppercase" }}>
                  {collegeName.trim()}
                </div>
              )}
              <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 26, fontWeight: 700, color: NAVY }}>
                Course Progress Report{insights.batches.length ? ` · ${insights.batches.join(", ")} Batch` : ""}
              </div>
              <div style={{ fontSize: 12.5, color: SLATE, marginTop: 4 }}>
                Generated {generatedDate} · {insights.sections.length} section{insights.sections.length !== 1 ? "s" : ""} ·
                {" "}{insights.totalStudents} students · at-risk cutoff: below {threshold}% average
              </div>
            </div>
          </div>

          {/* summary cards */}
          <div data-pdf-block="true" style={{ display: "flex", gap: 14, flexWrap: "wrap", marginBottom: 26 }} className="cip-card">
            <StatCard
              icon={Users}
              label="Total Students"
              value={insights.totalStudents + insights.totalPasswordIssues}
              accent={NAVY}
            />
            <StatCard icon={GraduationCap} label="Sections Covered" value={insights.sections.length} accent={NAVY} />
            <StatCard icon={TrendingUp} label="Overall Avg. Completion" value={fmtPct(insights.overallAvg)} accent={barColor(insights.overallAvg)} />
            <StatCard icon={AlertTriangle} label={`At Risk (< ${threshold}%)`} value={insights.totalAtRisk} sub={`${((insights.totalAtRisk / insights.totalEvaluable) * 100 || 0).toFixed(1)}% of students`} accent={RUST} />
            <StatCard
              icon={TrendingUp}
              label={`Excellent (${goodMax}%+)`}
              value={insights.categorizedStudents.find((c) => c.key === "excellent")?.students.length || 0}
              sub={`${(((insights.categorizedStudents.find((c) => c.key === "excellent")?.students.length || 0) / insights.totalEvaluable) * 100 || 0).toFixed(1)}% of students`}
              accent={GREEN}
            />
            <StatCard icon={KeyRound} label="Passwords Not Set" value={insights.totalPasswordIssues} accent={AMBER} />
            <StatCard
              icon={AlertTriangle}
              label="Courses At Risk"
              value={totalAtRiskCourses}
              sub={`below ${courseRiskThreshold}% avg. completion`}
              accent={totalAtRiskCourses > 0 ? RUST : GREEN}
            />
            {insights.totalNotApplicable > 0 && (
              <StatCard
                icon={AlertTriangle}
                label="No Enabled Courses"
                value={insights.totalNotApplicable}
                sub={`shown as "--" in the source file`}
                accent={SLATE}
              />
            )}
          </div>

          {/* key observations */}
          <div data-pdf-block="true" className="cip-card" style={{ background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4, padding: "18px 22px", marginBottom: 26 }}>
            <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 16, fontWeight: 600, color: NAVY, marginBottom: 10 }}>
              Key Observations
            </div>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, lineHeight: 1.85, color: INK }}>
              {insights.strongestSection && insights.weakestSection && insights.sections.length > 1 && (
                <li>
                  <strong>{insights.strongestSection.label}</strong> leads with {fmtPct(insights.strongestSection.avgOfAvgs)} average
                  completion, while <strong>{insights.weakestSection.label}</strong> trails at {fmtPct(insights.weakestSection.avgOfAvgs)},
                  a gap of {(insights.strongestSection.avgOfAvgs - insights.weakestSection.avgOfAvgs).toFixed(1)} percentage points.
                </li>
              )}
              {insights.weakestCourse && (
                <li>
                  <strong>{insights.weakestCourse.label}</strong>{insights.weakestCourse.code ? ` (${insights.weakestCourse.code})` : ""} has the
                  highest not-started rate{insights.weakestCourse.branch !== "General" ? ` in ${insights.weakestCourse.branch}` : ""}, with {(insights.weakestCourse.notStartedRate * 100).toFixed(0)}% of
                  students yet to begin.
                </li>
              )}
              {totalAtRiskCourses > 0 && (
                <li>
                  <strong>{totalAtRiskCourses}</strong> course{totalAtRiskCourses !== 1 ? " instances" : " instance"} across sections
                  {" "}(a course counted separately in each section it's enabled for) sit below the {courseRiskThreshold}% course-risk
                  threshold. They are flagged with an "At Risk" badge on the course-wise charts below.
                </li>
              )}
              <li>
                <strong>{insights.totalAtRisk}</strong> student{insights.totalAtRisk !== 1 ? "s" : ""} ({((insights.totalAtRisk / insights.totalEvaluable) * 100 || 0).toFixed(1)}%
                of those covered) have an average completion below the {threshold}% threshold and may need follow-up.
              </li>
              {insights.totalPasswordIssues > 0 && (
                <li>
                  <strong>{insights.totalPasswordIssues}</strong> student{insights.totalPasswordIssues !== 1 ? "s" : ""} across
                  {" "}{Object.keys(insights.pwBySection).length} section{Object.keys(insights.pwBySection).length !== 1 ? "s" : ""} have
                  not set a CodeTantra password yet and likely have no recorded progress at all. They are listed separately below.
                </li>
              )}
              {insights.totalNotApplicable > 0 && (
                <li>
                  <strong>{insights.totalNotApplicable}</strong> student{insights.totalNotApplicable !== 1 ? "s" : ""} show
                  {" "}"--" against every course in this report, meaning none of the uploaded courses are enabled for
                  them. They are excluded from the completion averages above, listed separately under "No Enabled Courses."
                </li>
              )}
            </ul>
          </div>

          {/* enrollment / activation summary — mirrors the source dashboard's group table.
              Started / Not Started / Not Applicable are computed per student from that
              student's own enabled course cells, so this table is correct whether every
              group in the workbook has the same courses enabled or each group has a
              different subset (e.g. 3 courses enabled for one group, 2 for another) —
              nothing here assumes a fixed course count. */}
          <div data-pdf-block="true" className="cip-card" style={{ background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4, padding: "18px 22px", marginBottom: 26 }}>
            <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 16, fontWeight: 600, color: NAVY }}>
              Enrollment &amp; Activation Summary
            </div>
            <table className="cip-table" style={{ marginTop: 14 }}>
              <thead>
                <tr>
                  <th style={{ width: "5%" }}>S.No</th>
                  <th>Group</th>
                  <th>Started ({insights.enrollmentTotals.started})</th>
                  <th>Not Started ({insights.enrollmentTotals.notStarted})</th>
                  {insights.enrollmentTotals.notApplicable > 0 && (
                    <th>Not Applicable ({insights.enrollmentTotals.notApplicable})</th>
                  )}
                  <th>Password Not Set ({insights.enrollmentTotals.passwordNotSet})</th>
                  <th>Sub Total ({insights.enrollmentTotals.subTotal})</th>
                </tr>
              </thead>
              <tbody>
                {insights.enrollment.map((r, i) => (
                  <tr key={r.label}>
                    <td style={{ fontSize: 12, color: SLATE }}>{i + 1}</td>
                    <td>
                      <span style={{
                        display: "inline-block", fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 12.5,
                        color: INK, background: "#F1EEE7", border: `1px solid #E3E0D8`, borderRadius: 4,
                        padding: "2px 8px",
                      }}>
                        {r.label}
                      </span>
                    </td>
                    <td style={{ color: INK, fontWeight: 600 }}>{r.started}</td>
                    <td style={{ color: r.notStarted > 0 ? RUST : INK, fontWeight: r.notStarted > 0 ? 600 : 400 }}>{r.notStarted}</td>
                    {insights.enrollmentTotals.notApplicable > 0 && (
                      <td style={{ color: r.notApplicable > 0 ? SLATE : INK, fontWeight: r.notApplicable > 0 ? 600 : 400 }}>{r.notApplicable}</td>
                    )}
                    <td style={{ color: r.passwordNotSet > 0 ? AMBER_DEEP : INK, fontWeight: r.passwordNotSet > 0 ? 600 : 400 }}>{r.passwordNotSet}</td>
                    <td style={{ fontWeight: 600 }}>{r.subTotal}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: `2px solid ${NAVY}` }}>
                  <td style={{ fontWeight: 700, color: NAVY }}></td>
                  <td style={{ fontWeight: 700, color: NAVY }}>Total</td>
                  <td style={{ fontWeight: 700 }}>{insights.enrollmentTotals.started}</td>
                  <td style={{ fontWeight: 700 }}>{insights.enrollmentTotals.notStarted}</td>
                  {insights.enrollmentTotals.notApplicable > 0 && (
                    <td style={{ fontWeight: 700 }}>{insights.enrollmentTotals.notApplicable}</td>
                  )}
                  <td style={{ fontWeight: 700 }}>{insights.enrollmentTotals.passwordNotSet}</td>
                  <td style={{ fontWeight: 700 }}>{insights.enrollmentTotals.subTotal}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* student count by performance band — overall, then per section.
              Bands and their ranges come straight from the threshold inputs
              above, so changing a threshold re-buckets both charts. */}
          {(() => {
            const bands = insights.categorizedStudents.filter((c) => c.key !== "notApplicable");
            return (
              <>
                <div data-pdf-block="true" className="cip-card cip-chart-card" style={{ background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4, padding: "18px 22px", marginBottom: 16 }}>
                  <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 16, fontWeight: 600, color: NAVY, marginBottom: 4 }}>
                    Student Count by Performance Band
                  </div>
                  <div style={{ fontSize: 12, color: SLATE, marginBottom: 14 }}>
                    {insights.totalEvaluable} student{insights.totalEvaluable !== 1 ? "s" : ""} grouped by average completion across their enabled courses
                    {insights.totalNotApplicable > 0 && ` (${insights.totalNotApplicable} with no enabled course not counted)`}
                  </div>
                  <CountBars
                    rows={bands.map((c) => ({
                      label: c.title,
                      sub: c.range,
                      value: c.students.length,
                      color: c.color,
                      pct: insights.totalEvaluable ? (c.students.length / insights.totalEvaluable) * 100 : 0,
                    }))}
                    labelWidth={150}
                  />
                </div>

                <div data-pdf-block="true" className="cip-card cip-chart-card" style={{ background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4, padding: "18px 22px", marginBottom: 16 }}>
                  <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 16, fontWeight: 600, color: NAVY, marginBottom: 4 }}>
                    Performance Bands by Section
                  </div>
                  <div style={{ fontSize: 12, color: SLATE, marginBottom: 14 }}>
                    Number of students in each band, per section. Each bar shows that section's own mix
                  </div>
                  <StackedBandRows rows={insights.bandBySection} bands={bands} labelWidth={130} />
                </div>
              </>
            );
          })()}

          {/* section-wise chart — flows with the rest of the report; the print
              engine only pushes it to a new page if it doesn't fit on the current
              one (see .cip-chart-card rule in the stylesheet below) */}
          <div data-pdf-block="true" className="cip-card cip-chart-card" style={{ background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4, padding: "18px 22px", marginBottom: 16 }}>
            <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 16, fontWeight: 600, color: NAVY, marginBottom: 4 }}>
              Average Completion by Section
            </div>
            <div style={{ fontSize: 12, color: SLATE, marginBottom: 14 }}>Mean of each student's average across all enabled courses</div>
            <BarRows
              rows={insights.sections.map((s) => ({ label: s.label, value: s.avgOfAvgs, color: barColor(s.avgOfAvgs) }))}
              labelWidth={130}
            />
          </div>

          {/* course-wise chart per section — packed onto pages by the print engine
              based on each card's actual measured height, instead of always
              starting a fresh page (which left huge blank gaps below short charts).
              Each section's bar list is built from sec.perCourse, which already
              only includes the courses actually enabled for that section (see the
              enabledCount > 0 filter above), so a section with 2 enabled courses
              shows exactly 2 bars and a section with 3 shows 3 — no course list is
              assumed to be the same size across sections. */}
          {insights.sections.map((sec) => {
            const atRiskCourses = sec.perCourse.filter((c) => c.avg < courseRiskThreshold);
            return (
              <div
                key={sec.label}
                data-pdf-block="true"
                className="cip-card cip-chart-card"
                style={{ background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4, padding: "18px 22px", marginBottom: 16 }}
              >
                <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 16, fontWeight: 600, color: NAVY, marginBottom: 4 }}>
                  Course-wise Average Completion: {sec.label}
                </div>
                <div style={{ fontSize: 12, color: SLATE, marginBottom: 14 }}>
                  {sec.studentCount} students in this section · {sec.perCourse.length} course{sec.perCourse.length !== 1 ? "s" : ""} enabled
                  {atRiskCourses.length > 0 && (
                    <span style={{ color: RUST, fontWeight: 600 }}> · {atRiskCourses.length} at risk (below {courseRiskThreshold}%)</span>
                  )}
                </div>
                {sec.perCourse.length === 0 ? (
                  <div style={{ fontSize: 13, color: SLATE }}>None of the uploaded courses are enabled for this section.</div>
                ) : (
                  <BarRows
                    rows={sec.perCourse.map((c) => ({ label: c.label, value: c.avg, color: barColor(c.avg) }))}
                    labelWidth={260}
                    flagThreshold={courseRiskThreshold}
                  />
                )}
              </div>
            );
          })}

          {/* section detail table */}
          <div data-pdf-block="true" className="cip-card" style={{ background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4, padding: "18px 22px", marginBottom: 26 }}>
            <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 16, fontWeight: 600, color: NAVY, marginBottom: 10 }}>
              Section Summary
            </div>
            <table className="cip-table">
              <thead>
                <tr>
                  <th style={{ width: "6%" }}>S.No</th><th>Section</th><th>Students</th><th>Avg. Completion</th><th>At Risk</th><th>Passwords Not Set</th>
                </tr>
              </thead>
              <tbody>
                {insights.sections.map((s, i) => (
                  <tr key={s.label}>
                    <td style={{ fontSize: 12, color: SLATE }}>{i + 1}</td>
                    <td style={{ fontWeight: 600, color: NAVY }}>{s.label}</td>
                    <td>{s.studentCount}</td>
                    <td><span style={{ color: textOn(barColor(s.avgOfAvgs)), fontWeight: 600 }}>{fmtPct(s.avgOfAvgs)}</span></td>
                    <td>{s.atRisk.length}</td>
                    <td>{insights.pwBySection[s.label]?.entries.length || 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* student performance — everyone is shown, grouped into
              at-risk / average / good / excellent completion bands, each
              independently collapsible on screen (always fully rendered
              for print/PDF export). Everything here is tagged data-student-data so
              the exports can leave it out; it only gets data-pdf-block (and so
              only lands in the PDF) when "Include student-level data" is ticked. */}
          <div data-student-data="true" data-pdf-block={includeStudentData ? "true" : undefined} className="cip-card" style={{ background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4, padding: "18px 22px", marginBottom: 8 }}>
            <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 16, fontWeight: 600, color: NAVY }}>
              Student Performance
            </div>
            <div style={{ fontSize: 12, color: SLATE, marginTop: 4 }}>
              All {insights.totalStudents} students, grouped by average completion band
            </div>
            {!includeStudentData && (
              <div className="no-print" style={{ fontSize: 12, color: SLATE, marginTop: 6 }}>
                Not included in the PDF / HTML export. Tick "Include student-level data in export" above to add it.
              </div>
            )}
          </div>

          {insights.categorizedStudents.map((cat) => {
            const stateKey = `perf-${cat.key}`;
            const isOpen = expandedSections[stateKey] !== false;
            return (
              <div
                key={cat.key}
                data-student-data="true"
                data-pdf-block={includeStudentData ? "true" : undefined}
                className="cip-card"
                style={{
                  background: "#fff", border: `1px solid ${PAPER_LINE}`, borderLeft: `4px solid ${cat.color}`,
                  borderRadius: 4, padding: "14px 22px", marginBottom: 10,
                }}
              >
                <div
                  onClick={() => toggleSection(stateKey)}
                  style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontWeight: 600, color: NAVY, fontSize: 13.5, marginBottom: 6 }}
                  className="no-print"
                >
                  {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {cat.title} <span style={{ fontWeight: 400, color: SLATE }}>({cat.range})</span>
                  <span style={{ marginLeft: "auto", color: textOn(cat.color), fontWeight: 700 }}>{cat.students.length}</span>
                </div>
                {isOpen && (
                  cat.students.length === 0 ? (
                    <div style={{ fontSize: 13, color: SLATE }}>No students in this band.</div>
                  ) : (
                    (() => {
                      // Group this band's students by their section so students
                      // from the same group sit together under their own
                      // sub-table, instead of one flat table mixing sections.
                      const bySection = {};
                      cat.students.forEach((s) => {
                        (bySection[s.sectionLabel] ||= []).push(s);
                      });
                      const sectionKeys = Object.keys(bySection).sort((a, b) => a.localeCompare(b));
                      return sectionKeys.map((secLabel) => (
                        <div key={secLabel} style={{ marginBottom: 16 }}>
                          <div style={{
                            display: "flex", alignItems: "center", gap: 8, fontSize: 12.5,
                            fontWeight: 600, color: INK, margin: "4px 0 6px",
                          }}>
                            <span style={{
                              display: "inline-block", fontFamily: "'Source Serif 4', Georgia, serif",
                              color: INK, background: "#F1EEE7", border: "1px solid #E3E0D8",
                              borderRadius: 4, padding: "2px 8px",
                            }}>
                              {secLabel}
                            </span>
                            <span style={{ fontWeight: 400, color: SLATE }}>{bySection[secLabel].length} student{bySection[secLabel].length !== 1 ? "s" : ""}</span>
                          </div>
                          <table className="cip-table" style={{ tableLayout: "fixed" }}>
                            <colgroup>
                              <col style={{ width: "6%" }} />
                              <col style={{ width: "13%" }} />
                              <col style={{ width: cat.key === "atRisk" ? "21%" : "33%" }} />
                              <col style={{ width: "19%" }} />
                              <col style={{ width: "9%" }} />
                              {cat.key === "atRisk" && <col style={{ width: "32%" }} />}
                            </colgroup>
                            <thead>
                              <tr>
                                <th>S.No</th><th>Member Id</th><th>Name</th><th>Group</th><th>Avg.</th>
                                {cat.key === "atRisk" && <th>Courses not started</th>}
                              </tr>
                            </thead>
                            <tbody>
                              {capRows(`${cat.key}|${secLabel}`, bySection[secLabel]).map((s, i) => (
                                <tr key={i}>
                                  <td style={{ fontSize: 12, color: SLATE }}>{i + 1}</td>
                                  <td style={{ fontSize: 12, color: SLATE }}>{s.id}</td>
                                  <td>{s.name}</td>
                                  <td style={{ fontSize: 12, color: INK, fontWeight: 600 }}>{s.sectionLabel}</td>
                                  <td style={{ color: textOn(cat.color), fontWeight: 600 }}>{s.avg === null ? "-" : fmtPct(s.avg)}</td>
                                  {cat.key === "atRisk" && (
                                    <td style={{ fontSize: 12, color: SLATE }}>{s.notStartedCourses.join(", ") || "-"}</td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <MoreRows k={`${cat.key}|${secLabel}`} shown={capRows(`${cat.key}|${secLabel}`, bySection[secLabel]).length} total={bySection[secLabel].length} />
                        </div>
                      ));
                    })()
                  )
                )}
              </div>
            );
          })}

          {/* password not set — each group is its own export chunk so the PDF
              export doesn't have to rasterize potentially hundreds of student
              rows in a single pass */}
          {insights.totalPasswordIssues > 0 && (
            <>
              <div data-pdf-block="true" className="cip-card" style={{ background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4, padding: "18px 22px", marginBottom: 8, marginTop: 16 }}>
                <div style={{ fontFamily: "'Source Serif 4', Georgia, serif", fontSize: 16, fontWeight: 600, color: NAVY }}>
                  Passwords Not Set
                </div>
              </div>
              {Object.entries(insights.pwBySection).map(([label, g]) => (
                <div
                  key={label}
                  data-pdf-block="true"
                  className="cip-card"
                  style={{ background: "#fff", border: `1px solid ${PAPER_LINE}`, borderRadius: 4, padding: "14px 22px", marginBottom: 10 }}
                >
                  <div
                    onClick={() => toggleSection(label)}
                    style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontWeight: 600, color: NAVY, fontSize: 13.5, marginBottom: 6 }}
                    className="no-print"
                  >
                    {expandedSections[label] ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    {label}: {g.entries.length} student{g.entries.length !== 1 ? "s" : ""}
                  </div>
                  {expandedSections[label] === false ? null : (
                    <table className="cip-table">
                      <thead><tr><th style={{ width: "8%" }}>S.No</th><th>Name</th><th>Email</th><th>Account Created</th></tr></thead>
                      <tbody>
                        {capRows(`pw|${label}`, g.entries).map((e, i) => (
                          <tr key={i}><td style={{ fontSize: 12, color: SLATE }}>{i + 1}</td><td>{e.name}</td><td>{e.email}</td><td>{e.createdTime}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {expandedSections[label] === false ? null : <MoreRows k={`pw|${label}`} shown={capRows(`pw|${label}`, g.entries).length} total={g.entries.length} />}
                </div>
              ))}
            </>
          )}

          {/* footer */}
          <div data-pdf-block="true" style={{ textAlign: "center", color: SLATE, fontSize: 11.5, padding: "18px 0 40px", borderTop: `1px solid ${PAPER_LINE}`, marginTop: 10 }}>
            Compiled from CodeTantra group-wise course and password-status exports · Report generated {generatedDate}
          </div>
        </div>
      )}
      {/* semester history panel (shared/history.js) is placed in here; React never renders children into it */}
      <div id="ct-hist-slot" style={{ maxWidth: 1080, margin: "0 auto" }} />
    </div>
  );
}