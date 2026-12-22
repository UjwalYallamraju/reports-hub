"""Tricky data: names that contain HTML, IDs with leading zeros, and a large class. The test files are
made from the samples at run time, so the repo needs no extra fixtures."""
import openpyxl
import pytest

from conftest import SAMPLES, TOOLS, download, load_files, open_tool

PAYLOAD = '<img src=x onerror="window.__pwn=1">'


def _header(ws):
    for r in range(1, 11):
        names = [str(c.value or "").strip().lower() for c in ws[r]]
        if "name" in names or "member id" in names:
            return r, names
    raise AssertionError("no header row")


def _edit(tool, tmp_path, change):
    """Copy each sample file for a tool and change its student rows."""
    out = []
    for n in TOOLS[tool]["sample"]:
        wb = openpyxl.load_workbook(SAMPLES / n)
        ws = wb.active
        h, names = _header(ws)
        for r in range(h + 1, ws.max_row + 1):
            change(ws, r, names)
        p = tmp_path / n
        wb.save(p)
        out.append(p)
    return out


@pytest.mark.parametrize("tool", TOOLS)
def test_html_in_names_is_shown_as_text(page, tool, tmp_path):
    def poison(ws, r, names):
        for col in ("name", "groups", "member id"):
            if col in names and ws.cell(r, names.index(col) + 1).value is not None:
                c = ws.cell(r, names.index(col) + 1)
                c.value = f"{c.value}{PAYLOAD}"
    files = _edit(tool, tmp_path, poison)
    open_tool(page, tool)
    load_files(page, tool, files)
    page.wait_for_timeout(500)
    assert not page.evaluate("window.__pwn || 0"), "markup from the file ran as code"
    assert page.locator('img[src="x"]').count() == 0, "markup from the file became an element"


@pytest.mark.parametrize("tool", TOOLS)
def test_leading_zeros_in_member_ids(page, tool, tmp_path):
    def pad(ws, r, names):
        if "member id" not in names:
            return
        c = ws.cell(r, names.index("member id") + 1)
        digits = "".join(ch for ch in str(c.value or "") if ch.isdigit())
        if digits:
            c.value = int(digits)
            c.number_format = "00000"
    files = _edit(tool, tmp_path, pad)
    open_tool(page, tool)
    load_files(page, tool, files)
    path = download(page, TOOLS[tool]["xlsx"], tmp_path)
    values = {str(v) for ws in openpyxl.load_workbook(path, read_only=True).worksheets
              for row in ws.iter_rows(values_only=True) for v in row if v is not None}
    assert "00012" in values, "Member Id 12 lost its leading zeros"


@pytest.mark.parametrize("tool", ["section", "cutoff", "course"])
def test_large_class_loads_and_keeps_every_student(page, tool, tmp_path):
    """5,000 students: the page shows the first rows with "Show all", and the Excel file has everyone."""
    src = openpyxl.load_workbook(SAMPLES / TOOLS[tool]["sample"][0]).active
    rows = list(src.iter_rows(values_only=True))
    h, names = _header(src)
    head, body = rows[h - 1], [r for r in rows[h:] if any(v is not None for v in r)]
    wb = openpyxl.Workbook(write_only=True)
    ws = wb.create_sheet()
    ws.append(head)
    for i in range(5000):
        r = list(body[i % len(body)])
        for col, val in (("member id", f"M{i:06d}"), ("name", f"Student {i}"), ("email", f"s{i}@example.edu")):
            if col in names:
                r[names.index(col)] = val
        ws.append(r)
    p = tmp_path / TOOLS[tool]["sample"][0]
    wb.save(p)
    open_tool(page, tool)
    load_files(page, tool, [p], timeout=120000)
    assert page.get_by_text("Show all", exact=False).count() > 0, "long lists are not shortened on screen"
    path = download(page, TOOLS[tool]["xlsx"], tmp_path)
    ids = {v for ws in openpyxl.load_workbook(path, read_only=True).worksheets
           for row in ws.iter_rows(values_only=True) for v in row if isinstance(v, str) and v.startswith("M0")}
    assert len(ids) == 5000, f"Excel file has {len(ids)} of 5000 students"
    assert page.errors == []
