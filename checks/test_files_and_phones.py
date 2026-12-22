"""Files that cannot be a test export get a plain reason in every tool, and on a phone no tool page is wider
than the screen, even with every optional feature switched on."""
import json

import openpyxl
import pytest

from conftest import TOOLS, load_sample, open_tool

ALL_ON = json.dumps({k: True for k in ["whatif", "cards", "courses", "history", "summary", "cover"]})


@pytest.fixture(scope="module")
def bad_files(tmp_path_factory):
    d = tmp_path_factory.mktemp("bad")
    openpyxl.Workbook().save(d / "empty.xlsx")
    (d / "broken.xlsx").write_bytes(b"this is not a spreadsheet" * 20)
    (d / "notes.txt").write_text("hello")
    (d / "blank.csv").write_text("")
    return d


EXPECT = {
    "empty.xlsx": "has no rows of data",
    "broken.xlsx": "is not a valid Excel file",
    "notes.txt": "is not an Excel (.xlsx, .xls) or CSV file",
    "blank.csv": "is empty",
}


@pytest.mark.parametrize("tool", ["group", "section", "cutoff"])
def test_plain_reason_for_bad_files(page, tool, bad_files):
    for name, words in EXPECT.items():
        open_tool(page, tool)
        page.locator(TOOLS[tool]["file"]).first.set_input_files(str(bad_files / name))
        page.wait_for_function("t => document.body.innerText.includes(t)", arg=words, timeout=10000)
        assert name in page.locator("body").inner_text()
    assert page.errors == []


@pytest.mark.parametrize("tool", TOOLS)
def test_phone_fits_the_screen(browser, site, tool):
    ctx = browser.new_context(viewport={"width": 360, "height": 780}, is_mobile=True, has_touch=True, reduced_motion="reduce")
    ctx.route("https://fonts.**", lambda r: r.abort())
    ctx.add_init_script(f"localStorage.setItem('ctr.features', JSON.stringify({ALL_ON}))")
    page = ctx.new_page()
    page.site = site
    open_tool(page, tool)
    load_sample(page, tool)
    page.wait_for_timeout(800)
    wider = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    assert wider <= 0, f"page is {wider}px wider than a 360px phone screen"
    for sel in [".ct-feat-btn", ".ct-sum-btn", ".ct-cover-btn:not(.ct-sum-btn):not(.ct-feat-btn)"]:
        right = page.locator(sel).evaluate("e => e.getBoundingClientRect().right")
        assert right <= 360, f"{sel} runs off the screen"
    ctx.close()
