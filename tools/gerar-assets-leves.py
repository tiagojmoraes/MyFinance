#!/usr/bin/env python3
"""Gera os assets leves do MyFinance (item 4 de desempenho).

FONTE ÚNICA dos ícones usados: a lista `USADOS` abaixo. Dela saem, juntos:
  - assets/fonts/<Família>-subset.ttf   (só os glifos usados, name/licença intactos)
  - src/components/icons.tsx            (glyphMaps enxutos, mesmos fontName/props)
  - assets/capivara.webp                (704×704, qualidade 90, a partir de icon.png)

Ícone novo no app: acrescente o nome em USADOS e rode de novo. Se faltar,
o typecheck acusa — o `name` de cada componente só aceita os nomes da lista
(inclusive os dinâmicos: abas do Footer, olho da Visão Geral, pictogramas
do Resumo no Fluxo). assets/icon.png NÃO é tocado (ícone do app/splash).

Uso: python3 tools/gerar-assets-leves.py
Requer fontTools e Pillow na máquina (ferramenta local, não é dependência do app).
"""

import io
import json
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VENDOR = os.path.join(
    ROOT, "node_modules/@expo/vector-icons/build/vendor/react-native-vector-icons"
)

# Família -> (fontName do @expo/vector-icons, nomes usados no app)
# Varredura: todos os `name="..."` literais + dinâmicos (Footer TABS,
# index eye/eye-off, fluxo locate/calendar/cash-outline).
USADOS = {
    "Ionicons": ("ionicons", (
        "bar-chart",
        "barcode-outline",
        "calendar-outline",
        "cash-outline",
        "chatbubble-ellipses-outline",
        "chevron-back",
        "eye-off-outline",
        "eye-outline",
        "finger-print-outline",
        "folder",
        "folder-outline",
        "home",
        "home-outline",
        "locate-outline",
        "refresh",
        "search",
        "search-outline",
        "swap-horizontal",
        "swap-horizontal-outline",
    )),
    "MaterialCommunityIcons": ("material-community", (
        "bank",
        "basket-outline",
        "chart-pie",
        "credit-card-outline",
        "piggy-bank-outline",
        "tag-outline",
    )),
    "Feather": ("feather", (
        "download",
        "info",
        "save",
        "settings",
    )),
}


def caminho(*partes):
    return os.path.join(ROOT, *partes)


def registros_name(fonte):
    return [
        (r.nameID, r.platformID, r.platEncID, r.langID, r.string)
        for r in fonte["name"].names
    ]


def contorno(fonte, glifo):
    coords, fim_contornos, flags = fonte["glyf"][glifo].getCoordinates(fonte["glyf"])
    programa = getattr(fonte["glyf"][glifo], "program", None)
    bytecode = bytes(programa.bytecode) if programa is not None else None
    return (list(coords), list(fim_contornos), list(flags), bytecode)


