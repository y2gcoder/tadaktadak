"""PROTOTYPE: template.html에 Galmuri 폰트를 data URI로 넣어 한 파일짜리 시안을 만든다.

사용: python3 -I build.py <Galmuri woff2 폴더> [출력 파일]
폰트: https://cdn.jsdelivr.net/npm/galmuri@2.40.3/dist/ 의 Galmuri11.woff2, Galmuri11-Bold.woff2 (SIL OFL 1.1)
"""
import base64
import pathlib
import sys

here = pathlib.Path(__file__).resolve().parent
fonts = pathlib.Path(sys.argv[1])
out = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else here / "style-variants.html"
b64 = lambda name: base64.b64encode((fonts / name).read_bytes()).decode()
html = (here / "template.html").read_text(encoding="utf-8")
html = html.replace("__G11B__", b64("Galmuri11-Bold.woff2")).replace("__G11__", b64("Galmuri11.woff2"))
out.write_text(html, encoding="utf-8")
print(out)
