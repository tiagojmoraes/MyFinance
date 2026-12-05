/**
 * Group — card recolhível com cabeçalho próprio (v69, extraído de
 * app/ajustes.tsx na v111 para reutilizar nas telas de configuração).
 * Cabeçalho com seta, pictograma, título e resumo curto (some quando
 * expandido); o conteúdo vive num Card logo abaixo.
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Card } from './ui';
import { ICONS } from '../theme/icons';

export function Group({ icon, title, summary, children, defaultOpen = false }: {
  icon: string;
  title: string;
  /** Resumo curto mostrado no cabeçalho (some quando expandido). */
  summary?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <View className="mt-3">
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={`${open ? 'Recolher' : 'Expandir'} ${title}`}
        className="flex-row items-center gap-2 bg-white border border-slate-200 rounded-2xl px-3 py-3"
      >
        <Text className="text-sm font-bold text-emerald-700 w-4">{open ? ICONS.recolher : ICONS.expandir}</Text>
        <Text className="text-base">{icon}</Text>
        <View className="flex-1">
          <Text className="text-sm font-bold uppercase tracking-wide text-slate-800">{title}</Text>
          {!open && summary ? (
            <Text className="text-xs text-slate-500 mt-0.5" numberOfLines={1}>{summary}</Text>
          ) : null}
        </View>
      </Pressable>
      {open ? <Card className="gap-2 mt-1.5">{children}</Card> : null}
    </View>
  );
}
