"""Every page opens without script errors, loads its code from this site only, and every library a
tool needs is present."""
import pytest

from conftest import ALLOWED_HOSTS, LANDING, TOOLS, open_tool

PAGES = LANDING + [t["path"] for t in TOOLS.values()]


@pytest.mark.parametrize("path", PAGES)
@pytest.mark.parametrize("mode", ["", "?mode=dark"])
def test_page_opens_cleanly(page, path, mode):
    page.goto(page.site + path + mode)
    page.wait_for_load_state("load")
    page.wait_for_timeout(500)
    assert page.errors == [], f"script errors on {path}: {page.errors}"
    hosts = {u.split("/")[2] for u in page.outside}
    assert hosts <= ALLOWED_HOSTS, f"{path} contacts outside sites: {sorted(hosts - ALLOWED_HOSTS)}"
    assert page.evaluate("window.CTLibCheck ? CTLibCheck.missing : []") == []
    assert not page.locator(".ct-libfail").count(), "the 'did not load' notice is showing"


@pytest.mark.parametrize("tool,lib", [("group", "chart-4.4.1"), ("section", "jszip-3.10.1"),
                                      ("cutoff", "xlsx.full"), ("cutoff", "jspdf-autotable")])
def test_missing_library_is_explained(page, tool, lib):
    page.route(f"**/shared/vendor/{lib}*", lambda r: r.abort())
    open_tool(page, tool)
    note = page.locator(".ct-libfail")
    assert note.count() == 1, "no notice when a library fails to load"
    assert "did not load" in note.inner_text() and note.get_by_role("button", name="Reload").count() == 1
