"""Recompose the original PBCS raster artwork into a rectangular site mark.

Every letter, symbol, flag stroke and map fragment comes from logo-pbcs.png.
The curved lettering is sampled along the emblem's rings to straighten it.
"""

from __future__ import annotations

from pathlib import Path
import base64
import io

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import binary_dilation, binary_opening, label, map_coordinates


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "assets/images/logo-pbcs.png"
OUTPUT = ROOT / "assets/images/logo-pbcs-rectangle.svg"
W, H = 1800, 680
RESAMPLE = Image.Resampling.LANCZOS


def polar_strip(source: np.ndarray, *, bottom: bool, half_angle: float,
                outer_radius: float, inner_radius: float) -> Image.Image:
    width, height = 1300, 145
    angle = np.linspace(-half_angle, half_angle, width)[None, :]
    radius = np.linspace(inner_radius, outer_radius, height)[:, None] if bottom else np.linspace(outer_radius, inner_radius, height)[:, None]
    x = 627 + radius * np.sin(angle)
    y = 627 + (1 if bottom else -1) * radius * np.cos(angle)
    yy = np.broadcast_to(y, (height, width))
    xx = np.broadcast_to(x, (height, width))
    rgb = np.stack([map_coordinates(source[:, :, c], [yy, xx], order=1, mode="nearest") for c in range(3)], axis=2)
    return Image.fromarray(rgb.clip(0, 255).astype(np.uint8))


def light_ink(crop: Image.Image, threshold: int = 44, full: int = 108) -> Image.Image:
    rgb = np.asarray(crop.convert("RGB"), dtype=np.float32)
    luminance = rgb @ np.array([.2126, .7152, .0722], dtype=np.float32)
    alpha = np.clip((luminance - threshold) / (full - threshold), 0, 1)
    return Image.fromarray(np.dstack((rgb.astype(np.uint8), (alpha * 255).astype(np.uint8))), "RGBA")


def large_bright_components(crop: Image.Image, threshold: int, min_area: int) -> Image.Image:
    rgb = np.asarray(crop.convert("RGB"), dtype=np.uint8)
    luminosity = rgb @ np.array([.2126, .7152, .0722])
    labels, count = label(binary_opening(luminosity > threshold, structure=np.ones((2, 2))))
    sizes = np.bincount(labels.ravel())
    keep = (labels > 0) & (sizes[labels] > min_area)
    alpha = binary_dilation(keep, iterations=2).astype(np.uint8) * 255
    alpha = np.asarray(Image.fromarray(alpha).filter(ImageFilter.GaussianBlur(.9)))
    return Image.fromarray(np.dstack((rgb, alpha)), "RGBA")


def paste_scaled(canvas: Image.Image, layer: Image.Image, box: tuple[int, int, int, int]) -> None:
    resized = layer.resize((box[2] - box[0], box[3] - box[1]), RESAMPLE)
    canvas.alpha_composite(resized, box[:2])


