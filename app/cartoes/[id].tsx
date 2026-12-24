/** Detalhe do cartão — desenho aprovado por Tiago em 2026-12-23 (print v7):
 *  cabeçalho só com o nome (sem "+ Compra" e sem subtítulo), próxima fatura
 *  em aberto em destaque no card preto Modelo B com o limite disponível e a
 *  barra Disponível × Utilizado, "Pagar fatura" logo abaixo e a lista de
 *  faturas sem repetir a do destaque.
 *  2026-12-24: Alterar/Arquivar/Excluir voltaram (vídeo dele: "cadê as opções
 *  de editar o cartão?") — tinham saído no v7 achando que duplicavam o
 *  Cadastro, mas a lista do Cadastro só abre esta tela: editar fechamento,
 *  vencimento e limite ficou sem porta de entrada. A tela de alterar já
 *  existia (/cartao-novo?edit=ID); faltava o botão. */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, EmptyState, Badge, SectionTitle, DottedVerticalDivider, CardLimitAvailable } from '../../src/components/ui';
import { ConfirmDialog } from '../../src/components/ConfirmDialog';
import { useDataEffect, useServices } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { showToast } from '../../lib/toast';
import { formatBRL } from '../../src/lib/money';
import { monthLabel, nowIso, ymdToBr } from '../../src/lib/dates';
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
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [card, setCard] = React.useState<CardRow | null>(null);
  const [invoices, setInvoices] = React.useState<InvoiceItem[]>([]);
  /** Limite utilizado (faturas em aberto + parcelas futuras) — 1 consulta. */
  const [usedCents, setUsedCents] = React.useState(0);
  /** Excluir só sem movimentações; com histórico, resta Arquivar. */
  const [movements, setMovements] = React.useState(true);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);
  const [deleteBlockReason, setDeleteBlockReason] = React.useState<string | null>(null);

  useDataEffect(async (svc) => {
    const repo = new CardRepo(svc.db);
    const [row, list, used, hasMovements] = await Promise.all([
      repo.getDetailById(id),
      svc.invoices.listInvoicesByCard(id),
      svc.invoices.getCardLimitUsedCents(id),
      repo.hasMovements(id),
    ]);
    setMovements(hasMovements);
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

  const doArchive = async () => {
    if (!card) return;
    try {
      await new CardRepo(services.db).setArchivedAt(id, card.archived ? null : nowIso());
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const doDelete = async () => {
    if (!card) return;
    try {
      const blockers = await new CardRepo(services.db).getDeleteBlockers(id);
      if (blockers.plans > 0) {
        setDeleteBlockReason(`Este cartão tem ${blockers.plans} parcelamento(s) — apague ou arquive os parcelamentos antes.`);
        return;
      }
      if (blockers.openInvoices > 0) {
        setDeleteBlockReason(`Este cartão tem ${blockers.openInvoices} fatura(s) em aberto — quite-as antes de excluir o cartão.`);
        return;
      }
      await new CardRepo(services.db).deleteById(id);
      setDeleteConfirmOpen(false);
      bump();
      router.back();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  // Destaque = próxima fatura em aberto (mais antiga não quitada); a lista
  // abaixo mostra só as outras, sem repetir a do card preto.
  const nextOpen = [...invoices].reverse().find((i) => i.dueCents > 0 && i.liveStatus !== 'PAID') ?? null;
  const others = nextOpen ? invoices.filter((i) => i.id !== nextOpen.id) : invoices;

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

            <CardLimitAvailable limitCents={card.limit_cents} usedCents={usedCents} />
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

          {/* Ciclo de vida do cartão: Alterar (fechamento, vencimento,
              limite, conta de pagamento) · Arquivar · Excluir (só sem
              movimentações). */}
          <View className="flex-row gap-2">
            <Pressable
              onPress={() => router.push({ pathname: '/cartao-novo', params: { edit: id } })}
              accessibilityRole="button"
              accessibilityLabel="Alterar cartão"
              className="flex-1 bg-emerald-50 active:bg-emerald-100 rounded-xl px-3 py-2.5 items-center"
            >
              <Text className="text-emerald-700 font-semibold text-sm">{ICONS.editar} Alterar</Text>
            </Pressable>
            <Pressable
              onPress={doArchive}
              accessibilityRole="button"
              accessibilityLabel={card.archived ? 'Desarquivar cartão' : 'Arquivar cartão'}
              className="flex-1 bg-slate-100 active:bg-slate-200 rounded-xl px-3 py-2.5 items-center"
            >
              <Text className="text-slate-600 font-semibold text-sm">
                {ICONS.arquivar} {card.archived ? 'Desarquivar' : 'Arquivar'}
              </Text>
            </Pressable>
            {!movements ? (
              <Pressable
                onPress={() => setDeleteConfirmOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Excluir cartão"
                className="flex-1 bg-rose-50 active:bg-rose-100 rounded-xl px-3 py-2.5 items-center"
              >
                <Text className="text-rose-600 font-semibold text-sm">{ICONS.excluir} Excluir</Text>
              </Pressable>
            ) : null}
          </View>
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

      <ConfirmDialog
        visible={deleteConfirmOpen || deleteBlockReason != null}
        title={deleteBlockReason ? 'Não é possível excluir' : 'Excluir cartão?'}
        message={
          deleteBlockReason
            ? deleteBlockReason
            : card
              ? `"${card.name}" sai definitivamente do app (só é possível sem movimentações).`
              : undefined
        }
        buttons={[
          ...(deleteBlockReason
            ? []
            : [{ label: 'Excluir cartão', color: 'red' as const, onPress: doDelete }]),
          {
            label: 'Fechar',
            color: 'gray' as const,
            onPress: () => {
              setDeleteBlockReason(null);
              setDeleteConfirmOpen(false);
            },
          },
        ]}
        onClose={() => {
          setDeleteBlockReason(null);
          setDeleteConfirmOpen(false);
        }}
      />
    </Screen>
  );
}
