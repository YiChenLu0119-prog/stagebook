#!/usr/bin/env python3
"""Stage Stagebook's offline HTML build and Capacitor bridge into mobile/www/."""
import argparse
import pathlib
import shutil
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
BRIDGE_DIR = HERE / "www-bridge"
WWW_DIR = HERE / "www"

ICON_SWIFT = r"""
import Cocoa

let outPath = CommandLine.arguments[1]
let size: CGFloat = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: Int(size),
    pixelsHigh: Int(size),
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
)!
NSGraphicsContext.saveGraphicsState()
let ctx = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = ctx
let cg = ctx.cgContext

// Full-bleed Hamilton ink gradient background (iOS & Android apply their own icon masks)
let fullRect = CGRect(x: 0, y: 0, width: size, height: size)
let gradColors = [
    NSColor(calibratedRed: 0.165, green: 0.149, blue: 0.118, alpha: 1.0).cgColor,
    NSColor(calibratedRed: 0.086, green: 0.078, blue: 0.063, alpha: 1.0).cgColor
] as CFArray
let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: gradColors, locations: [0.0, 1.0])!
cg.drawLinearGradient(grad, start: CGPoint(x: size / 2, y: size), end: CGPoint(x: size / 2, y: 0), options: [])

// Subtle inset gold hairline frame inside safe maskable zone
let frameInset: CGFloat = 112
let frameRect = fullRect.insetBy(dx: frameInset, dy: frameInset)
let borderPath = NSBezierPath(roundedRect: frameRect, xRadius: 150, yRadius: 150)
NSColor(calibratedRed: 0.91, green: 0.737, blue: 0.361, alpha: 0.28).setStroke()
borderPath.lineWidth = 8
borderPath.stroke()

// Stagebook proscenium / curtain mark (viewBox 0..24, flipped Y for Cocoa coordinates)
func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
    let scale: CGFloat = 27.0
    let ox: CGFloat = (size - 24 * scale) / 2
    let oy: CGFloat = (size - 24 * scale) / 2
    return CGPoint(x: ox + x * scale, y: oy + (24 - y) * scale)
}

let gold = NSColor(calibratedRed: 0.91, green: 0.737, blue: 0.361, alpha: 1.0)
let softFill = NSColor(calibratedRed: 0.91, green: 0.737, blue: 0.361, alpha: 0.14)

let fillPath = NSBezierPath()
fillPath.move(to: pt(5, 5))
fillPath.line(to: pt(19, 5))
fillPath.line(to: pt(19, 19))
fillPath.line(to: pt(12, 15))
fillPath.line(to: pt(5, 19))
fillPath.close()
softFill.setFill()
fillPath.fill()

let mark = NSBezierPath()
mark.lineCapStyle = .round
mark.lineJoinStyle = .round
mark.lineWidth = 40

mark.move(to: pt(3, 5))
mark.line(to: pt(21, 5))

mark.move(to: pt(5, 5))
mark.line(to: pt(5, 19))
mark.line(to: pt(12, 15))
mark.line(to: pt(19, 19))
mark.line(to: pt(19, 5))

mark.move(to: pt(12, 5))
mark.line(to: pt(12, 15))

gold.setStroke()
mark.stroke()

NSGraphicsContext.restoreGraphicsState()
let png = rep.representation(using: .png, properties: [:])!
try png.write(to: URL(fileURLWithPath: outPath))
"""

ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#2a261e"/>
      <stop offset="100%" stop-color="#161410"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <rect x="56" y="56" width="400" height="400" rx="75" fill="none" stroke="#e8bc5c" stroke-opacity="0.28" stroke-width="4"/>
  <g transform="translate(94, 94) scale(13.5)" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5 5h14v14l-7-4-7 4Z" fill="#e8bc5c" fill-opacity="0.14"/>
    <path d="M3 5h18M5 5v14l7-4 7 4V5M12 5v10" fill="none" stroke="#e8bc5c" stroke-width="1.48"/>
  </g>
