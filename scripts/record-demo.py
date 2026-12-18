#!/usr/bin/env python3
"""Record a <2min dashboard demo video (burned-in English captions).

Usage: ~/.agent-headed-browser/venv/bin/python scripts/record-demo.py
Requires demo-result.json (npm run demo) copied into public/.
Output: demo-video.webm in repo root (convert to mp4 with ffmpeg).
"""
import pathlib, subprocess, time
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
PORT = 8791

server = subprocess.Popen(
    ["node", "-e", f"""
import {{ createServer }} from 'node:http';
import {{ readFile }} from 'node:fs/promises';
import {{ extname, join }} from 'node:path';
const root = {str(ROOT / 'public')!r};
const types = {{'.html':'text/html','.json':'application/json','.js':'text/javascript'}};
createServer(async (req,res)=>{{
  const path = req.url==='/'?'index.html':req.url.slice(1);
  try {{ const b=await readFile(join(root,path));
    res.writeHead(200,{{'content-type':types[extname(path)]??'text/plain'}}); res.end(b);
  }} catch {{ res.writeHead(404).end('nf'); }}
}}).listen({PORT});
"""],
    cwd=ROOT,
)
time.sleep(1)

CAPTION_JS = """
() => {
  const cap = document.createElement('div');
  cap.id = 'caption';
  cap.style.cssText = 'position:fixed;left:0;right:0;bottom:0;background:rgba(10,16,32,.92);' +
    'color:#fff;font:600 26px system-ui,sans-serif;text-align:center;padding:18px 40px;z-index:9999;line-height:1.35';
  document.body.appendChild(cap);
  const style = document.createElement('style');
  style.textContent = '.hl{outline:4px solid #f4a261;outline-offset:3px;border-radius:6px;background:#fff7ed}';
  document.head.appendChild(style);
  window.__cap = (t) => { cap.textContent = t; };
  window.__hl = (sel, idxs) => {
    document.querySelectorAll('.hl').forEach(e => e.classList.remove('hl'));
    const els = document.querySelectorAll(sel);
    (idxs || []).forEach(i => { if (els[i]) { els[i].classList.add('hl');
      els[i].scrollIntoView({block:'center', behavior:'smooth'}); } });
  };
}
"""

# (caption, selector, indexes, seconds)
STEPS = [
    ("OrbitPay: a budget-guarded wallet for AI agents on Stellar.", None, None, 6),
    ("Agents pay per API task — in XLM and USDC — but only inside a budget policy.", "#summary", None, 8),
    ("Per-asset caps: XLM daily 1.0, USDC daily 1.0. Spending one never eats the other.", "#summary", None, 8),
    ("Three real XLM micropayments settled on testnet, each tagged with its task id.", "#attempts li", [0, 1, 2], 10),
    ("Then the policy bites: daily cap, non-allowlisted provider, per-call cap — all blocked before signing.", "#attempts li", [3, 4, 5], 11),
    ("Same story in USDC: trustlines opened, two stablecoin payments settled on-chain.", "#attempts li", [6, 7], 10),
    ("And USDC blocks too: daily cap, rogue provider, oversized call. Nothing reaches the network.", "#attempts li", [8, 9, 10], 11),
    ("The agent gets a typed error it can reason about — not a drained wallet.", None, None, 7),
    ("OrbitPay. Agent payments with a budget. Built for Stellar Hacks: Full Orbit.", None, None, 7),
]

try:
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        ctx = browser.new_context(
            viewport={"width": 1280, "height": 720},
            record_video_dir=str(ROOT / ".video-tmp"),
            record_video_size={"width": 1280, "height": 720},
        )
        page = ctx.new_page()
        page.goto(f"http://localhost:{PORT}/")
        page.wait_for_selector("#attempts li")
        page.evaluate(CAPTION_JS)
        for caption, sel, idxs, secs in STEPS:
            page.evaluate(f"window.__cap({caption!r})")
            if sel:
                page.evaluate(f"window.__hl({sel!r}, {idxs or []!r})")
            else:
                page.evaluate("window.__hl('body', [])")
                if "How" in caption or "typed" in caption:
                    page.evaluate("window.scrollTo({top: document.body.scrollHeight, behavior:'smooth'})")
            page.wait_for_timeout(secs * 1000)
        video = page.video
        ctx.close()
        browser.close()
        src = pathlib.Path(video.path())
        dst = ROOT / "demo-video.webm"
        src.replace(dst)
        print(f"wrote {dst}")
finally:
    server.terminate()
