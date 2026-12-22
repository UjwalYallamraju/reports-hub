"""Each tool turns its sample file into the same numbers as before, and its PDF and Excel downloads
work. If a change moves any of these numbers, look at why before updating the expected values."""
import io
import zipfile

import openpyxl
import pytest
from pypdf import PdfReader

from conftest import TOOLS, download, kpis, load_sample, open_tool

# First four headline numbers for each tool's sample file.
EXPECTED = {
    "single": ["124", "100", "24", "28.3/50"],
    "group": ["120", "93%", "49%", "50%"],
    "section": ["120", "120", "0", "90"],
    "cutoff": ["150", "133", "53", "119"],
    "course": ["120", "4", "40.3%", "57"],
}


@pytest.mark.parametrize("tool", TOOLS)
@pytest.mark.parametrize("mode", ["", "?mode=dark"])
def test_sample_numbers(page, tool, mode):
    open_tool(page, tool, mode)
    load_sample(page, tool)
    assert kpis(page, tool) == EXPECTED[tool]
    assert page.errors == []


def _pdfs(path):
    """The PDFs in a download: the file itself, or each PDF inside a ZIP."""
    if path.suffix.lower() == ".zip":
        with zipfile.ZipFile(path) as z:
            return [(n, z.read(n)) for n in z.namelist() if n.lower().endswith(".pdf")]
    return [(path.name, path.read_bytes())]


@pytest.mark.parametrize("tool", TOOLS)
def test_pdf_download(page, tool, tmp_path):
    open_tool(page, tool)
    load_sample(page, tool)
    pdfs = _pdfs(download(page, TOOLS[tool]["pdf"], tmp_path))
    assert pdfs, "no PDF in the download"
    for name, data in pdfs:
        r = PdfReader(io.BytesIO(data))
        assert len(r.pages) >= 2, f"{name}: only {len(r.pages)} page(s)"
        first = r.pages[0].extract_text() or ""
        assert "CodeTantra Reports" in first, f"{name}: no cover page"
        body = " ".join((p.extract_text() or "") for p in r.pages[1:])
        assert len(body) > 200, f"{name}: report pages have no readable text"
    assert page.errors == []


@pytest.mark.parametrize("tool", TOOLS)
def test_excel_download(page, tool, tmp_path):
    open_tool(page, tool)
    load_sample(page, tool)
    path = download(page, TOOLS[tool]["xlsx"], tmp_path)
    wb = openpyxl.load_workbook(path, read_only=True)
    assert len(wb.sheetnames) >= 2, wb.sheetnames
    rows = sum(1 for ws in wb.worksheets for _ in ws.iter_rows())
    assert rows > 20, f"only {rows} rows in {wb.sheetnames}"
    assert page.errors == []
