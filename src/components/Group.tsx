/**
 * Group — card recolhível no layout novo (2026-12-31, aprovado por
 * Tiago no print dos Bancos): card branco único, ícone desenhado no
 * quadradinho bege, título sem caixa alta, resumo slim sempre visível
 * e selo verde-escuro com a quantidade no lugar da flechinha — mesmo
 * desenho do Group local de Ajustes, com a quantidade no selo.
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';

export function Group({ icon, title, summary, count, pill, bodyGap = true, children, defaultOpen = false }: {
  icon: React.ReactNode;
  title: string;
  /** Resumo curto no cabeçalho, visível aberto ou recolhido. */
  summary?: string;
  /** Quantidade no selo verde-escuro à direita (sem número, sem selo). */
  count?: number;
  /** Quantidade/versão na pílula areia à direita (Ajustes). */
  pill?: string;
  /** Corpo com respiro entre filhos (Ajustes usa divisórias próprias). */
  bodyGap?: boolean;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <View
      className="mt-3 bg-white border rounded-[18px] overflow-hidden"
      style={{ borderColor: '#E7E0CF' }}
    >
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} ${title}`}
        accessibilityState={{ expanded: open }}
        className="flex-row items-center gap-[11px] px-[14px] py-[13px] active:opacity-70"
      >
        <View
          className="w-10 h-10 rounded-[13px] items-center justify-center"
          style={{ backgroundColor: '#F7ECD4' }}
        >
          {icon}
        </View>
        <View className="flex-1 min-w-0">
          <Text className="text-[15px] font-bold text-slate-900">{title}</Text>
          {summary ? (
            <Text className="text-xs font-semibold text-slate-500 mt-px" numberOfLines={1}>{summary}</Text>
          ) : null}
        </View>
        {pill ? (
          <View className="rounded-full px-[9px] py-1" style={{ backgroundColor: '#F7ECD4' }}>
            <Text className="text-[11.5px] font-extrabold" style={{ color: '#92600A' }}>{pill}</Text>
          </View>
        ) : count != null && count > 0 ? (
          <View className="rounded-full min-w-[26px] h-[26px] px-[7px] items-center justify-center bg-[#064E3B]">
            <Text className="text-[12.5px] font-extrabold text-white">{count}</Text>
          </View>
        ) : null}
      </Pressable>
      {open ? (
        <View
          className={`px-[14px] pb-[13px] border-t ${bodyGap ? 'gap-2' : ''}`}
          style={{ borderColor: '#EEF2F6' }}
        >
          {children}
        </View>
      ) : null}
    </View>
  );
}
