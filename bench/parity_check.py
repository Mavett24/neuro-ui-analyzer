"""Check that the benchmark's Python preprocessing matches the browser's.

Runs the downscale code from lib/saliency.js in headless Chrome (Playwright) and compares the
model input it produces with bench/ueyes_benchmark.py's, on the given images. The ONNX model file
is the same in both, so matching inputs means matching predictions.

Usage: python bench/parity_check.py IMAGE [IMAGE ...] [--chrome /path/to/chrome]
"""

import argparse
import asyncio
import base64
import re
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
from ueyes_benchmark import ROOT, Unisal, browser_size, load_rgb, stepped_downscale  # noqa: E402

SRC = (ROOT / "lib/saliency.js").read_text()
DOWNSCALE = re.search(r"function downscale\(source, w, h\) \{.*?\n\}", SRC, re.S).group(0)
PAGE = f"""<script>
{DOWNSCALE}
async function run(dataUrl, w, h) {{
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const {{ data }} = downscale(bmp, w, h).getContext("2d").getImageData(0, 0, w, h);
  return Array.from(data);
}}
</script>"""


async def browser_inputs(paths, chrome):
    from playwright.async_api import async_playwright

    async with async_playwright() as p:
        kw = {"executable_path": chrome} if chrome else {}
        browser = await p.chromium.launch(**kw)
        page = await browser.new_page()
        await page.set_content(PAGE)
        out = []
        for path in paths:
            rgb = load_rgb(path)
            w, h = browser_size(rgb.shape[1], rgb.shape[0])
            url = "data:image/png;base64," + base64.b64encode(Path(path).read_bytes()).decode()
            data = await page.evaluate("([u, w, h]) => run(u, w, h)", [url, w, h])
            out.append(np.array(data, dtype=np.uint8).reshape(h, w, 4)[:, :, :3])
        await browser.close()
        return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("images", nargs="+")
    ap.add_argument("--chrome", default=None)
    args = ap.parse_args()
    browser = asyncio.run(browser_inputs(args.images, args.chrome))
    model = Unisal(ROOT / "public/models/unisal.onnx")
    for path, b in zip(args.images, browser):
        rgb = load_rgb(path)
        w, h = browser_size(rgb.shape[1], rgb.shape[0])
        py = stepped_downscale(rgb, w, h)
        diff = np.abs(py.astype(int) - b.astype(int)).mean()
        # Predictions from both inputs, through the same ONNX model.
        from ueyes_benchmark import MEAN, STD, cc

        def run(x):
            t = ((x.astype(np.float32) / 255 - MEAN) / STD).transpose(2, 0, 1)[None]
            return model.session.run(None, {"image": t})[0].reshape(h, w)

        print(f"{Path(path).name}: mean pixel difference {diff:.2f} of 255, prediction CC {cc(run(py), run(b)):.4f}")


if __name__ == "__main__":
    main()
