// Course progress report as a real PDF: text you can search and copy, tables that break
// between rows and repeat their headings, and charts drawn as shapes rather than pictures.
// Uses the standard Helvetica font, so text is limited to Latin-1 characters (see clean()).
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

const INK = [28, 31, 38], MUTED = [94, 100, 112], LINE = [227, 224, 216], TRACK = [236, 233, 226], HEAD = [241, 238, 231];
const GREEN = [46, 125, 91], BLUE = [47, 93, 138], AMBER = [183, 121, 31], RED = [179, 38, 30], SLATE = [94, 100, 112];
const hexRgb = (h) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h || ""));
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : SLATE;
};
const barRgb = (v) => (v >= 70 ? GREEN : v >= 40 ? AMBER : RED);
const pct = (n) => `${(Math.round(n * 10) / 10).toFixed(1)}%`;
// Helvetica in jsPDF covers Latin-1 only: map common punctuation, drop anything else.
const clean = (s) => String(s ?? "")
  .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-")
  .replace(/\u2026/g, "...").replace(/\u2265/g, ">=").replace(/[\r\n\t]+/g, " ")
  .replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "");

export function buildCoursePdf(o) {
  const {
    insights: I, collegeName, collegeLogo, generatedDate, threshold, goodMax,
    courseRiskThreshold, totalAtRiskCourses, includeStudentData,
  } = o;
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const PW = 210, PH = 297, M = 14, CW = PW - 2 * M, TOP = 20, BOT = PH - 16;
  let y = TOP;
  const title = `Course Progress Report${I.batches.length ? ` - ${I.batches.join(", ")} Batch` : ""}`;

  const font = (size, style = "normal", color = INK) => { doc.setFont("helvetica", style); doc.setFontSize(size); doc.setTextColor(...color); };
  const newPage = () => { doc.addPage(); y = TOP; };
  const need = (h) => { if (y + h > BOT) newPage(); };
  const lines = (text, width, size) => { doc.setFontSize(size); return doc.splitTextToSize(clean(text), width); };
  const para = (text, size = 9.5, color = MUTED, gap = 2) => {
    font(size, "normal", color);
    const L = lines(text, CW, size);
    need(L.length * size * 0.42 + gap);
    doc.text(L, M, y + size * 0.35);
    y += L.length * size * 0.42 + gap;
  };
  // A section heading stays with at least `keep` mm of what follows it.
  const heading = (text, note, keep = 42) => {
    need(12 + keep);
    font(13, "bold");
    doc.text(clean(text), M, y + 4.5);
    y += 8;
    if (note) para(note, 9, MUTED, 3);
    else y += 1;
  };
  const table = (head, body, opts = {}) => {
    // start on a new page unless the heading row and a few body rows fit here
    need(8 + Math.min(body.length, 4) * 6.5);
    autoTable(doc, {
      head: [head.map(clean)], body: body.map((r) => r.map((c) => (typeof c === "object" && c !== null ? { ...c, content: clean(c.content) } : clean(c)))),
      foot: opts.foot ? [opts.foot.map(clean)] : undefined, showFoot: "lastPage",
      startY: y, margin: { top: TOP, bottom: PH - BOT, left: M, right: M }, theme: "grid",
      styles: { font: "helvetica", fontSize: 8.5, cellPadding: 1.8, textColor: INK, lineColor: LINE, lineWidth: 0.15, overflow: "linebreak", valign: "middle" },
      headStyles: { fillColor: HEAD, textColor: INK, fontStyle: "bold" },
      footStyles: { fillColor: HEAD, textColor: INK, fontStyle: "bold" },
      alternateRowStyles: { fillColor: [250, 249, 246] },
      columnStyles: opts.cols || {},
      rowPageBreak: "avoid",
    });
    y = doc.lastAutoTable.finalY + 7;
  };
  // One horizontal bar: label on the left, bar in the middle, value (and an optional tag) on the right.
  const bar = (label, value, max, color, right, opts = {}) => {
    const labW = opts.labW || 48, valW = opts.valW || 30, x0 = M + labW + 3, w = CW - labW - valW - 6;
    const L = lines(label, labW, 9).slice(0, 3), h = Math.max(6, L.length * 3.8 + 1.5);
    need(h + 1.5);
    font(9, "normal", INK);
    doc.text(L, M, y + h / 2 - (L.length - 1) * 1.9 + 1.2);
    doc.setFillColor(...TRACK); doc.rect(x0, y + h / 2 - 2.2, w, 4.4, "F");
    const f = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
    if (f > 0) { doc.setFillColor(...color); doc.rect(x0, y + h / 2 - 2.2, Math.max(0.6, w * f), 4.4, "F"); }
    if (opts.mark != null) { const mx = x0 + w * Math.min(1, opts.mark / max); doc.setDrawColor(...INK); doc.setLineWidth(0.3); doc.line(mx, y + h / 2 - 3.4, mx, y + h / 2 + 3.4); }
    font(9, "bold", opts.valColor || INK);
    doc.text(clean(right), x0 + w + 3, y + h / 2 + 1.2);
    if (opts.tag) { font(7.5, "bold", RED); doc.text(clean(opts.tag), PW - M, y + h / 2 + 1.1, { align: "right" }); }
    y += h + 1.5;
  };

  // ---------- title block ----------
  let logoW = 0;
  if (collegeLogo) {
    try {
      const p = doc.getImageProperties(collegeLogo);
      const h = 16, w = Math.min(34, (p.width / p.height) * h);
      doc.addImage(collegeLogo, M, y, w, (w / (p.width / p.height)));
      logoW = w + 5;
    } catch (e) { logoW = 0; /* a logo type jsPDF can't embed (e.g. SVG) is left out */ }
  }
  if (collegeName.trim()) { font(10, "bold", MUTED); doc.text(clean(collegeName.trim().toUpperCase()), M + logoW, y + 4); y += 6; }
  font(18, "bold");
  const TL = lines(title, CW - logoW, 18);
  doc.text(TL, M + logoW, y + 6); y += TL.length * 7.4 + 1;
  font(9, "normal", MUTED);
  doc.text(clean(`Generated ${generatedDate} - ${I.sections.length} section${I.sections.length !== 1 ? "s" : ""} - ${I.totalStudents} students - at risk: below ${threshold}% average`), M + logoW, y + 3);
  y = Math.max(y + 6, TOP + (logoW ? 18 : 0));
  doc.setDrawColor(...INK); doc.setLineWidth(0.6); doc.line(M, y, PW - M, y); y += 7;

  // ---------- summary tiles ----------
  const exc = I.categorizedStudents.find((c) => c.key === "excellent")?.students.length || 0;
  const share = (n) => `${pct(I.totalEvaluable ? (n / I.totalEvaluable) * 100 : 0)} of students`;
  const tiles = [
    ["Total students", String(I.totalStudents + I.totalPasswordIssues), "", INK],
    ["Sections covered", String(I.sections.length), "", INK],
    ["Overall avg. completion", pct(I.overallAvg), "", barRgb(I.overallAvg)],
    [`At risk (below ${threshold}%)`, String(I.totalAtRisk), share(I.totalAtRisk), RED],
    [`Excellent (${goodMax}% and above)`, String(exc), share(exc), GREEN],
    ["Passwords not set", String(I.totalPasswordIssues), "", AMBER],
    ["Courses at risk", String(totalAtRiskCourses), `below ${courseRiskThreshold}% avg. completion`, totalAtRiskCourses > 0 ? RED : GREEN],
  ];
  if (I.totalNotApplicable > 0) tiles.push(["No enabled courses", String(I.totalNotApplicable), 'shown as "--" in the file', SLATE]);
  const perRow = 4, gap = 3, tw = (CW - gap * (perRow - 1)) / perRow, th = 21;
  for (let i = 0; i < tiles.length; i += perRow) {
    need(th + gap);
    tiles.slice(i, i + perRow).forEach(([l, v, s, c], j) => {
      const x = M + j * (tw + gap);
      doc.setDrawColor(...LINE); doc.setLineWidth(0.25); doc.setFillColor(255, 255, 255); doc.rect(x, y, tw, th, "FD");
      doc.setFillColor(...c); doc.rect(x, y, tw, 1.1, "F");
      font(7.8, "normal", MUTED); doc.text(lines(l, tw - 5, 7.8)[0], x + 2.5, y + 6);
      font(15, "bold", INK); doc.text(clean(v), x + 2.5, y + 13.2);
      if (s) { font(7, "normal", MUTED); doc.text(lines(s, tw - 5, 7)[0], x + 2.5, y + 18); }
    });
    y += th + gap;
  }
  y += 4;

  // ---------- key observations ----------
  const obs = [];
  if (I.strongestSection && I.weakestSection && I.sections.length > 1)
    obs.push(`${I.strongestSection.label} leads with ${pct(I.strongestSection.avgOfAvgs)} average completion, while ${I.weakestSection.label} trails at ${pct(I.weakestSection.avgOfAvgs)}, a gap of ${(I.strongestSection.avgOfAvgs - I.weakestSection.avgOfAvgs).toFixed(1)} percentage points.`);
  if (I.weakestCourse)
    obs.push(`${I.weakestCourse.label}${I.weakestCourse.code ? ` (${I.weakestCourse.code})` : ""} has the highest not-started rate${I.weakestCourse.branch !== "General" ? ` in ${I.weakestCourse.branch}` : ""}, with ${(I.weakestCourse.notStartedRate * 100).toFixed(0)}% of students yet to begin.`);
  if (totalAtRiskCourses > 0)
    obs.push(`${totalAtRiskCourses} course${totalAtRiskCourses !== 1 ? " instances" : " instance"} across sections (a course counted separately in each section it's enabled for) sit below the ${courseRiskThreshold}% course-risk threshold. They are marked "At risk" in the course-wise charts.`);
  obs.push(`${I.totalAtRisk} student${I.totalAtRisk !== 1 ? "s" : ""} (${pct(I.totalEvaluable ? (I.totalAtRisk / I.totalEvaluable) * 100 : 0)} of those covered) have an average completion below the ${threshold}% threshold and may need follow-up.`);
  if (I.totalPasswordIssues > 0) {
    const ns = Object.keys(I.pwBySection).length;
    obs.push(`${I.totalPasswordIssues} student${I.totalPasswordIssues !== 1 ? "s" : ""} across ${ns} section${ns !== 1 ? "s" : ""} have not set a CodeTantra password yet and likely have no recorded progress at all. They are listed separately at the end.`);
  }
  if (I.totalNotApplicable > 0)
    obs.push(`${I.totalNotApplicable} student${I.totalNotApplicable !== 1 ? "s" : ""} show "--" against every course in this report, meaning none of the uploaded courses are enabled for them. They are left out of the completion averages.`);
  heading("Key observations", "", 20);
  obs.forEach((t) => {
    font(9.5, "normal", INK);
    const L = lines(t, CW - 5, 9.5);
    need(L.length * 4.2 + 1.5);
    doc.setFillColor(...INK); doc.circle(M + 1.2, y + 2.3, 0.6, "F");
    doc.text(L, M + 5, y + 3.3);
    y += L.length * 4.2 + 1.5;
  });
  y += 5;

  // ---------- enrollment and activation ----------
  const T = I.enrollmentTotals, hasNA = T.notApplicable > 0;
  heading("Enrollment and activation summary");
  table(
    ["S.No", "Group", "Started", "Not started", ...(hasNA ? ["Not applicable"] : []), "Password not set", "Sub total"],
    I.enrollment.map((r, i) => [String(i + 1), r.label, String(r.started), String(r.notStarted), ...(hasNA ? [String(r.notApplicable)] : []), String(r.passwordNotSet), String(r.subTotal)]),
    { foot: ["", "Total", String(T.started), String(T.notStarted), ...(hasNA ? [String(T.notApplicable)] : []), String(T.passwordNotSet), String(T.subTotal)], cols: { 0: { cellWidth: 12 } } },
  );

  // ---------- performance bands ----------
  const bands = I.categorizedStudents.filter((c) => c.key !== "notApplicable");
  heading("Student count by performance band",
    `${I.totalEvaluable} student${I.totalEvaluable !== 1 ? "s" : ""} grouped by average completion across their enabled courses${I.totalNotApplicable > 0 ? ` (${I.totalNotApplicable} with no enabled course not counted)` : ""}.`);
  const maxBand = Math.max(1, ...bands.map((c) => c.students.length));
  bands.forEach((c) => bar(`${c.title} (${c.range})`, c.students.length, maxBand, hexRgb(c.color),
    `${c.students.length}  (${pct(I.totalEvaluable ? (c.students.length / I.totalEvaluable) * 100 : 0)})`, { labW: 52, valW: 28 }));
  y += 5;

  heading("Performance bands by section", "Number of students in each band, per section. Each bar shows that section's own mix.");
  {
    // legend
    font(8, "normal", INK); let lx = M;
    bands.forEach((b) => { doc.setFillColor(...hexRgb(b.color)); doc.rect(lx, y, 3, 3, "F"); doc.text(clean(b.title), lx + 4.2, y + 2.6); lx += doc.getTextWidth(clean(b.title)) + 10; });
    y += 7;
    const labW = 34, x0 = M + labW + 3, w = CW - labW - 3 - 18;
    I.bandBySection.forEach((r) => {
      need(8);
      font(9, "normal", INK); doc.text(lines(r.label, labW, 9)[0], M, y + 4.2);
      let x = x0;
      bands.forEach((b) => {
        const n = r.counts[b.key] || 0; if (!n || !r.total) return;
        const sw = (w * n) / r.total;
        doc.setFillColor(...hexRgb(b.color)); doc.rect(x, y + 0.8, sw, 5, "F");
        if (sw >= 6) { font(7.5, "bold", [255, 255, 255]); doc.text(String(n), x + sw / 2, y + 4.3, { align: "center" }); }
        x += sw;
      });
      font(8.5, "bold", INK); doc.text(`Total ${r.total}`, x0 + w + 2, y + 4.3);
      y += 7.5;
    });
    y += 5;
  }

  // ---------- completion by section and by course ----------
  heading("Average completion by section", "Mean of each student's average across all enabled courses.");
  I.sections.forEach((s) => bar(s.label, s.avgOfAvgs, 100, barRgb(s.avgOfAvgs), pct(s.avgOfAvgs), { labW: 40, valW: 16, valColor: barRgb(s.avgOfAvgs) }));
  y += 5;

  I.sections.forEach((sec) => {
    const risky = sec.perCourse.filter((c) => c.avg < courseRiskThreshold).length;
    heading(`Course-wise average completion: ${sec.label}`,
      `${sec.studentCount} students in this section - ${sec.perCourse.length} course${sec.perCourse.length !== 1 ? "s" : ""} enabled${risky ? ` - ${risky} at risk (below ${courseRiskThreshold}%)` : ""}. The thin line marks ${courseRiskThreshold}%.`, 16);
    if (!sec.perCourse.length) para("None of the uploaded courses are enabled for this section.", 9.5, MUTED, 4);
    sec.perCourse.forEach((c) => bar(c.label, c.avg, 100, barRgb(c.avg), pct(c.avg),
      { labW: 62, valW: 30, valColor: barRgb(c.avg), mark: courseRiskThreshold, tag: c.avg < courseRiskThreshold ? "At risk" : "" }));
    y += 5;
  });

  // ---------- section summary ----------
  heading("Section summary");
  table(["S.No", "Section", "Students", "Avg. completion", "At risk", "Passwords not set"],
    I.sections.map((s, i) => [String(i + 1), s.label, String(s.studentCount), { content: pct(s.avgOfAvgs), styles: { textColor: barRgb(s.avgOfAvgs), fontStyle: "bold" } }, String(s.atRisk.length), String(I.pwBySection[s.label]?.entries.length || 0)]),
    { cols: { 0: { cellWidth: 12 } } });

  // ---------- student lists (optional) ----------
  if (includeStudentData) {
    newPage();
    heading("Student performance", `All ${I.totalStudents} students, grouped by average completion band and then by section.`, 10);
    I.categorizedStudents.forEach((cat) => {
      need(9 + 42);
      const col = hexRgb(cat.color);
      doc.setFillColor(...col); doc.rect(M, y, 1.4, 6, "F");
      font(11.5, "bold", INK); doc.text(clean(`${cat.title} (${cat.range})`), M + 4, y + 4.5);
      font(11.5, "bold", col); doc.text(String(cat.students.length), PW - M, y + 4.5, { align: "right" });
      y += 9;
      if (!cat.students.length) { para("No students in this band.", 9, MUTED, 5); return; }
      const by = {};
      cat.students.forEach((s) => (by[s.sectionLabel] ||= []).push(s));
      Object.keys(by).sort((a, b) => a.localeCompare(b)).forEach((sl) => {
        need(5.5 + 8 + Math.min(by[sl].length, 4) * 6.5);
        font(9.5, "bold", INK); doc.text(clean(sl), M, y + 3.5);
        font(9, "normal", MUTED); doc.text(`${by[sl].length} student${by[sl].length !== 1 ? "s" : ""}`, M + doc.getTextWidth(clean(sl)) + 4, y + 3.5);
        y += 5.5;
        const risk = cat.key === "atRisk";
        table(["S.No", "Member Id", "Name", "Group", "Avg.", ...(risk ? ["Courses not started"] : [])],
          by[sl].map((s, i) => [String(i + 1), String(s.id ?? ""), String(s.name ?? ""), s.sectionLabel,
            { content: s.avg === null ? "-" : pct(s.avg), styles: { textColor: col, fontStyle: "bold" } },
            ...(risk ? [s.notStartedCourses.join(", ") || "-"] : [])]),
          { cols: risk ? { 0: { cellWidth: 11 }, 1: { cellWidth: 24 }, 3: { cellWidth: 24 }, 4: { cellWidth: 15 }, 5: { cellWidth: 52 } } : { 0: { cellWidth: 11 }, 1: { cellWidth: 28 }, 3: { cellWidth: 30 }, 4: { cellWidth: 18 } } });
      });
      y += 2;
    });
  }

  // ---------- passwords not set ----------
  if (I.totalPasswordIssues > 0) {
    heading("Passwords not set", "Students who have not set a CodeTantra password yet, by section.", 42);
    Object.entries(I.pwBySection).forEach(([label, g]) => {
      need(5.5 + 8 + Math.min(g.entries.length, 4) * 6.5);
      font(9.5, "bold", INK); doc.text(clean(`${label}: ${g.entries.length} student${g.entries.length !== 1 ? "s" : ""}`), M, y + 3.5);
      y += 5.5;
      table(["S.No", "Name", "Email", "Account created"], g.entries.map((e, i) => [String(i + 1), String(e.name ?? ""), String(e.email ?? ""), String(e.createdTime ?? "")]), { cols: { 0: { cellWidth: 12 } } });
    });
  }

  // ---------- closing note, running header and footer ----------
  need(10);
  doc.setDrawColor(...LINE); doc.setLineWidth(0.25); doc.line(M, y, PW - M, y);
  font(8.5, "normal", MUTED); doc.text("Compiled from CodeTantra group-wise course and password-status exports.", PW / 2, y + 5, { align: "center" });
  const n = doc.getNumberOfPages(), head = clean(collegeName.trim() ? `${collegeName.trim()} - ${title}` : title);
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    if (i > 1) {
      font(8, "normal", MUTED); doc.text(lines(head, CW - 30, 8)[0], M, 10);
      doc.text("Course progress insights", PW - M, 10, { align: "right" });
      doc.setDrawColor(...LINE); doc.setLineWidth(0.25); doc.line(M, 12, PW - M, 12);
    }
    doc.setDrawColor(...LINE); doc.setLineWidth(0.25); doc.line(M, PH - 11, PW - M, PH - 11);
    font(8, "normal", MUTED);
    doc.text(clean(`Generated ${generatedDate}`), M, PH - 6.5);
    doc.text(`Page ${i} of ${n}`, PW - M, PH - 6.5, { align: "right" });
  }
  doc.setProperties({ title: head, creator: "CodeTantra Reports", subject: "Course progress report" });
  return doc;
}
