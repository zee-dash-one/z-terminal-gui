#!/usr/bin/env python3
"""Gera dist/index.html: a casca inteira em um único arquivo (CSS, JS, vendor, fontes e ícone inline).

Uso típico, com o próprio ttyd servindo a página (sem nginx):
    python3 build.py
    ttyd -I dist/index.html -W bash --login

Opções:
    --ttyd-base ./   caminho do ttyd relativo à página gerada (padrão "./": mesma pasta)
    --out CAMINHO    arquivo de saída (padrão dist/index.html)
Só usa a biblioteca padrão do Python 3.
"""
import argparse
import base64
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
MIME = {".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png"}


def data_uri(path: Path) -> str:
    return f"data:{MIME[path.suffix]};base64,{base64.b64encode(path.read_bytes()).decode()}"


def inline_css(path: Path) -> str:
    css = path.read_text(encoding="utf-8")

    def swap(match):
        target = (path.parent / match.group(2)).resolve()
        return f"url({data_uri(target)})" if target.is_file() and target.suffix in MIME else match.group(0)

    return re.sub(r"url\(\s*(['\"]?)(?!data:)([^'\")]+)\1\s*\)", swap, css)


def inline_js(path: Path) -> str:
    js = path.read_text(encoding="utf-8")
    js = re.sub(r"^//# sourceMappingURL=.*$", "", js, flags=re.M)
    return js.replace("</script", "<\\/script")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ttyd-base", default="./")
    ap.add_argument("--out", default=str(HERE / "dist" / "index.html"))
    args = ap.parse_args()

    html = (HERE / "index.html").read_text(encoding="utf-8")

    def css_tag(match):
        return "<style>\n" + inline_css(HERE / match.group(1)) + "\n</style>"

    def js_tag(match):
        name = match.group(1)
        if name == "config.js":
            # A config do site vale também no arquivo único; só a base do ttyd é trocada.
            body = inline_js(HERE / name) if (HERE / name).is_file() else ""
            body += "\nwindow.ZTERM_CONFIG = Object.assign({}, window.ZTERM_CONFIG, { ttydBase: %s });" % json.dumps(args.ttyd_base)
        else:
            body = inline_js(HERE / name)
        return "<script>\n" + body + "\n</script>"

    html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', css_tag, html)
    html = re.sub(r'<script src="([^"]+)"></script>', js_tag, html)
    html = re.sub(r'\s*<link rel="(?:manifest|preload|apple-touch-icon)"[^>]*>', "", html)
    html = html.replace('href="icon.svg"', f'href="{data_uri(HERE / "icon.svg")}"')

    left = re.findall(r'(?:src|href)="(?!data:|\.\./|#)[^"]+"', html.split("<body>")[0])
    if left:
        raise SystemExit(f"referências externas restantes: {left}")
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8")
    print(f"{out} ({out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
