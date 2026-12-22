"""Optional features start off and are hidden completely; the "Features" switches turn them on in every tool,
are remembered, and reach an open tab. With the Cover page off, PDFs have no cover; with the course
comparison off, it is left out of the PDF and the Excel file."""

import openpyxl
import pytest
from pypdf import PdfReader

from conftest import SAMPLES, TOOLS, download, load_sample, open_tool

EXTRAS = {
    "whatif": "#whatif",
    "cards": "#btnCards",
    "courses": "#btnClAdd",
    "history": "#semester-history",
    "summary": ".ct-sum-btn",
    "cover": ".ct-cover-btn:not(.ct-sum-btn):not(.ct-feat-btn)",
}
LISTED = {
    "single": ["Try a different pass mark", "Semester history", "Copy summary", "Cover page"],
    "group": ["Student report cards", "Course progress comparison", "Copy summary", "Cover page"],
    "section": ["Semester history", "Copy summary", "Cover page"],
    "cutoff": ["Semester history", "Copy summary", "Cover page"],
    "course": ["Semester history", "Copy summary", "Cover page"],
}


def _shown(pg, sel):
    return pg.evaluate("s => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0 }", sel)


def _dir(base, name):
    d = base / name
    d.mkdir()
    return d


def _switch(pg, key, on):
    pg.locator(".ct-feat-btn").click()
    box = pg.locator(f'#ct-features input[data-k="{key}"]')
    box.check() if on else box.uncheck()
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(300)


@pytest.mark.parametrize("tool", TOOLS)
def test_off_until_switched_on(page, tool):
    open_tool(page, tool)
    page.evaluate("localStorage.clear()")
    open_tool(page, tool)
    load_sample(page, tool)
    page.wait_for_timeout(500)
    assert _shown(page, ".ct-feat-btn"), "no Features button"
    assert page.locator(".ct-feat-btn b").inner_text() == "0 on"
    for key, sel in EXTRAS.items():
        assert not _shown(page, sel), f"{key} shown while switched off"
    page.locator(".ct-feat-btn").click()
    assert page.locator("#ct-features .ct-feat-row b").all_inner_texts() == LISTED[tool]
    assert page.locator("#ct-features input:checked").count() == 0
    assert page.errors == []


def test_switches_are_shared_and_remembered(page):
    open_tool(page, "single")
    page.evaluate("localStorage.clear()")
    open_tool(page, "single")
    load_sample(page, "single")
    other = page.context.new_page()
    other.goto(page.site + TOOLS["section"]["path"])
    other.locator(TOOLS["section"]["file"]).first.set_input_files([str(SAMPLES / n) for n in TOOLS["section"]["sample"]])
    other.wait_for_timeout(2500)
    assert not _shown(other, "#semester-history")
    _switch(page, "whatif", True)
    _switch(page, "history", True)
    assert _shown(page, "#whatif") and _shown(page, "#semester-history")
    assert page.locator(".ct-feat-btn b").inner_text() == "2 on"
    other.wait_for_timeout(500)
    assert _shown(other, "#semester-history"), "open tab did not follow the switch"
    open_tool(page, "single")
    load_sample(page, "single")
    assert _shown(page, "#whatif"), "switch not remembered"
    _switch(page, "history", False)
    assert not _shown(page, "#semester-history")
    other.wait_for_timeout(500)
    assert not _shown(other, "#semester-history")


def test_cover_page_switch(page, tmp_path):
    open_tool(page, "cutoff")
    page.evaluate("localStorage.clear()")
    open_tool(page, "cutoff")
    load_sample(page, "cutoff")
    first = PdfReader(download(page, TOOLS["cutoff"]["pdf"], _dir(tmp_path, "off"))).pages[0].extract_text() or ""
    assert "CodeTantra Reports" not in first, "cover page added while switched off"
    _switch(page, "cover", True)
    first = PdfReader(download(page, TOOLS["cutoff"]["pdf"], _dir(tmp_path, "on"))).pages[0].extract_text() or ""
    assert "CodeTantra Reports" in first, "no cover page with the switch on"


def test_course_comparison_switch(page, tmp_path):
    open_tool(page, "group")
    page.evaluate("localStorage.clear()")
    open_tool(page, "group")
    load_sample(page, "group")
    _switch(page, "courses", True)
    page.locator("#clInput").set_input_files(str(SAMPLES / "Course Progress - All Sections.xlsx"))
    page.wait_for_timeout(1500)
    assert _shown(page, "#s-courses")
    _switch(page, "courses", False)
    assert not _shown(page, "#s-courses")
    pdf = PdfReader(download(page, TOOLS["group"]["pdf"], _dir(tmp_path, "p")))
    assert "Course progress and test scores" not in " ".join((p.extract_text() or "") for p in pdf.pages)
    wb = openpyxl.load_workbook(download(page, TOOLS["group"]["xlsx"], _dir(tmp_path, "x")), read_only=True)
    assert not [n for n in wb.sheetnames if "course" in n.lower()], wb.sheetnames
    assert page.errors == []
