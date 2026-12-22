"""Shared set-up for the site checks: a local web server for the repo, one browser, and helpers
for opening a tool, loading files and catching downloads. See checks/README.md."""
import json
import functools
import http.server
import pathlib
import threading

import pytest
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SAMPLES = ROOT / "shared" / "samples"

# Where each tool keeps its upload box, headline numbers and download buttons.
TOOLS = {
    "single": dict(path="tests/single-tests-report.html", file="#fileInput", kpi=".kpi .v",
                   pdf="#dl-all", xlsx="#dl-xlsx",
                   sample=["1_2027-2028-AptitudeMock-Test-03_Attempted_20-11-2026.xlsx",
                           "1_2027-2028-AptitudeMock-Test-03_Not Attempted_20-11-2026.xlsx"]),
    "group": dict(path="tests/group-tests-report.html", file="#file", kpi="#report .kpi .v",
                  pdf="#btnPdf", xlsx="#btnXlsx", sample=["Group Tests Results - Aptitude Training.xlsx"]),
    "section": dict(path="tests/section-report.html", file="input[type=file]", kpi="#report .kpi b",
                    pdf="#pdfBtn", xlsx="#xlsxBtn", sample=["Assessment - Coding and Aptitude.xlsx"]),
    "cutoff": dict(path="tests/sectional-cutoff-report.html", file="#fi", kpi="#out .kp .v",
                   pdf="#pdf", xlsx="#xls", sample=["Mock-Test-02 12-11-2026.xlsx"]),
    "course": dict(path="courses/insights/index.html", file="input[type=file][multiple]", kpi=".cip-kpi-v",
                   pdf="text=Download PDF report", xlsx="role=Download Excel",
                   sample=["Course Progress - All Sections.xlsx"]),
}
LANDING = ["index.html", "tests/index.html", "courses/index.html"]
# The only outside address a page may contact. If it is blocked, pages fall back to system fonts.
ALLOWED_HOSTS = {"fonts.googleapis.com", "fonts.gstatic.com"}


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


@pytest.fixture(scope="session")
def site():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(_Quiet, directory=str(ROOT)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}/"
    srv.shutdown()


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


@pytest.fixture
def page(browser, site):
    ctx = browser.new_context(viewport={"width": 1366, "height": 900}, accept_downloads=True, reduced_motion="reduce")
    pg = ctx.new_page()
    pg.errors, pg.outside = [], []
    pg.on("pageerror", lambda e: pg.errors.append(str(e)))
    pg.on("request", lambda r: pg.outside.append(r.url)
          if r.url.startswith("http") and not r.url.startswith(site) else None)
    # keep runs the same with or without internet: fonts fall back to system fonts
    pg.route("https://fonts.googleapis.com/**", lambda r: r.abort())
    pg.route("https://fonts.gstatic.com/**", lambda r: r.abort())
    pg.site = site
    yield pg
    ctx.close()


def switch_on(pg, *keys):
    """Switch on optional features (they start off) for every page this test opens, also after localStorage.clear()."""
    pg.context.add_init_script("""(() => { let s = {}; try { s = JSON.parse(localStorage.getItem('ctr.features') || '{}') || {}; } catch (e) {}
      %s.forEach(k => s[k] = true); localStorage.setItem('ctr.features', JSON.stringify(s)); })()""" % json.dumps(list(keys)))


def open_tool(pg, tool, query=""):
    pg.goto(pg.site + TOOLS[tool]["path"] + query)
    pg.wait_for_load_state("load")
    pg.wait_for_timeout(300)


def load_files(pg, tool, files, timeout=60000):
    """Upload files into a tool and wait until its headline numbers appear."""
    pg.locator(TOOLS[tool]["file"]).first.set_input_files([str(f) for f in files])
    pg.wait_for_function(f"document.querySelectorAll({TOOLS[tool]['kpi']!r}).length > 0", timeout=timeout)
    pg.wait_for_timeout(800)


def load_sample(pg, tool):
    load_files(pg, tool, [SAMPLES / n for n in TOOLS[tool]["sample"]])


def kpis(pg, tool, n=4):
    return [v.strip().replace("\n", " ") for v in pg.locator(TOOLS[tool]["kpi"]).all_inner_texts()[:n]]


def button(pg, sel):
    if sel.startswith("role="):
        return pg.get_by_role("button", name=sel[5:]).first
    return pg.locator(sel).first


def download(pg, sel, dest, timeout=180000):
    with pg.expect_download(timeout=timeout) as d:
        button(pg, sel).click()
    dl = d.value
    out = pathlib.Path(dest) / dl.suggested_filename
    dl.save_as(out)
    return out
