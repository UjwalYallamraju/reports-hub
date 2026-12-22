"""The site's design rules, checked on what visitors actually see (rendered pages, light and dark):
no em dashes or emoji in text, no purple, no pill-shaped buttons."""
import colorsys
import re

import pytest

from conftest import LANDING, TOOLS, load_sample, open_tool

EMOJI = re.compile("[\U0001F300-\U0001FAFF\u2600-\u26FF\u2700-\u27BF\uFE0F]")

# Every distinct colour in use, and every button-like element with its size and corner radius.
SCAN = """() => {
  const els = [...document.querySelectorAll('body *')].filter(e => e.getClientRects().length);
  const colours = new Set();
  for (const e of els) {
    const s = getComputedStyle(e);
    for (const k of ['color', 'backgroundColor', 'borderTopColor', 'borderLeftColor', 'fill', 'stroke']) {
      const v = s[k];
      if (v && v !== 'none' && !/rgba\\([^)]*,\\s*0\\)$/.test(v)) colours.add(v);
    }
    if (s.backgroundImage && s.backgroundImage.includes('gradient')) colours.add(s.backgroundImage);
  }
  const buttons = [...document.querySelectorAll('button, a.btn, [role=button], input[type=submit]')]
    .filter(e => e.getClientRects().length)
    .map(e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e);
      return {text: (e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 40), w: r.width, h: r.height,
              radius: parseFloat(s.borderTopLeftRadius) || 0}; });
  return {text: document.body.innerText, colours: [...colours], buttons};
}"""


def _purple(css):
    for m in re.finditer(r"rgba?\((\d+),\s*(\d+),\s*(\d+)", css):
        r, g, b = (int(x) / 255 for x in m.groups())
        h, l, s = colorsys.rgb_to_hls(r, g, b)
        if 255 <= h * 360 <= 330 and s > 0.25 and 0.15 < l < 0.95:
            return m.group(0)
    return None


def _check(page, where):
    d = page.evaluate(SCAN)
    assert "\u2014" not in d["text"], f"{where}: em dash in visible text"
    found = EMOJI.findall(d["text"])
    assert not found, f"{where}: emoji or symbol icons in text: {sorted(set(found))}"
    purple = [c for c in d["colours"] if _purple(c)]
    assert not purple, f"{where}: purple colours in use: {purple[:5]}"
    # a pill: fully rounded ends on a button that is clearly wider than it is tall
    pills = [b for b in d["buttons"] if b["h"] > 0 and b["w"] > b["h"] * 1.6 and b["radius"] >= b["h"] / 2 - 0.5]
    assert not pills, f"{where}: pill-shaped buttons: {pills[:5]}"


@pytest.mark.parametrize("mode", ["", "?mode=dark"])
@pytest.mark.parametrize("path", LANDING)
def test_landing_pages(page, path, mode):
    page.goto(page.site + path + mode)
    page.wait_for_load_state("load")
    page.wait_for_timeout(800)
    _check(page, path + mode)


@pytest.mark.parametrize("mode", ["", "?mode=dark"])
@pytest.mark.parametrize("tool", TOOLS)
def test_tools_with_a_report(page, tool, mode):
    open_tool(page, tool, mode)
    _check(page, f"{tool} upload page{mode}")
    load_sample(page, tool)
    _check(page, f"{tool} report{mode}")
