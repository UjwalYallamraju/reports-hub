"""The college profile is shared by every tool: settings saved by older versions are carried over,
typing in one tool fills the others (also live in another open tab), and the cover page uses it.
The Sectional cut-off company name is separate and stays as it is."""
import io

from pypdf import PdfReader

from conftest import SAMPLES, TOOLS, load_sample, open_tool, switch_on

PNG = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")


def test_old_settings_are_carried_over(page):
    page.goto(page.site + "index.html")
    page.evaluate(f"""localStorage.clear();
      localStorage.setItem('ctr.group.org', 'Old College'); localStorage.setItem('ctr.group.by', 'T&P Officer');
      localStorage.setItem('ctr.course.logo', '{PNG}'); localStorage.setItem('ctr.cutoff.org', 'Infosys');""")
    open_tool(page, "single")
    load_sample(page, "single")
    assert page.locator("#m-college").input_value() == "Old College"
    assert page.locator("#m-preparedBy").input_value() == "T&P Officer"
    open_tool(page, "course")
    load_sample(page, "course")
    assert page.locator("img[alt='College logo preview']").count() == 1, "carried-over logo not shown"
    open_tool(page, "group")
    load_sample(page, "group")
    assert not page.locator("#logoThumb").evaluate("e => e.hidden"), "opening Group-wise lost the shared logo"
    open_tool(page, "cutoff")
    load_sample(page, "cutoff")
    assert page.locator("#co").input_value() == "Infosys"


def test_one_tool_fills_the_others_live(page, browser):
    open_tool(page, "group")
    page.evaluate("localStorage.clear()")
    open_tool(page, "group")
    load_sample(page, "group")
    other = page.context.new_page()
    other.goto(page.site + TOOLS["single"]["path"])
    other.locator(TOOLS["single"]["file"]).set_input_files([str(SAMPLES / n) for n in TOOLS["single"]["sample"]])
    other.wait_for_selector("#m-college", state="attached")
    page.locator("#fOrg").fill("SVEC Tirupati")
    page.locator("#fBy").fill("Placement Cell")
    other.wait_for_timeout(500)
    assert other.locator("#m-college").input_value() == "SVEC Tirupati", "open tab did not update"
    assert other.locator("#m-preparedBy").input_value() == "Placement Cell"
    open_tool(page, "section")
    load_sample(page, "section")
    assert page.locator("#mOrg").input_value() == "Placement Cell"
    open_tool(page, "course")
    load_sample(page, "course")
    assert page.locator("input[type=text]").first.input_value() == "SVEC Tirupati"


def test_cover_page_uses_the_profile(page, tmp_path):
    switch_on(page, "cover")
    open_tool(page, "group")
    page.evaluate("localStorage.clear(); CTProfile.set({collegeName: 'SVEC Tirupati', preparedBy: 'Placement Cell'})")
    open_tool(page, "group")
    load_sample(page, "group")
    with page.expect_download(timeout=180000) as d:
        page.locator(TOOLS["group"]["pdf"]).click()
    first = PdfReader(io.BytesIO(open(d.value.path(), "rb").read())).pages[0].extract_text()
    assert "SVEC Tirupati" in first and "Placement Cell" in first
