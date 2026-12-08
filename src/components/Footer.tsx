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
import { View, Text, Pressable } from 'react-native';
import { router, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { theme } from '../theme';
import { ICONS } from '../theme/icons';

const TABS = [
  { icon: ICONS.inicio, label: 'Início', href: '/' },
  { icon: ICONS.fluxo, label: 'Fluxo', href: '/fluxo' },
  { icon: ICONS.cadastro, label: 'Cadastro', href: '/cadastro' },
  { icon: ICONS.ajustes, label: 'Ajustes', href: '/ajustes' },
] as const;

/** v195: href do botão central "+" (Novo Lançamento). */
const CENTER_HREF = '/lancamento';

export function Footer() {
  const pathname = usePathname() ?? '/';
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(insets.bottom, 8) + 4;
  // v195: o "+" central fica ativo quando a tela é o Novo Lançamento.
  const centerActive = pathname === CENTER_HREF || pathname.startsWith(`${CENTER_HREF}/`);
  return (
    <View
      className={`${theme.surface} border-t ${theme.border} flex-row items-stretch px-0.5 pt-1.5`}
      // v8: safe area inferior real (gesture navigation / notch)
      style={{ paddingBottom: bottomPad }}
    >
      {TABS.slice(0, 2).map((tab) => (
        <FooterTab key={tab.href} tab={tab} pathname={pathname} />
      ))}
      {/* v195: botão central "+" — círculo verde elevado que abre o Novo Lançamento. */}
      <Pressable
        onPress={() => {
          if (!centerActive) router.replace(CENTER_HREF);
        }}
        accessibilityRole="tab"
        accessibilityLabel="Novo lançamento"
        className="flex-1 items-center justify-center gap-0.5 py-1"
      >
        <View className="w-14 h-14 -mt-7 rounded-full bg-brand-600 items-center justify-center shadow">
          <Text className="text-white text-3xl font-bold leading-none pb-0.5">+</Text>
        </View>
        <Text
          className={`text-xs font-semibold ${centerActive ? 'text-brand-700' : 'text-slate-400'}`}
          numberOfLines={1}
        >
          Lançamento
        </Text>
      </Pressable>
      {TABS.slice(2).map((tab) => (
        <FooterTab key={tab.href} tab={tab} pathname={pathname} />
      ))}
    </View>
  );
}

function FooterTab({ tab, pathname }: {
  tab: { icon: string; label: string; href: string };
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
      <Text className={`text-xl leading-7 ${active ? 'opacity-100' : 'opacity-40'}`}>{tab.icon}</Text>
      <Text
        className={`text-xs font-semibold ${active ? 'text-brand-700' : 'text-slate-400'}`}
        numberOfLines={1}
      >
        {tab.label}
      </Text>
    </Pressable>
  );
}
