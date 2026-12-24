/**
 * Ícones do app — GERADO por tools/gerar-assets-leves.py, não editar à mão.
 * Mesmos componentes/props/fontName do @expo/vector-icons, mas só com os
 * glifos usados e as fontes subset em assets/fonts/ (a fonte cheia do
 * MaterialCommunityIcons sozinha tem 1,3 MB). Ícone novo: acrescente o
 * nome em USADOS no gerador e rode de novo — o typecheck acusa se faltar.
 */

import createIconSet from '@expo/vector-icons/build/createIconSet';

const ioniconsGlyphMap = {
  'bar-chart': 61807,
  'barcode-outline': 61814,
  'calendar-outline': 61910,
  'cash-outline': 61958,
  'chatbubble-ellipses-outline': 61971,
  'chevron-back': 61993,
  'eye-off-outline': 62184,
  'eye-outline': 62186,
  'finger-print-outline': 62216,
  'folder': 62245,
  'folder-outline': 62249,
  'home': 62338,
  'home-outline': 62339,
  'locate-outline': 62402,
  'refresh': 62740,
  'search': 62815,
  'search-outline': 62819,
  'swap-horizontal': 62896,
  'swap-horizontal-outline': 62897,
} as const;

export const Ionicons = createIconSet<keyof typeof ioniconsGlyphMap, 'ionicons'>(
  ioniconsGlyphMap,
  'ionicons',
  require('../../assets/fonts/Ionicons-subset.ttf'),
);

const materialCommunityIconsGlyphMap = {
  'bank': 983152,
  'basket-outline': 987521,
  'chart-pie': 983339,
  'credit-card-outline': 983451,
  'piggy-bank-outline': 988793,
  'tag-outline': 984316,
} as const;

export const MaterialCommunityIcons = createIconSet<keyof typeof materialCommunityIconsGlyphMap, 'material-community'>(
  materialCommunityIconsGlyphMap,
  'material-community',
  require('../../assets/fonts/MaterialCommunityIcons-subset.ttf'),
);

const featherGlyphMap = {
  'download': 61787,
  'info': 61831,
  'save': 61902,
  'settings': 61907,
} as const;

export const Feather = createIconSet<keyof typeof featherGlyphMap, 'feather'>(
  featherGlyphMap,
  'feather',
  require('../../assets/fonts/Feather-subset.ttf'),
);
