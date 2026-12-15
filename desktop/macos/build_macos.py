#!/usr/bin/env python3
"""Build a self-contained native macOS Stagebook.app (Swift + WKWebView) and DMG."""
import argparse
import pathlib
import platform
import plistlib
import shutil
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
BUILD_DIR = HERE / "build"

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

// macOS squircle tile background (Hamilton ink)
let inset: CGFloat = 72
let rect = CGRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
let radius: CGFloat = 200
let bgPath = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
bgPath.addClip()

let gradColors = [
    NSColor(calibratedRed: 0.165, green: 0.149, blue: 0.118, alpha: 1.0).cgColor,
    NSColor(calibratedRed: 0.086, green: 0.078, blue: 0.063, alpha: 1.0).cgColor
] as CFArray
let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: gradColors, locations: [0.0, 1.0])!
cg.drawLinearGradient(grad, start: CGPoint(x: size/2, y: size - inset), end: CGPoint(x: size/2, y: inset), options: [])

// Subtle inner gold hairline border
let borderPath = NSBezierPath(roundedRect: rect.insetBy(dx: 10, dy: 10), xRadius: radius - 10, yRadius: radius - 10)
NSColor(calibratedRed: 0.91, green: 0.737, blue: 0.361, alpha: 0.34).setStroke()
borderPath.lineWidth = 10
borderPath.stroke()

// Stagebook proscenium / curtain mark (matches src/index.html SVG mark)
// Original viewBox 0..24, flipped Y for Cocoa bottom-up coordinates
func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
    let scale: CGFloat = 26.5
    let ox: CGFloat = (size - 24 * scale) / 2
    let oy: CGFloat = (size - 24 * scale) / 2
    return CGPoint(x: ox + x * scale, y: oy + (24 - y) * scale)
}

let gold = NSColor(calibratedRed: 0.91, green: 0.737, blue: 0.361, alpha: 1.0)
let softFill = NSColor(calibratedRed: 0.91, green: 0.737, blue: 0.361, alpha: 0.12)

// Subtle warm stage fill inside curtain arch
let fillPath = NSBezierPath()
fillPath.move(to: pt(5, 5))
fillPath.line(to: pt(19, 5))
fillPath.line(to: pt(19, 19))
fillPath.line(to: pt(12, 15))
fillPath.line(to: pt(5, 19))
fillPath.close()
softFill.setFill()
fillPath.fill()

// Stroke proscenium bar, curtain outline, and center divider
let mark = NSBezierPath()
mark.lineCapStyle = .round
mark.lineJoinStyle = .round
mark.lineWidth = 38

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


def run(cmd, cwd=None):
    print("+", " ".join(str(c) for c in cmd))
    subprocess.run(cmd, cwd=cwd, check=True)


def build_icns(dest_icns: pathlib.Path):
    with tempfile.TemporaryDirectory(prefix="stagebook-icon-") as tmp:
        tmp_path = pathlib.Path(tmp)
        script = tmp_path / "make_icon.swift"
        script.write_text(ICON_SWIFT, encoding="utf-8")
        master_png = tmp_path / "icon_1024.png"
        run(["swift", str(script), str(master_png)])

        iconset = tmp_path / "AppIcon.iconset"
        iconset.mkdir()
        sizes = [
            (16, "icon_16x16.png"),
            (32, "icon_16x16@2x.png"),
            (32, "icon_32x32.png"),
            (64, "icon_32x32@2x.png"),
            (128, "icon_128x128.png"),
            (256, "icon_128x128@2x.png"),
            (256, "icon_256x256.png"),
            (512, "icon_256x256@2x.png"),
            (512, "icon_512x512.png"),
            (1024, "icon_512x512@2x.png"),
        ]
        for px, filename in sizes:
            run(["sips", "-z", str(px), str(px), str(master_png), "--out", str(iconset / filename)])
        run(["iconutil", "-c", "icns", str(iconset), "-o", str(dest_icns)])


