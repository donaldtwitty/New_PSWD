"""Record a smooth scroll-through of a site as an MP4.

Headless Chrome streams frames over CDP (Page.startScreencast) in real time,
so CSS/JS animations play at their true speed. Frames are timestamped and
re-timed into a constant 30 fps H.264 file with ffmpeg.

usage: python record_scroll.py URL OUT.mp4 WIDTH HEIGHT SCALE PX_PER_SEC

setup (once): pip install playwright imageio-ffmpeg   (uses the installed Chrome)

Settings used for the Recent work section on the home page:
  desktop: python tools/record_scroll.py https://example.com/ desktop.mp4 1920 1080 1 180
  phone:   python tools/record_scroll.py https://example.com/ phone.mp4 390 844 2 170

Keep these full-quality files in the client's project folder. Then make web
copies for src/assets/video/ with the ffmpeg that imageio-ffmpeg installs
(python -c "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"):
  ffmpeg -i desktop.mp4 -vf scale=1280:-2 -c:v libx264 -preset slow -crf 27 -pix_fmt yuv420p -an -movflags +faststart client-desktop.mp4
  ffmpeg -i phone.mp4 -vf scale=520:-2 -c:v libx264 -preset slow -crf 27 -pix_fmt yuv420p -an -movflags +faststart client-mobile.mp4
  ffmpeg -ss 0.3 -i client-desktop.mp4 -frames:v 1 -q:v 4 client-desktop.jpg   (poster; same for the phone)
"""
import base64
import os
import shutil
import subprocess
import sys
import tempfile
import time

import imageio_ffmpeg
from playwright.sync_api import sync_playwright

url, out, w, h, scale, speed = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), float(sys.argv[5]), float(sys.argv[6])
mobile = w < 700
HOLD_TOP, HOLD_BOTTOM = 1.0, 3.0

tmp = tempfile.mkdtemp(prefix='scrollrec_')
frames = []  # (path, timestamp)

with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome', headless=True)
    ctx = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=scale,
                              is_mobile=mobile, has_touch=mobile)
    page = ctx.new_page()
    page.goto(url, wait_until='networkidle')
    page.evaluate('document.fonts.ready')
    # Hide the scrollbar so it doesn't show in the video
    page.add_style_tag(content='html{scrollbar-width:none}html::-webkit-scrollbar{display:none}')
    page.wait_for_timeout(1500)

    cdp = ctx.new_cdp_session(page)

    def on_frame(ev):
        i = len(frames)
        path = os.path.join(tmp, f'{i:06d}.jpg')
        with open(path, 'wb') as f:
            f.write(base64.b64decode(ev['data']))
        frames.append((path, ev['metadata']['timestamp']))
        cdp.send('Page.screencastFrameAck', {'sessionId': ev['sessionId']})

    cdp.on('Page.screencastFrame', on_frame)
    cdp.send('Page.startScreencast', {'format': 'jpeg', 'quality': 92,
                                      'maxWidth': int(w * scale), 'maxHeight': int(h * scale),
                                      'everyNthFrame': 1})

    # Time-based scroll: hold at top, glide down at a constant speed, hold at bottom
    page.evaluate(f'''() => new Promise(done => {{
        const speed = {speed}, holdTop = {HOLD_TOP * 1000}, holdBottom = {HOLD_BOTTOM * 1000};
        document.documentElement.style.scrollBehavior = 'auto';
        const max = () => document.documentElement.scrollHeight - innerHeight;
        let start = null;
        const tick = (t) => {{
            if (start === null) start = t;
            const el = t - start - holdTop;
            if (el > 0) window.scrollTo(0, Math.min(max(), el / 1000 * speed));
            if (window.scrollY >= max() - 1) {{ setTimeout(done, holdBottom); return; }}
            requestAnimationFrame(tick);
        }};
        requestAnimationFrame(tick);
    }})''')
    # Keep pumping events so the last frames arrive
    end = time.time() + 0.5
    while time.time() < end:
        page.wait_for_timeout(50)
    cdp.send('Page.stopScreencast')
    browser.close()

# Re-time frames using their real timestamps
lst = os.path.join(tmp, 'list.txt')
with open(lst, 'w') as f:
    for (path, ts), nxt in zip(frames, frames[1:] + [(None, frames[-1][1] + 1 / 30)]):
        f.write(f"file '{path.replace(os.sep, '/')}'\nduration {max(nxt[1] - ts, 0.001):.4f}\n")
    f.write(f"file '{frames[-1][0].replace(os.sep, '/')}'\n")

ff = imageio_ffmpeg.get_ffmpeg_exe()
subprocess.run([ff, '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', lst,
                '-vf', 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'slow',
                '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], check=True)
dur = frames[-1][1] - frames[0][1]
print(f'{len(frames)} frames over {dur:.1f}s (~{len(frames) / dur:.0f} fps captured) -> {out}')
shutil.rmtree(tmp, ignore_errors=True)
