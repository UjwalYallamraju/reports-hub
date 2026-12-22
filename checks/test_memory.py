"""Settings chosen for a test come back when the same file is opened again, with a note and a
"Use the defaults" button that really goes back to the defaults."""
import pytest

from conftest import kpis, load_sample, open_tool

# tool: (box that holds the setting, its default, a changed value)
SETTING = {
    "single": ("#m-pass", "25", "30"),
    "group": ("#fPass", "50", "60"),
    "section": ("#mCut", "50", "60"),
    "cutoff": ("#ov", "40", "50"),
}


@pytest.mark.parametrize("tool", SETTING)
def test_settings_come_back_for_the_same_test(page, tool):
    box, default, changed = SETTING[tool]
    open_tool(page, tool)
    page.evaluate("localStorage.removeItem('ctr.tests')")
    open_tool(page, tool)
    load_sample(page, tool)
    assert page.locator(box).input_value() == default
    before = kpis(page, tool)
    assert page.locator(".ct-remembered").count() == 0, "a note appeared with nothing saved"

    page.locator(box).fill(changed)
    page.locator(box).dispatch_event("change")
    page.wait_for_timeout(400)
    after_change = kpis(page, tool)

    open_tool(page, tool)
    load_sample(page, tool)
    assert page.locator(box).input_value() == changed, "the setting was not brought back"
    assert kpis(page, tool) == after_change
    assert page.locator(".ct-remembered").count() == 1, "no note saying the settings were brought back"

    page.get_by_role("button", name="Use the defaults").click()
    page.wait_for_timeout(500)
    assert page.locator(box).input_value() == default
    assert kpis(page, tool) == before

    open_tool(page, tool)
    load_sample(page, tool)
    assert page.locator(box).input_value() == default, "'Use the defaults' did not forget the saved setting"
    assert page.locator(".ct-remembered").count() == 0
