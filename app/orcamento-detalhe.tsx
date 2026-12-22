import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card } from '../src/components/ui';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { ymdToBr } from '../src/lib/dates';

type Item = { name: string; date: string; cents: number; categoryName: string; qty: number; unit: string };

/** Quantidade + unidade da nota: medida (kg/g/l/ml) aparece sempre — 0,470 kg
 *  é informação; unidade/embalagem só quando difere de 1, como antes. */
function qtyLabel(it: Item): string {
  const measured = it.unit === 'kg' || it.unit === 'g' || it.unit === 'l' || it.unit === 'ml';
  if (!(it.qty > 0) || (!measured && it.qty === 1)) return '';
  const qty = Number.isInteger(it.qty) ? String(it.qty) : it.qty.toFixed(3).replace('.', ',');
  return ` · ${qty} ${it.unit}`;
}

export default function OrcamentoDetalheScreen() {
  const services = useServices();
  const params = useLocalSearchParams<{ categoryId: string; month: string; title: string }>();
  const [items, setItems] = React.useState<Item[]>([]);
  const [sort, setSort] = React.useState<{ by: 'date' | 'value'; dir: 1 | -1 }>({ by: 'date', dir: 1 });
  const load = React.useCallback(async () => {
    setItems(await services.budgets.listBudgetItems(params.categoryId, params.month));
  }, [services, params.categoryId, params.month]);
  useDataEffect(load);

  // Memo: agrupar/ordenar só quando itens ou ordenação mudam.
  const { total, sortedGroups } = React.useMemo(() => {
    const groups = new Map<string, Item[]>();
    for (const it of items) groups.set(it.categoryName, [...(groups.get(it.categoryName) ?? []), it]);
    return {
      total: items.reduce((a, i) => a + i.cents, 0),
      sortedGroups: Array.from(groups.entries())
        .map(([name, list]) => ({
          name,
          list: [...list].sort((a, b) =>
            sort.by === 'date' ? sort.dir * a.date.localeCompare(b.date) : sort.dir * (a.cents - b.cents)),
          sum: list.reduce((a, i) => a + i.cents, 0),
        }))
        .sort((a, b) => b.sum - a.sum),
    };
  }, [items, sort]);

  const arrow = (by: 'date' | 'value', label: string) => (
    <Pressable
      onPress={() => setSort((s) => s.by === by ? { by, dir: s.dir === 1 ? -1 : 1 } : { by, dir: 1 })}
      className={`rounded-full px-3 py-2 ${sort.by === by ? 'bg-[#064E3B]' : 'bg-white border border-slate-200'}`}
    >
      <Text className={`text-xs font-semibold ${sort.by === by ? 'text-white' : 'text-slate-700'}`}>
        {label} {sort.by === by ? (sort.dir === 1 ? '↑' : '↓') : '↕'}
      </Text>
    </Pressable>
  );

  const hero = (
    <View className="flex-row items-center gap-3 px-4 pt-12 pb-5">
      <Pressable onPress={() => router.back()} className="bg-white/20 rounded-full w-11 h-11 items-center justify-center">
        <Text className="text-2xl font-bold text-white leading-7">‹</Text>
      </Pressable>
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>{params.title}</Text>
    </View>
  );
  return (
    <Screen hero={hero}>
      <Text className="font-bold text-slate-900">{items.length} itens · {formatBRL(total)}</Text>
      <View className="flex-row gap-2">
        {arrow('date', 'Data')}
        {arrow('value', 'Valor')}
      </View>
      {sortedGroups.map((g) => (
        <View key={g.name} className="gap-1.5">
          <View className="flex-row justify-between px-1 mt-1">
            <Text className="font-bold text-slate-900">{g.name}</Text>
            <Text className="font-bold text-slate-900">{formatBRL(g.sum)}</Text>
          </View>
          {g.list.map((it, idx) => (
            <Card key={idx} className="!py-2.5">
              <View className="flex-row justify-between gap-2">
                <View className="flex-1">
                  <Text className="font-semibold text-slate-900" numberOfLines={1}>{it.name}</Text>
                  <Text className="text-xs text-slate-500">{ymdToBr(it.date)}{qtyLabel(it)}</Text>
                </View>
                <Text className="font-bold text-slate-900">{formatBRL(it.cents)}</Text>
              </View>
            </Card>
          ))}
        </View>
      ))}
    </Screen>
  );
}