def main() -> None:
    source_image = Image.open(SOURCE).convert("RGB")
    pixels = np.asarray(source_image).astype(np.float32)

    # Dark patterned metal from the actual outer corners, with an expanded map.
    # A small corner patch is outside the metal disc. Larger patches would
    # accidentally repeat pieces of the old circular frame and its lettering.
    tile_size = 140
    corner = source_image.crop((0, 0, tile_size, tile_size))
    base = Image.new("RGB", (W, H), "#111719")
    for x in range(0, W, tile_size):
        for y in range(0, H, tile_size):
            tile = corner.transpose(Image.Transpose.FLIP_LEFT_RIGHT if (x // tile_size + y // tile_size) % 2 else Image.Transpose.FLIP_TOP_BOTTOM)
            base.paste(tile, (x, y))
    base = Image.blend(base, Image.new("RGB", (W, H), "#101416"), .38).convert("RGBA")

    # Mask the map to the inner globe. The silver ring and its curved lettering
    # must never leak into the widened background.
    map_x0, map_y0, map_x1, map_y1 = 170, 182, 1084, 702
    map_pixels = np.asarray(source_image.crop((map_x0, map_y0, map_x1, map_y1))).copy()
    # The source globe has a star in its centre. Fill only that hidden region
    # from the real map's neighbouring pixels before widening the globe.
    for y in range(80, map_pixels.shape[0]):
        left, right = map_pixels[y, 214].astype(float), map_pixels[y, 700].astype(float)
        t = np.linspace(0, 1, 487)[:, None]
        map_pixels[y, 214:701] = (left * (1 - t) + right * t).astype(np.uint8)
    map_layer = Image.fromarray(map_pixels).resize((W - 56, 505), RESAMPLE).convert("RGBA")
    yy, xx = np.mgrid[map_y0:map_y1, map_x0:map_x1]
    radius = np.hypot(xx - 627, yy - 627)
    globe_alpha = (np.clip((415 - radius) / 18, 0, 1) * 94).astype(np.uint8)
    map_layer.putalpha(Image.fromarray(globe_alpha).resize(map_layer.size, RESAMPLE))
    base.alpha_composite(map_layer, (28, 125))
    canvas = base

    # Straighten the two original silver text arcs, keeping their own highlights.
    top = polar_strip(pixels, bottom=False, half_angle=1.30, outer_radius=562, inner_radius=468)
    top = light_ink(top.crop((14, 14, 1285, 134)), 96, 164)
    paste_scaled(canvas, top, (115, 24, 1685, 161))

    bottom = polar_strip(pixels, bottom=True, half_angle=1.17, outer_radius=565, inner_radius=476)
    bottom = light_ink(bottom.crop((54, 7, 1245, 113)), 115, 182)
    paste_scaled(canvas, bottom, (260, 568, 1540, 652))

    # Use the exact source pixels for the medical symbol and its crimson stain.
    symbol = source_image.crop((390, 266, 865, 697)).convert("RGBA")
    mask = Image.new("L", symbol.size, 0)
    draw = ImageDraw.Draw(mask)
    points = [(170, 5), (300, 5), (300, 110), (384, 67), (467, 165),
              (367, 221), (467, 280), (383, 395), (300, 335), (300, 424),
              (170, 424), (170, 335), (89, 395), (7, 280), (103, 221),
              (7, 165), (88, 67), (170, 110)]
    draw.polygon(points, fill=255)
    symbol.putalpha(mask.filter(ImageFilter.GaussianBlur(2)))
    paste_scaled(canvas, symbol, (145, 177, 530, 526))

    # The bevel and brushed steel of PBCS are copied, not retyped.
    letters = large_bright_components(source_image.crop((268, 690, 992, 880)), 102, 3000)
    shadow = Image.new("RGBA", letters.size, (0, 0, 0, 0))
    shadow.putalpha(letters.getchannel("A").filter(ImageFilter.GaussianBlur(8)))
    paste_scaled(canvas, shadow, (610, 245, 1630, 484))
    paste_scaled(canvas, letters, (604, 232, 1624, 471))

    # Original crimson rule and brush-stroke flag, cut from the same artwork.
    rule = source_image.crop((305, 885, 938, 906)).convert("RGBA")
    paste_scaled(canvas, rule, (655, 472, 1575, 493))
    flag_crop = source_image.crop((392, 916, 866, 1055))
    rgb = np.asarray(flag_crop, dtype=np.float32)
    lum = rgb @ np.array([.2126, .7152, .0722], dtype=np.float32)
    red = (rgb[:, :, 0] > 80) & (rgb[:, :, 0] > rgb[:, :, 1] * 1.7) & (rgb[:, :, 0] > rgb[:, :, 2] * 1.35)
    labels, _ = label(binary_opening(lum > 125, structure=np.ones((2, 2))))
    sizes = np.bincount(labels.ravel())
    white = (labels > 0) & (sizes[labels] > 5000)
    shape = binary_dilation(white | red, iterations=1)
    alpha = np.asarray(Image.fromarray((shape * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(.9)))
    flag = Image.fromarray(np.dstack((rgb.astype(np.uint8), alpha)), "RGBA")
    paste_scaled(canvas, flag, (830, 495, 1430, 570))

    # Metal face uses the source rim's own brushed pixels, with restrained edges.
    top_rim = source_image.crop((461, 18, 793, 53)).resize((W - 28, 18), RESAMPLE).convert("RGBA")
    bottom_rim = top_rim.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    canvas.alpha_composite(top_rim, (14, 4))
    canvas.alpha_composite(bottom_rim, (14, H - 22))
    side = source_image.crop((20, 457, 54, 795)).resize((18, H - 36), RESAMPLE).convert("RGBA")
    canvas.alpha_composite(side, (3, 18))
    canvas.alpha_composite(side.transpose(Image.Transpose.FLIP_LEFT_RIGHT), (W - 21, 18))
    edge = ImageDraw.Draw(canvas)
    edge.rectangle((22, 23, W - 23, H - 24), outline=(169, 178, 179, 110), width=2)
    edge.rectangle((27, 28, W - 28, H - 29), outline=(5, 9, 10, 190), width=3)
    edge.rectangle((65, 213, 78, 457), fill=(157, 2, 22, 255))
    edge.rectangle((W - 78, 213, W - 65, 457), fill=(157, 2, 22, 255))

    finished = canvas.convert("RGB")
    encoded = io.BytesIO()
    finished.save(encoded, format="WEBP", quality=96, method=6)
    payload = base64.b64encode(encoded.getvalue()).decode("ascii")
    OUTPUT.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="680" '
        'viewBox="0 0 1800 680" role="img" aria-labelledby="logo-title logo-desc">'
        '<title id="logo-title">PBCS — Polish Bleed Control System</title>'
        '<desc id="logo-desc">Rectangular composition of the original metallic emblem, '
        'with its world map, medical symbol, Polish flag and straightened original lettering.</desc>'
        f'<image width="1800" height="680" href="data:image/webp;base64,{payload}"/>'
        '</svg>\n', encoding="utf-8"
    )
    print(OUTPUT, len(payload))


if __name__ == "__main__":
    main()