def gerar_fonte(familia, nomes):
    """Subset da TTF original só com `nomes`; prova cmap/contorno/avanço/name."""
    origem = os.path.join(VENDOR, "Fonts", f"{familia}.ttf")
    with open(os.path.join(VENDOR, "glyphmaps", f"{familia}.json"), encoding="utf-8") as f:
        glyph_map = json.load(f)
    faltando = [n for n in nomes if n not in glyph_map]
    if faltando:
        sys.exit(f"{familia}: nome(s) fora do glyphMap original: {faltando}")
    codepoints = [glyph_map[n] for n in nomes]

    opcoes = subset.Options()
    opcoes.name_IDs = ["*"]        # name inteiro: família, copyright, licença (IDs 0/10/13/14…)
    opcoes.name_legacy = True
    opcoes.name_languages = ["*"]
    opcoes.glyph_names = True      # post format 2: nomes dos glifos preservados
    opcoes.notdef_outline = True
    opcoes.recommended_glyphs = False  # nada além dos usados (nem espaço)
    opcoes.hinting = True          # instruções de hinting dos glifos ficam
    opcoes.layout_features = ["*"]

    fonte = subset.load_font(origem, opcoes)
    cortador = subset.Subsetter(opcoes)
    cortador.populate(unicodes=codepoints)
    cortador.subset(fonte)

    destino = caminho("assets", "fonts", f"{familia}-subset.ttf")
    os.makedirs(os.path.dirname(destino), exist_ok=True)
    buffer = io.BytesIO()
    fonte.save(buffer)
    dados = buffer.getvalue()
    with open(destino, "wb") as f:
        f.write(dados)

    # ---- prova: subset × original, glifo a glifo ----
    original = TTFont(origem)
    nova = TTFont(io.BytesIO(dados))
    cmap_orig, cmap_nova = original.getBestCmap(), nova.getBestCmap()
    assert set(cmap_nova) == set(codepoints), f"{familia}: cmap divergiu dos usados"
    assert registros_name(nova) == registros_name(original), f"{familia}: tabela name mudou"
    assert nova["head"].unitsPerEm == original["head"].unitsPerEm
    for campo in ("ascent", "descent", "lineGap"):
        assert getattr(nova["hhea"], campo) == getattr(original["hhea"], campo), campo
    for nome, cp in zip(nomes, codepoints):
        glifo_orig, glifo_novo = cmap_orig[cp], cmap_nova[cp]
        assert glifo_novo == glifo_orig, f"{familia}/{nome}: glifo {glifo_orig} -> {glifo_novo}"
        assert nova["hmtx"][glifo_novo] == original["hmtx"][glifo_orig], \
            f"{familia}/{nome}: avanço/lsb mudou"
        assert contorno(nova, glifo_novo) == contorno(original, glifo_orig), \
            f"{familia}/{nome}: contorno mudou"
    print(f"{familia}: {len(nomes)} ícones, {os.path.getsize(origem)} -> {len(dados)} bytes"
          f"  (cmap/contorno/avanço/name idênticos)")
    return {nome: glyph_map[nome] for nome in nomes}


def gerar_icons_tsx(mapas):
    linhas = [
        "/**",
        " * Ícones do app — GERADO por tools/gerar-assets-leves.py, não editar à mão.",
        " * Mesmos componentes/props/fontName do @expo/vector-icons, mas só com os",
        " * glifos usados e as fontes subset em assets/fonts/ (a fonte cheia do",
        " * MaterialCommunityIcons sozinha tem 1,3 MB). Ícone novo: acrescente o",
        " * nome em USADOS no gerador e rode de novo — o typecheck acusa se faltar.",
        " */",
        "",
        "import createIconSet from '@expo/vector-icons/build/createIconSet';",
        "",
    ]
    for familia, (font_name, _nomes) in USADOS.items():
        var = familia[0].lower() + familia[1:] + "GlyphMap"
        linhas.append(f"const {var} = {{")
        for nome in sorted(mapas[familia]):
            linhas.append(f"  '{nome}': {mapas[familia][nome]},")
        linhas += [
            "} as const;",
            "",
            f"export const {familia} = createIconSet<keyof typeof {var}, '{font_name}'>(",
            f"  {var},",
            f"  '{font_name}',",
            f"  require('../../assets/fonts/{familia}-subset.ttf'),",
            ");",
            "",
        ]
    destino = caminho("src", "components", "icons.tsx")
    with open(destino, "w", encoding="utf-8") as f:
        f.write("\n".join(linhas))
    total = sum(len(m) for m in mapas.values())
    print(f"src/components/icons.tsx: {total} entradas de glyphMap,"
          f" {os.path.getsize(destino)} bytes")


def gerar_capivara():
    """Capivara da abertura: 176pt na tela -> 704px cobre @4x. icon.png intacto."""
    origem = caminho("assets", "icon.png")
    destino = caminho("assets", "capivara.webp")
    with Image.open(origem) as img:
        img.convert("RGB").resize((704, 704), Image.LANCZOS).save(
            destino, "WEBP", quality=90, method=6
        )
    with Image.open(destino) as img:
        assert img.size == (704, 704) and img.format == "WEBP"
    print(f"capivara.webp: 704x704 q90, {os.path.getsize(origem)} (icon.png)"
          f" -> {os.path.getsize(destino)} bytes")


def main():
    mapas = {familia: gerar_fonte(familia, nomes) for familia, (_fn, nomes) in USADOS.items()}
    gerar_icons_tsx(mapas)
    gerar_capivara()


if __name__ == "__main__":
    main()
