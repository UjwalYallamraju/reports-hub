"""Group-wise report with a course progress file added: students matched by Member Id, courses linked to
related tests, averages by how much of each course is done (checked against an independent count),
"Behind on both", Excel and PDF, and refusing a file that is not a course export."""
import openpyxl
from pypdf import PdfReader

import pytest

from conftest import SAMPLES, download, load_sample, open_tool, switch_on


@pytest.fixture(autouse=True)
def _switched_on(page):
    """These checks are about an optional feature, which starts off."""
    switch_on(page, "courses")

COURSES = SAMPLES / "Course Progress - All Sections.xlsx"


def _with_courses(page):
    open_tool(page, "group")
    load_sample(page, "group")
    page.locator("#clInput").set_input_files(str(COURSES))
    page.wait_for_selector("#s-courses")


def test_matching_links_and_numbers(page):
    _with_courses(page)
    lead = page.locator("#s-courses .lead").first.inner_text()
    assert "Matched 120 of 120" in lead and "do not show that one causes the other" in lead
    links = page.evaluate("[...document.querySelectorAll('.cl-link')].map(s => s.options[s.selectedIndex].text)")
    assert links[2].startswith("Test 04"), f"Aptitude Training should be compared with the aptitude test: {links}"
    row = page.evaluate("[...document.querySelectorAll('#s-courses tbody tr')][2].innerText.replace(/\\s+/g, ' ')")
    for want in ["46% (42)", "49% (23)", "57% (45)", "50% (1)"]:
        assert want in row, f"{want} missing from {row}"
    assert "average 56% in Test 04, against 47%" in page.locator("#s-courses .obs").inner_text()
    assert page.locator(".ct-hint, .ct-filehint").count() == 0 or not page.locator(".ct-hint").is_visible()
    assert page.errors == []


def test_changing_the_link(page):
    _with_courses(page)
    page.select_option('.cl-link[data-course="103 - Aptitude Training"]', "all")
    page.wait_for_timeout(300)
    assert "in all tests" in page.locator("#s-courses .obs").inner_text()


def test_excel_and_pdf_include_it(page, tmp_path):
    _with_courses(page)
    wb = openpyxl.load_workbook(download(page, "#btnXlsx", tmp_path), read_only=True)
    assert "Courses and tests" in wb.sheetnames and "Behind on both" in wb.sheetnames
    text = " ".join((p.extract_text() or "") for p in PdfReader(download(page, "#btnPdf", tmp_path)).pages)
    assert "Course progress and test scores" in text and "Behind on both" in text


def test_not_a_course_file(page):
    open_tool(page, "group")
    load_sample(page, "group")
    page.locator("#clInput").set_input_files(str(SAMPLES / "Mock-Test-02 12-11-2026.xlsx"))
    page.wait_for_timeout(1000)
    assert "does not look like a course progress export" in page.locator("#toast").inner_text()
    assert page.locator("#s-courses").count() == 0


def test_remove(page):
    _with_courses(page)
    page.locator("#btnClRemove").click()
    assert page.locator("#s-courses").count() == 0
