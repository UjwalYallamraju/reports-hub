"""SheetJS before 0.20.2 has known flaws when reading crafted files (CVE-2023-30533, prototype
pollution; CVE-2024-22363, regular-expression denial of service). Every tool must use 0.20.2 or newer."""
import re

import pytest

from conftest import ROOT, TOOLS, open_tool

MIN = (0, 20, 2)


def _ver(s):
    return tuple(int(x) for x in s.split("."))


@pytest.mark.parametrize("tool", ["group", "section", "cutoff"])
def test_pages_use_a_fixed_sheetjs(page, tool):
    open_tool(page, tool)
    v = page.evaluate("XLSX.version")
    assert _ver(v) >= MIN, f"{tool} loads SheetJS {v}"


def test_course_insights_bundle_uses_a_fixed_sheetjs():
    found = set()
    for js in (ROOT / "courses" / "insights" / "assets").glob("*.js"):
        found |= set(re.findall(r'\.version="(0\.\d+\.\d+)"', js.read_text(encoding="utf-8", errors="ignore")))
    sheetjs = {v for v in found if v.startswith("0.1") or v.startswith("0.2")}
    assert sheetjs, "no SheetJS version found in the Course insights bundle"
    assert all(_ver(v) >= MIN for v in sheetjs), f"Course insights bundles SheetJS {sorted(sheetjs)}"
