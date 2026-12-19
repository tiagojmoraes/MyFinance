/**
 * Footer — barra de navegação inferior (v7.1, safe area v8, Início v9).
 * Itens (v195 — redesign): Início · Fluxo · "+" (Novo Lançamento) · Cadastro · Ajustes.
 * O "+" central abre o Novo Lançamento; a aba Lançamento some daqui.
 * Renderizado pelo componente Screen em todas as telas.
 * v8: usa a safe area INFERIOR do aparelho (useSafeAreaInsets) — em celulares
 * com navegação por gestos/barra nativa do Android os botões nunca ficam
 * encavalados: o padding inferior se adapta sozinho.
 * v9: primeiro item "Início" navega direto para a Tela Inicial.
 */

import React from 'react';
import { View, Text, Pressable, Keyboard } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons, Feather } from '@expo/vector-icons';

/** v196 — abas com ícones de linha (esboço): casa, fluxo, pasta, ajustes.
 *  `icon` é o traço fino (inativo) e `iconActive` o cheio (ativo). */
type IonName = keyof typeof Ionicons.glyphMap;
type FeatherName = keyof typeof Feather.glyphMap;
type TabDef =
  | { label: string; href: string; set: 'ion'; icon: IonName; iconActive: IonName }
  | { label: string; href: string; set: 'feather'; icon: FeatherName; iconActive: FeatherName };

const TABS: TabDef[] = [
  { label: 'Início', href: '/', set: 'ion', icon: 'home-outline', iconActive: 'home' },
  { label: 'Fluxo', href: '/fluxo', set: 'ion', icon: 'swap-horizontal-outline', iconActive: 'swap-horizontal' },
  { label: 'Cadastro', href: '/cadastro', set: 'ion', icon: 'folder-outline', iconActive: 'folder' },
  { label: 'Ajustes', href: '/ajustes', set: 'feather', icon: 'sliders', iconActive: 'sliders' },
] as const;

/** v195: href do botão central "+" (Novo Lançamento). */
const CENTER_HREF = '/lancamento';

export function Footer() {
  const pathname = usePathname() ?? '/';
  const insets = useSafeAreaInsets();
  // Teclado aberto: rodapé sai de cena em vez de subir/descer com o pan da
  // janela (vibração ao abrir o Novo lançamento, que foca o valor). Volta
  // ao fechar o teclado. O Salvar da tela continua visível acima dele.
  const [keyboardOpen, setKeyboardOpen] = React.useState(false);
  React.useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  if (keyboardOpen) return null;
  const bottomPad = Math.max(insets.bottom, 8) + 4;
  // v195: o "+" central fica ativo quando a tela é o Novo Lançamento.
  const centerActive = pathname === CENTER_HREF || pathname.startsWith(`${CENTER_HREF}/`);
  // v196: barra FLUTUANTE em pílula (esboço) — branca, arredondada, com
  // margem nas laterais e embaixo, elevada sobre o fundo; não é mais a
  // barra reta grudada na borda.
  return (
    <View
      className="px-4 pt-1"
      // v8: safe area inferior real (gesture navigation / notch)
      style={{ paddingBottom: bottomPad }}
    >
      <View
        className="bg-surface rounded-full flex-row items-stretch px-1 pt-1.5 shadow"
        style={{ elevation: 6 }}
      >
        {TABS.slice(0, 2).map((tab) => (
          <FooterTab key={tab.href} tab={tab} pathname={pathname} />
        ))}
        {/* v195: botão central "+" — círculo amarelo elevado que abre o Novo Lançamento.
            v196: sem rótulo embaixo (esboço). */}
        <Pressable
          onPress={() => {
            if (!centerActive) router.replace(CENTER_HREF);
          }}
          accessibilityRole="tab"
          accessibilityLabel="Novo lançamento"
          className="flex-1 items-center justify-center py-1"
        >
          <View className="w-[66px] h-[66px] -mt-8 rounded-full bg-action-500 border-4 border-canvas items-center justify-center shadow">
            <Text className="text-action-950 text-3xl font-bold leading-none pb-0.5">+</Text>
          </View>
        </Pressable>
        {TABS.slice(2).map((tab) => (
          <FooterTab key={tab.href} tab={tab} pathname={pathname} />
        ))}
      </View>
    </View>
  );
}

function FooterTab({ tab, pathname }: {
  tab: TabDef;
  pathname: string;
}) {
  const active = pathname === tab.href || (tab.href !== '/' && pathname.startsWith(`${tab.href}/`));
  return (
    <Pressable
      onPress={() => {
        // v87 (BUG BAIXO): router.push empilhava telas a cada troca de
        // aba (o voltar do Android voltava de uma aba para a anterior).
        // Com replace, a pilha não cresce.
        if (!active) router.replace(tab.href);
      }}
      accessibilityRole="tab"
      accessibilityLabel={tab.label}
      className="flex-1 items-center justify-center gap-0.5 py-1"
    >
      <TabIcon tab={tab} active={active} />
      <Text
        className={`text-xs font-semibold ${active ? 'text-brand-700' : 'text-slate-500'}`}
        numberOfLines={1}
      >
        {tab.label}
      </Text>
    </Pressable>
  );
}

/** v196 — ícone de linha da aba (cheio quando ativa, traço fino quando não). */
function TabIcon({ tab, active }: { tab: TabDef; active: boolean }) {
  const color = active ? '#1D6545' : '#9FB0A5';
  if (tab.set === 'feather') {
    return <Feather name={tab.icon} size={22} color={color} />;
  }
  return <Ionicons name={active ? tab.iconActive : tab.icon} size={24} color={color} />;
}
