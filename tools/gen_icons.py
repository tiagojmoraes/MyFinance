"""Gera os ícones do app (carteira + moedas, verde MyFinance).

Saídas:
  assets/icon.png                 1024 — ícone completo (fundo em degradê)
  assets/adaptive-icon.png        1024 — primeiro plano do ícone adaptativo (transparente)
  assets/adaptive-icon-mono.png   1024 — silhueta para ícone temático (Android 13+)
  android/app/src/main/res/...    mipmap/drawable em todas as densidades + anydpi-v26
Uso: python3 tools/gen_icons.py   (requer Pillow)
"""
from PIL import Image, ImageDraw, ImageFont
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SS = 4                       # supersampling
W = 1024 * SS
GREEN_TOP, GREEN_BOT = (5, 150, 105), (3, 108, 80)   # #059669 -> #036c50
MINT = (167, 243, 208)
PALE = (223, 244, 232)
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'


def gradient(size):
    img = Image.new('RGB', (size, size))
    px = ImageDraw.Draw(img)
    for y in range(size):
        t = y / (size - 1)
        px.line([(0, y), (size, y)], fill=tuple(int(GREEN_TOP[i] + (GREEN_BOT[i] - GREEN_TOP[i]) * t) for i in range(3)))
    return img


def mark(scale, mono=False):
    """Carteira + 3 moedas, centralizadas (coordenadas do splash 1024, caixa 192..832 x 184..712)."""
    layer = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    cx, cy = 512, 448                      # centro da caixa do desenho

    def P(x, y):
        return ((512 + (x - cx) * scale) * SS, (512 + (y - cy) * scale) * SS)

    def rr(x0, y0, x1, y1, r, fill):
        a, b = P(x0, y0), P(x1, y1)
        d.rounded_rectangle([a, b], radius=r * scale * SS, fill=fill)

    white = (255, 255, 255, 255)
    if mono:
        # corpo branco com o "visor" e o fecho recortados (transparentes)
        rr(192, 392, 832, 712, 56, white)
        for box, r in (((240, 488, 785, 665), 36), ((600, 508, 737, 597), 28)):
            a, b = P(box[0], box[1]), P(box[2], box[3])
            hole = Image.new('L', (W, W), 0)
            ImageDraw.Draw(hole).rounded_rectangle([a, b], radius=r * scale * SS, fill=255)
            layer.paste((0, 0, 0, 0), mask=hole)
            d = ImageDraw.Draw(layer)
        # moedas: disco branco com "$" recortado
        for (x, y, r, fs) in ((360, 320, 64, 70), (512, 260, 76, 88), (664, 320, 64, 70)):
            c = P(x, y)
            rad = r * scale * SS
            d.ellipse([c[0] - rad, c[1] - rad, c[0] + rad, c[1] + rad], fill=white)
            hole = Image.new('L', (W, W), 0)
            f = ImageFont.truetype(FONT, int(fs * scale * SS))
            ImageDraw.Draw(hole).text(c, '$', font=f, fill=255, anchor='mm')
            layer.paste((0, 0, 0, 0), mask=hole)
            d = ImageDraw.Draw(layer)
        return layer

    rr(192, 392, 832, 712, 56, white)
    rr(240, 488, 785, 665, 36, PALE + (255,))
    rr(600, 508, 737, 597, 28, GREEN_TOP + (255,))
    for (x, y, r, fs) in ((360, 320, 64, 70), (512, 260, 76, 88), (664, 320, 64, 70)):
        c = P(x, y)
        rad = (r + 8) * scale * SS
        d.ellipse([c[0] - rad, c[1] - rad, c[0] + rad, c[1] + rad], fill=MINT + (255,))
        rad = r * scale * SS
        d.ellipse([c[0] - rad, c[1] - rad, c[0] + rad, c[1] + rad], fill=white)
        f = ImageFont.truetype(FONT, int(fs * scale * SS))
        d.text(c, '$', font=f, fill=GREEN_TOP + (255,), anchor='mm')
    return layer


def down(img, size):
    return img.resize((size, size), Image.LANCZOS)


def save(img, path, fmt=None, **kw):
    full = os.path.join(ROOT, path)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    img.save(full, fmt, **kw)


# ---- imagens-mestre --------------------------------------------------------
full = gradient(W).convert('RGBA')
full.alpha_composite(mark(1.12))                       # ocupa ~70% da largura
fg = mark(1.0)                                         # 640px de 1024 — dentro da zona segura (676px)
mono = mark(1.0, mono=True)

save(down(full, 1024).convert('RGB'), 'assets/icon.png')
save(down(fg, 1024), 'assets/adaptive-icon.png')
save(down(mono, 1024), 'assets/adaptive-icon-mono.png')

# ---- recursos nativos do Android (projeto commitado) ------------------------
RES = 'android/app/src/main/res'
LEGACY = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
ADAPT = {'mdpi': 108, 'hdpi': 162, 'xhdpi': 216, 'xxhdpi': 324, 'xxxhdpi': 432}

for dens, px in LEGACY.items():
    sq = down(full, px)
    save(sq.convert('RGB'), f'{RES}/mipmap-{dens}/ic_launcher.webp', 'WEBP', quality=95)
    mask = Image.new('L', (px * 4, px * 4), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, px * 4 - 1, px * 4 - 1], fill=255)
    rnd = sq.copy()
    rnd.putalpha(mask.resize((px, px), Image.LANCZOS))
    save(rnd, f'{RES}/mipmap-{dens}/ic_launcher_round.webp', 'WEBP', quality=95)
for dens, px in ADAPT.items():
    save(down(fg, px), f'{RES}/drawable-{dens}/ic_launcher_foreground.png')
    save(down(mono, px), f'{RES}/drawable-{dens}/ic_launcher_monochrome.png')

adaptive_xml = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@color/iconBackground"/>
  <foreground android:drawable="@drawable/ic_launcher_foreground"/>
  <monochrome android:drawable="@drawable/ic_launcher_monochrome"/>
</adaptive-icon>
'''
for name in ('ic_launcher', 'ic_launcher_round'):
    p = os.path.join(ROOT, f'{RES}/mipmap-anydpi-v26/{name}.xml')
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w', encoding='utf-8').write(adaptive_xml)
print('ok')
