"""Gera os ícones nativos do launcher a partir da capivara (assets/).

- ic_launcher.webp / ic_launcher_round.webp (legado, mipmap): de assets/icon.png
- ic_launcher_foreground.png (adaptativo, drawable): de assets/adaptive-icon.png
Tamanhos seguem os que já estão no android/ (não muda densidade nenhuma).
Não toca no monocromático (v187 deixou o mono como estava).
"""
from PIL import Image
import os

ROOT = "/home/hatch/workspace/MyFinance"
RES = os.path.join(ROOT, "android/app/src/main/res")

DENSITIES = ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]
MIPMAP_SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
DRAWABLE_SIZES = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}


def gen(src_path, sizes, out_name, fmt, **save_kw):
    src = Image.open(src_path).convert("RGBA")
    for d in DENSITIES:
        size = sizes[d]
        img = src.resize((size, size), Image.LANCZOS)
        folder = "mipmap" if fmt == "webp" else "drawable"
        out = os.path.join(RES, f"{folder}-{d}", out_name)
        img.save(out, format=fmt.upper(), **save_kw)
        print(f"{out}  {size}x{size}  {os.path.getsize(out)} bytes")


# Legado: ícone redondo e normal usam a mesma imagem (como o prebuild faz).
gen(os.path.join(ROOT, "assets/icon.png"), MIPMAP_SIZES, "ic_launcher.webp", "webp", lossless=True)
gen(os.path.join(ROOT, "assets/icon.png"), MIPMAP_SIZES, "ic_launcher_round.webp", "webp", lossless=True)

# Adaptativo: foreground a partir do adaptive-icon.png (fundo verde até a borda).
gen(os.path.join(ROOT, "assets/adaptive-icon.png"), DRAWABLE_SIZES, "ic_launcher_foreground.png", "png")

print("OK")
