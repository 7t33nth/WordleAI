"""Generate PWA icons for the WordleAI product frontend.

This is a build-time utility, not part of the application runtime.  It only
needs Pillow, which is already present in the research environment for plots.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parents[1] / "public" / "icons"
SIZE = 1024


def _font(size: int) -> ImageFont.FreeTypeFont:
    candidates = [
        Path("C:/Windows/Fonts/arialbd.ttf"),
        Path("C:/Windows/Fonts/segoeuib.ttf"),
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
    ]
    for candidate in candidates:
        if candidate.exists():
            return ImageFont.truetype(str(candidate), size)
    return ImageFont.load_default()


def _rounded(draw: ImageDraw.ImageDraw, box, radius: int, fill) -> None:
    draw.rounded_rectangle(box, radius=radius, fill=fill)


def render() -> Image.Image:
    image = Image.new("RGBA", (SIZE, SIZE), (11, 18, 32, 255))
    draw = ImageDraw.Draw(image)

    # Soft vertical gradient backdrop.
    for y in range(SIZE):
        ratio = y / SIZE
        color = (
            int(15 + 10 * (1 - ratio)),
            int(70 + 40 * (1 - ratio)),
            int(75 + 45 * (1 - ratio)),
            255,
        )
        draw.line([(0, y), (SIZE, y)], fill=color)

    # Large W tile.
    tile = (212, 190, 812, 790)
    _rounded(draw, tile, 120, (11, 24, 38, 235))
    draw.text(
        (SIZE // 2, 470),
        "W",
        font=_font(430),
        fill=(245, 250, 249, 255),
        anchor="mm",
    )

    # Three status tiles: green, yellow, grey.
    colors = [(34, 197, 94), (234, 179, 8), (100, 116, 139)]
    start_x = 300
    for index, color in enumerate(colors):
        left = start_x + index * 160
        _rounded(draw, (left, 810, left + 120, 930), 28, (*color, 255))

    return image


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    base = render()
    base.resize((512, 512), Image.Resampling.LANCZOS).save(OUT / "icon-512.png")
    base.resize((192, 192), Image.Resampling.LANCZOS).save(OUT / "icon-192.png")

    # Maskable icon keeps the artwork inside the safe 80% zone.
    maskable = Image.new("RGBA", (SIZE, SIZE), (15, 70, 75, 255))
    inner = base.resize((int(SIZE * 0.78), int(SIZE * 0.78)), Image.Resampling.LANCZOS)
    maskable.paste(inner, ((SIZE - inner.width) // 2, (SIZE - inner.height) // 2), inner)
    maskable.resize((512, 512), Image.Resampling.LANCZOS).save(OUT / "maskable-512.png")

    base.resize((180, 180), Image.Resampling.LANCZOS).save(OUT / "apple-touch-icon.png")
    base.resize((32, 32), Image.Resampling.LANCZOS).save(OUT / "favicon-32.png")
    base.resize((16, 16), Image.Resampling.LANCZOS).save(OUT / "favicon-16.png")
    base.save(
        OUT / "favicon.ico",
        format="ICO",
        sizes=[(16, 16), (32, 32), (48, 48)],
    )
    print(f"Wrote icons to {OUT}")


if __name__ == "__main__":
    main()
