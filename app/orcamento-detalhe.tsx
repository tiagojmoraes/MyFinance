import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card } from '../src/components/ui';
import { useDataEffect } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { ymdToBr } from '../src/lib/dates';

export default function OrcamentoDetalheScreen() {
  const services = useDataEffect();
  const params = useLocalSearchParams<{ categoryId: string; month: string; title: string }>();
  const [items, setItems] = React.useState<Array<{ name: string; date: string; cents: number; categoryName: string }>>([]);
  const [sort, setSort] = React.useState<'date' | 'valueAsc' | 'valueDesc'>('date');
  const load = React.useCallback(async () => {
    setItems(await services.budgets.listBudgetItems(params.categoryId, params.month));
  }, [services, params.categoryId, params.month]);
  useDataEffect(load);
  const sorted = [...items].sort((a, b) =>
    sort === 'date' ? a.date.localeCompare(b.date) : sort === 'valueAsc' ? a.cents - b.cents : b.cents - a.cents);
  const total = items.reduce((a, i) => a + i.cents, 0);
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
        {([['date', 'Por data'], ['valueDesc', 'Maior valor'], ['valueAsc', 'Menor valor']] as const).map(([id, label]) => (
          <Pressable key={id} onPress={() => setSort(id)}
            className={`rounded-full px-3 py-2 ${sort === id ? 'bg-[#064E3B]' : 'bg-white border border-slate-200'}`}>
            <Text className={`text-xs font-semibold ${sort === id ? 'text-white' : 'text-slate-700'}`}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {sorted.map((it, idx) => (
        <Card key={idx} className="!py-2.5">
          <View className="flex-row justify-between gap-2">
            <View className="flex-1">
              <Text className="font-semibold text-slate-900" numberOfLines={1}>{it.name}</Text>
              <Text className="text-xs text-slate-500">{ymdToBr(it.date)} · {it.categoryName}</Text>
            </View>
            <Text className="font-bold text-slate-900">{formatBRL(it.cents)}</Text>
          </View>
        </Card>
      ))}
    </Screen>
  );
}
