"""Student report cards in the Group-wise report: one page per student, no cover page, numbers that
match an independent count of the sample (Student 001: 80% average, 3rd of 30 in CSE-A, 5th of 120)."""
import io
import zipfile

from pypdf import PdfReader

import pytest

from conftest import load_sample, open_tool, switch_on


@pytest.fixture(autouse=True)
def _switched_on(page):
    """These checks are about an optional feature, which starts off."""
    switch_on(page, "cards")


def test_one_card(page, tmp_path):
    open_tool(page, "group")
    load_sample(page, "group")
    page.locator("#rcStudent").fill("Student 001 (M0000)")
    with page.expect_download() as d:
        page.locator("#btnCard").click()
    r = PdfReader(d.value.path())
    assert len(r.pages) == 1
    t = r.pages[0].extract_text()
    assert "STUDENT REPORT CARD" in t and "Student 001" in t, "not a report card, or a cover page was added"
    for want in ["80%", "3 of 30", "5 of 120", "3 of 3", "19 / 20", "95%", "47%"]:
        assert want in t, f"{want!r} missing from the card"
    assert "\u2014" not in t
    assert d.value.suggested_filename == "report-card-m0000-student-001.pdf"


def test_unclear_or_unknown_student(page):
    open_tool(page, "group")
    load_sample(page, "group")
    page.locator("#rcStudent").fill("Student 1")
    page.locator("#btnCard").click()
    assert "students match" in page.locator("#rcMsg").inner_text()
    page.locator("#rcStudent").fill("Nobody Here")
    page.locator("#btnCard").click()
    assert "No student matches" in page.locator("#rcMsg").inner_text()


def test_section_zip(page, tmp_path):
    open_tool(page, "group")
    load_sample(page, "group")
    page.select_option("#fGroup", "CSE-A")
    page.wait_for_timeout(500)
    assert "CSE-A (30)" in page.locator("#btnCards").inner_text()
    with page.expect_download(timeout=120000) as d:
        page.locator("#btnCards").click()
    z = zipfile.ZipFile(d.value.path())
    cards = [n for n in z.namelist() if n.startswith("students/") and n.endswith(".pdf")]
    book = [n for n in z.namelist() if n.endswith("-for-printing.pdf")]
    assert len(cards) == 30 and len(book) == 1
    assert len(PdfReader(io.BytesIO(z.read(book[0]))).pages) == 30
    assert all(len(PdfReader(io.BytesIO(z.read(n))).pages) == 1 for n in cards[:5])
    assert page.errors == []