def main():
    parser = argparse.ArgumentParser(description="Build native macOS Stagebook.app and optional DMG.")
    parser.add_argument("--no-dmg", action="store_true", help="Skip creating the .dmg disk image.")
    parser.add_argument("--skip-web-build", action="store_true", help="Reuse existing dist/Stagebook.html.")
    parser.add_argument("--smoke-test", action="store_true", help="Run automated smoke test on the built .app.")
    args = parser.parse_args()

    if sys.platform != "darwin":
        raise SystemExit("Native macOS build must run on macOS.")

    version = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
    arch = platform.machine()

    if not args.skip_web_build or not (ROOT / "dist" / "Stagebook.html").exists():
        run([sys.executable, str(ROOT / "build.py")], cwd=ROOT)

    BUILD_DIR.mkdir(parents=True, exist_ok=True)
    app_dir = BUILD_DIR / "Stagebook.app"
    if app_dir.exists():
        shutil.rmtree(app_dir)

    contents = app_dir / "Contents"
    macos_dir = contents / "MacOS"
    resources_dir = contents / "Resources"
    macos_dir.mkdir(parents=True)
    resources_dir.mkdir(parents=True)

    # Compile Swift host binary
    binary = macos_dir / "Stagebook"
    run([
        "swiftc",
        "-O",
        "-target", f"{arch}-apple-macos12.0",
        "-framework", "Cocoa",
        "-framework", "WebKit",
        "-framework", "UniformTypeIdentifiers",
        "-framework", "Network",
        str(HERE / "StagebookMac.swift"),
        "-o", str(binary),
    ])

    # Bundle offline HTML, license, and icon
    shutil.copyfile(ROOT / "dist" / "Stagebook.html", resources_dir / "Stagebook.html")
    shutil.copyfile(ROOT / "LICENSE", resources_dir / "LICENSE")
    build_icns(resources_dir / "AppIcon.icns")

    # Write Info.plist
    info = {
        "CFBundleDevelopmentRegion": "en",
        "CFBundleDisplayName": "Stagebook",
        "CFBundleExecutable": "Stagebook",
        "CFBundleIconFile": "AppIcon",
        "CFBundleIdentifier": "io.github.yichenlu0119.stagebook",
        "CFBundleInfoDictionaryVersion": "6.0",
        "CFBundleName": "Stagebook",
        "CFBundlePackageType": "APPL",
        "CFBundleShortVersionString": version,
        "CFBundleVersion": version,
        "LSApplicationCategoryType": "public.app-category.productivity",
        "LSMinimumSystemVersion": "12.0",
        "NSHighResolutionCapable": True,
        "NSLocalNetworkUsageDescription": "Stagebook uses the local Wi-Fi network to host a rehearsal room and sync blocking, lyrics, and audio directly with cast and crew devices.",
        "NSMicrophoneUsageDescription": "Stagebook uses the microphone only when you record a local singing self-check take in Singing Practice; recordings stay in memory and are never uploaded.",
        "NSHumanReadableCopyright": "Stagebook — GPL-3.0-only",
        "CFBundleDocumentTypes": [
            {
                "CFBundleTypeName": "Stagebook Production Package",
                "CFBundleTypeRole": "Editor",
                "LSHandlerRank": "Alternate",
                "LSItemContentTypes": ["public.zip-archive", "public.folder"],
            }
        ],
    }
    with (contents / "Info.plist").open("wb") as f:
        plistlib.dump(info, f)

    # Ad-hoc sign so macOS executes cleanly locally
    run(["codesign", "--force", "--deep", "--sign", "-", str(app_dir)])
    print(f"Built native macOS app: {app_dir}")

    if args.smoke_test:
        run([str(binary), "--smoke-test"])

    if not args.no_dmg:
        dmg_path = BUILD_DIR / f"Stagebook-v{version}-macOS-{arch}.dmg"
        if dmg_path.exists():
            dmg_path.unlink()
        with tempfile.TemporaryDirectory(prefix="stagebook-dmg-") as stage:
            stage_path = pathlib.Path(stage)
            shutil.copytree(app_dir, stage_path / "Stagebook.app", symlinks=True)
            (stage_path / "Applications").symlink_to("/Applications")
            run([
                "hdiutil", "create",
                "-volname", f"Stagebook {version}",
                "-srcfolder", str(stage_path),
                "-ov",
                "-format", "UDZO",
                str(dmg_path),
            ])
        print(f"Built macOS DMG: {dmg_path}")


if __name__ == "__main__":
    main()
