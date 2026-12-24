"""Screenshots a kit showcase page in headless Chrome and prints its telemetry.

usage: python3 scripts/engine/shoot.py <url> <out-prefix> [--phone] [--wait 6] [--keys KeyW,Space] [--eval js]
Writes <out-prefix>.png and prints JSON telemetry (fps, quality, data).
"""

import argparse
import json
import time

from playwright.sync_api import sync_playwright

p = argparse.ArgumentParser()
p.add_argument("url")
p.add_argument("out")
p.add_argument("--phone", action="store_true")
p.add_argument("--tablet", action="store_true")
p.add_argument("--wait", type=float, default=6)
p.add_argument("--eval", default="")
p.add_argument("--click", action="store_true", help="tap the centre first (start screens)")
args = p.parse_args()

flags = ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--mute-audio", "--no-sandbox"]
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=flags)
    if args.phone:
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    elif args.tablet:
        ctx = browser.new_context(viewport={"width": 820, "height": 1180}, device_scale_factor=1, is_mobile=True, has_touch=True)
    else:
        ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"{m.type}: {m.text}") if m.type in ("error", "warning") else None)
    page.goto(args.url, wait_until="domcontentloaded", timeout=120000)
    if args.click:
        time.sleep(1.5)
        page.mouse.click(200, 300)
    if args.eval:
        time.sleep(1)
        page.evaluate(args.eval)
    time.sleep(args.wait)
    tele = page.evaluate("() => window.__gamesmith ?? null")
    # Freeze the loop so the screenshot doesn't wait on a slow software-GL frame.
    page.evaluate("() => window.__game?.stop()")
    time.sleep(0.5)
    page.screenshot(path=f"{args.out}.png", timeout=90000)
    print(json.dumps({"telemetry": tele, "console": errors[:15]}, indent=1))
    browser.close()
