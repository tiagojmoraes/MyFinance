/** Detalhe do cartão — desenho aprovado por Tiago em 2026-12-23 (print v7):
 *  cabeçalho só com o nome (sem "+ Compra" e sem subtítulo), próxima fatura
 *  em aberto em destaque no card preto Modelo B com o limite disponível e a
 *  barra Disponível × Utilizado, "Pagar fatura" logo abaixo e a lista de
 *  faturas sem repetir a do destaque. Alterar/Arquivar e "Abrir fatura do
 *  mês atual" saíram desta tela a pedido dele (sem redundância). */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { Screen, Card, EmptyState, Badge, SectionTitle, DottedVerticalDivider } from '../../src/components/ui';
import { useDataEffect } from '../../src/components/useDataEffect';
import { formatBRL } from '../../src/lib/money';
import { monthLabel, ymdToBr } from '../../src/lib/dates';
import { CardRepo } from '../../src/repos/accounts';
import { ICONS } from '../../src/theme/icons';

interface CardRow {
  name: string;
  limit_cents: number | null;
  archived: boolean;
}

interface InvoiceItem {
  id: string;
  referenceMonth: string;
  totalCents: number;
  dueDate: string | null;
  dueCents: number;
  liveStatus: string;
}

export default function CartaoDetalheScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [card, setCard] = React.useState<CardRow | null>(null);
  const [invoices, setInvoices] = React.useState<InvoiceItem[]>([]);
  /** Limite utilizado (faturas em aberto + parcelas futuras) — 1 consulta. */
  const [usedCents, setUsedCents] = React.useState(0);

  useDataEffect(async (svc) => {
    const [row, list, used] = await Promise.all([
      new CardRepo(svc.db).getDetailById(id),
      svc.invoices.listInvoicesByCard(id),
      svc.invoices.getCardLimitUsedCents(id),
    ]);
    setCard(row ? {
      name: row.name,
      limit_cents: row.limit_cents,
      archived: !!row.archived_at,
    } : null);
    setInvoices(list.map((i) => ({
      id: i.invoice.id,
      referenceMonth: i.invoice.reference_month,
      totalCents: i.invoice.total_cents,
      dueDate: i.invoice.due_date,
      dueCents: i.dueCents,
      liveStatus: i.liveStatus,
    })));
    setUsedCents(used);
  }, [id], 'cartao-detalhe', 0);

  // Destaque = próxima fatura em aberto (mais antiga não quitada); a lista
  // abaixo mostra só as outras, sem repetir a do card preto.
  const nextOpen = [...invoices].reverse().find((i) => i.dueCents > 0 && i.liveStatus !== 'PAID') ?? null;
  const others = nextOpen ? invoices.filter((i) => i.id !== nextOpen.id) : invoices;

  const limitCents = card?.limit_cents != null && card.limit_cents > 0 ? card.limit_cents : null;
  const usedBarCents = limitCents ? Math.min(limitCents, Math.max(0, usedCents)) : 0;
  const availableCents = limitCents ? limitCents - usedBarCents : 0;
  const usedPct = limitCents ? Math.round((usedBarCents / limitCents) * 100) : 0;
  const availablePct = 100 - usedPct;

  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.navigate('/'); }}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">{ICONS.voltar}</Text>
      </Pressable>
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>{card?.name ?? 'Cartão'}</Text>
    </View>
  );

  return (
    <Screen hero={hero}>
      {!card ? <Card><Text className="text-slate-500">Carregando...</Text></Card> : null}

      {card ? (
        <>
          {/* Card preto Modelo B: fatura em aberto + limite disponível. */}
          <Pressable
            onPress={() => nextOpen && router.push(`/cartoes/${id}/fatura/${nextOpen.referenceMonth}`)}
            accessibilityRole={nextOpen ? 'button' : undefined}
            accessibilityLabel={nextOpen ? `Abrir fatura de ${monthLabel(nextOpen.referenceMonth)}` : undefined}
            className="rounded-[20px] px-4 pt-[15px] pb-3.5 active:opacity-90"
            style={{ backgroundColor: '#111C2E', shadowColor: '#0F172A', shadowOpacity: 0.17, shadowRadius: 9, shadowOffset: { width: 0, height: 3 }, elevation: 4 }}
          >
            <View className="flex-row">
              <View className="flex-1 min-w-0">
                <Text className="text-[17.5px] font-bold text-white" numberOfLines={1}>
                  {nextOpen ? `Fatura de ${monthLabel(nextOpen.referenceMonth)}` : 'Sem fatura em aberto'}
                </Text>
                <Text className="text-[13px] text-slate-400 mt-2.5">Devido</Text>
                <Text className="text-[28px] font-extrabold text-white" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                  {formatBRL(nextOpen?.dueCents ?? 0)}
                </Text>
              </View>
              {nextOpen ? (
                <>
                  <DottedVerticalDivider style={{ marginLeft: 12 }} />
                  <View className="items-end pl-[18px]">
                    <Text className="text-[13px] text-slate-400">Vence</Text>
                    <Text className="text-[19px] font-bold text-white mt-0.5 mb-3">
                      {nextOpen.dueDate ? ymdToBr(nextOpen.dueDate).slice(0, 5) : '—'}
                    </Text>
                    <View><Badge status={nextOpen.liveStatus} /></View>
                  </View>
                </>
              ) : null}
            </View>

            {limitCents ? (
              <View className="mt-3.5 pt-3 border-t border-white/15">
                <View className="flex-row items-end justify-between gap-3">
                  <Text className="text-[13.5px] font-bold text-slate-300">Limite disponível</Text>
                  <Text className="text-[21px] font-extrabold text-emerald-300" numberOfLines={1}>
                    {formatBRL(availableCents)}
                  </Text>
                </View>
                {/* Barra separando disponível (verde) de utilizado (vermelho),
                    com marcador branco na divisa — desenho v7 aprovado. */}
                <View className="flex-row items-center gap-1 mt-[11px]">
                  {availableCents > 0 ? (
                    <LinearGradient
                      colors={['#34D399', '#6EE7B7']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={{ flex: availableCents, height: 12, borderRadius: 99 }}
                    />
                  ) : null}
                  {availableCents > 0 && usedBarCents > 0 ? (
                    <View style={{ width: 3, height: 18, borderRadius: 99, backgroundColor: '#FFFFFF', shadowColor: '#FFFFFF', shadowOpacity: 0.35, shadowRadius: 2, shadowOffset: { width: 0, height: 0 } }} />
                  ) : null}
                  {usedBarCents > 0 ? (
                    <LinearGradient
                      colors={['#F87171', '#EF4444']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 1, y: 0 }}
                      style={{ flex: usedBarCents, height: 12, borderRadius: 99 }}
                    />
                  ) : null}
                </View>
                <View className="flex-row justify-between mt-[7px]">
                  <Text className="text-[11.5px] font-bold text-emerald-300">● Disponível · {availablePct}%</Text>
                  <Text className="text-[11.5px] font-bold text-red-300">Utilizado · {usedPct}% ●</Text>
                </View>
              </View>
            ) : null}
          </Pressable>

          {nextOpen ? (
            <Pressable
              onPress={() => router.push(`/cartoes/${id}/fatura/${nextOpen.referenceMonth}/pagamento`)}
              accessibilityRole="button"
              accessibilityLabel="Pagar fatura"
              className="bg-emerald-600 active:bg-emerald-700 rounded-2xl py-[13px] items-center"
            >
              <Text className="text-white font-extrabold text-[16.5px]">Pagar fatura</Text>
            </Pressable>
          ) : null}

          {card.archived ? (
            <Card className="bg-slate-50">
              <Text className="text-sm text-slate-500 font-semibold">
                {ICONS.arquivar} Cartão arquivado — fora das escolhas de lançamento.
              </Text>
            </Card>
          ) : null}
        </>
      ) : null}

      <SectionTitle>Faturas</SectionTitle>
      {others.length === 0 ? (
        <EmptyState icon={ICONS.fatura} title="Sem outras faturas" hint="Compras e parcelas criam faturas automaticamente." />
      ) : (
        others.map((inv) => (
          <Pressable key={inv.id} onPress={() => router.push(`/cartoes/${id}/fatura/${inv.referenceMonth}`)}>
            <Card className="!py-3 mb-1">
              <View className="flex-row justify-between items-center">
                <View className="flex-1 min-w-0">
                  <Text className="font-semibold text-slate-900">{monthLabel(inv.referenceMonth)}</Text>
                  <Text className="text-xs text-slate-500">Total {formatBRL(inv.totalCents)}</Text>
                </View>
                <View className="items-end gap-1">
                  <Text className={`font-bold ${inv.dueCents > 0 ? 'text-slate-900' : 'text-emerald-600'}`}>
                    {inv.dueCents > 0 ? `Devido ${formatBRL(inv.dueCents)}` : 'Quitada'}
                  </Text>
                  <View><Badge status={inv.liveStatus} /></View>
                </View>
                <Text className="text-[22px] text-slate-300 ml-3">›</Text>
              </View>
            </Card>
          </Pressable>
        ))
      )}
    </Screen>
  );
}
