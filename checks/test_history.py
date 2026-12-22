"""Semester history: saving reports, the trend, one student across saved reports, the backup file
and clearing. Uses two Sectional cut-off samples (Test 01 and Test 02), plus a quick save in each
of the other three tools."""
import json

import pytest

from conftest import SAMPLES, TOOLS, load_files, load_sample, open_tool, switch_on


@pytest.fixture(autouse=True)
def _switched_on(page):
    """These checks are about an optional feature, which starts off."""
    switch_on(page, "history")


def _save(page):
    page.locator("#ct-hist-save").click()
    page.wait_for_timeout(500)
    return page.locator("#ct-hist-status").inner_text()


def test_two_tests_trend_and_one_student(page, tmp_path):
    for name in ["Mock-Test-01 11-11-2026.xlsx", "Mock-Test-02 12-11-2026.xlsx"]:
        open_tool(page, "cutoff")
        load_files(page, "cutoff", [SAMPLES / name])
        assert "Saved" in _save(page)
    body = page.locator("#ct-hist-body")
    assert body.locator("svg").count() == 1, "no trend chart with two saved reports"
    assert "Up 17.9 points in qualified from Test 01 (22%) to Test 02 (40%)" in body.inner_text()
    assert body.locator("table").first.locator("tbody tr").count() == 2
    page.locator("#ct-hist-student").fill("Student 000 (M0000)")
    one = page.locator("#ct-hist-one").inner_text()
    assert "in 2 of 2 saved reports" in one and "28%" in one and "41%" in one and "+13" in one

    # saving the same test again replaces it
    assert "Updated the saved copy" in _save(page)

    # backup file: download, then load into an empty browser
    with page.expect_download() as d:
        page.locator("#ct-hist-export").click()
    path = tmp_path / "history.json"
    d.value.save_as(path)
    data = json.loads(path.read_text())
    assert data["kind"] == "codetantra-reports-semester-history" and len(data["entries"]) == 2
    fresh = page.context.browser.new_context()
    p2 = fresh.new_page()
    p2.goto(page.site + TOOLS["cutoff"]["path"])
    p2.locator(TOOLS["cutoff"]["file"]).set_input_files(str(SAMPLES / "Mock-Test-02 12-11-2026.xlsx"))
    p2.wait_for_selector("#ct-hist-file", state="attached")
    p2.locator("#ct-hist-file").set_input_files(str(path))
    p2.wait_for_timeout(800)
    assert "Loaded 2 saved reports" in p2.locator("#ct-hist-status").inner_text()
    assert p2.locator("#ct-hist-body table").first.locator("tbody tr").count() == 2
    fresh.close()

    # clearing asks twice
    page.locator("#ct-hist-clear").click()
    assert "Press again" in page.locator("#ct-hist-clear").inner_text()
    page.locator("#ct-hist-clear").click()
    page.wait_for_timeout(500)
    assert "Nothing saved yet" in page.locator("#ct-hist-body").inner_text()
    assert page.errors == []


@pytest.mark.parametrize("tool", ["single", "section", "course"])
def test_save_in_each_tool(page, tool):
    open_tool(page, tool)
    load_sample(page, tool)
    assert "Saved" in _save(page)
    assert page.locator("#ct-hist-body table").first.locator("tbody tr").count() == 1
    assert page.errors == []


def test_not_shown_on_an_empty_page(page):
    open_tool(page, "section")
    page.wait_for_timeout(500)
    assert page.locator("#semester-history").is_hidden()