</svg>
"""


def run(cmd, cwd=None):
    print("+", " ".join(str(c) for c in cmd))
    subprocess.run(cmd, cwd=cwd, check=True)


def inject_mobile_tags(html: str) -> str:
    viewport_old = '<meta name="viewport" content="width=device-width,initial-scale=1">'
    viewport_new = '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
    if viewport_old in html:
        html = html.replace(viewport_old, viewport_new, 1)
    elif 'viewport-fit=cover' not in html:
        charset_tag = '<meta charset="utf-8">'
        if charset_tag in html:
            html = html.replace(charset_tag, charset_tag + viewport_new, 1)
        else:
            raise RuntimeError("Could not locate <meta charset> or viewport tag in Stagebook.html")

    head_end = html.find("</head>")
    if head_end < 0:
        raise RuntimeError("Could not locate </head> in Stagebook.html")
    head_inject = (
        '<link rel="manifest" href="./manifest.webmanifest">'
        '<meta name="theme-color" content="#1a1814">'
        '<meta name="apple-mobile-web-app-capable" content="yes">'
        '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">'
        '<link rel="apple-touch-icon" href="./icon-192.png">\n'
    )
    html = html[:head_end] + head_inject + html[head_end:]

    first_script = html.find("<script>")
    if first_script < 0:
        raise RuntimeError("Could not locate main Stagebook <script> tag in Stagebook.html")
    bridge_tag = '<script src="./mobile-bridge.js"></script>\n'
    html = html[:first_script] + bridge_tag + html[first_script:]
    return html


def build_icons(dest_dir: pathlib.Path):
    svg_path = dest_dir / "icon.svg"
    svg_path.write_text(ICON_SVG, encoding="utf-8")

    icon_192 = dest_dir / "icon-192.png"
    icon_512 = dest_dir / "icon-512.png"

    if sys.platform == "darwin" and shutil.which("swift") and shutil.which("sips"):
        with tempfile.TemporaryDirectory(prefix="stagebook-mobile-icon-") as tmp:
            tmp_path = pathlib.Path(tmp)
            script = tmp_path / "make_mobile_icon.swift"
            script.write_text(ICON_SWIFT, encoding="utf-8")
            master_png = tmp_path / "icon_1024.png"
            run(["swift", str(script), str(master_png)])
            run(["sips", "-z", "192", "192", str(master_png), "--out", str(icon_192)])
            run(["sips", "-z", "512", "512", str(master_png), "--out", str(icon_512)])
        return

    rsvg = shutil.which("rsvg-convert")
    if rsvg:
        run([rsvg, "-w", "192", "-h", "192", str(svg_path), "-o", str(icon_192)])
        run([rsvg, "-w", "512", "-h", "512", str(svg_path), "-o", str(icon_512)])
        return

    print("Note: swift/sips or rsvg-convert not found; wrote SVG fallback at", svg_path)


def main():
    parser = argparse.ArgumentParser(
        description="Stage Stagebook offline HTML, mobile bridge, manifest, and icons into mobile/www/."
    )
    parser.add_argument(
        "--skip-web-build",
        action="store_true",
        help="Reuse existing dist/Stagebook.html instead of running build.py.",
    )
    args = parser.parse_args()

    dist_html = ROOT / "dist" / "Stagebook.html"
    if not args.skip_web_build or not dist_html.exists():
        run([sys.executable, str(ROOT / "build.py")], cwd=ROOT)

    if not dist_html.exists():
        raise SystemExit(f"Missing {dist_html}. Run `python3 build.py` at the repository root first.")

    WWW_DIR.mkdir(parents=True, exist_ok=True)

    raw_html = dist_html.read_text(encoding="utf-8")
    staged_html = inject_mobile_tags(raw_html)
    (WWW_DIR / "index.html").write_text(staged_html, encoding="utf-8")

    shutil.copyfile(BRIDGE_DIR / "mobile-bridge.js", WWW_DIR / "mobile-bridge.js")
    shutil.copyfile(BRIDGE_DIR / "manifest.webmanifest", WWW_DIR / "manifest.webmanifest")
    build_icons(WWW_DIR)

    print(
        f"Staged Stagebook mobile web assets in {WWW_DIR} "
        f"({(WWW_DIR / 'index.html').stat().st_size:,} bytes)"
    )


if __name__ == "__main__":
    main()
