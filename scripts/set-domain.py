"""Point the deck, the vote page QR codes and the Caddyfile at a new domain.

Usage (from the repository root):
  uvx --with segno python scripts/set-domain.py NEW_DOMAIN [OLD_DOMAIN]

OLD_DOMAIN defaults to aula.example.com. The QR codes on the poll slides are static SVGs
generated here, so the deck works offline; run this again whenever the domain changes.
"""
import re
import sys
from pathlib import Path

import segno

ROOT = Path(__file__).resolve().parent.parent
QR = re.compile(r'<svg role="img" aria-label="QR code: (?P<label>[^"]+)".*?</svg>', re.S)


def qr_svg(label: str) -> str:
    svg = segno.make(f"https://{label}", error="m").svg_inline(
        scale=10, border=2, dark="#13302a", light="#fff", svgclass="segno", lineclass="qrline"
    )
    return svg.replace("<svg ", f'<svg role="img" aria-label="QR code: {label}" ', 1)


def main() -> None:
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    new, old = sys.argv[1], (sys.argv[2] if len(sys.argv) == 3 else "aula.example.com")
    deck = ROOT / "public" / "index.html"
    html = deck.read_text().replace(old, new)
    html, count = QR.subn(lambda m: qr_svg(m.group("label")), html)
    deck.write_text(html)
    caddy = ROOT / "Caddyfile"
    caddy.write_text(caddy.read_text().replace(old, new))
    print(f"{new}: {count} QR codes regenerated")


if __name__ == "__main__":
    main()
