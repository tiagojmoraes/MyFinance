/** Detalhe do cartão (v8) — faturas (mês de referência).
 *  v76: Alterar abre /cartao-novo?edit=ID (criar e alterar na mesma tela).
 *  Regras de ciclo de vida (v8):
 *   - Alterar (incl. Limite): sempre permitido.
 *   - Excluir: APENAS se o cartão não tem movimentações (compras/parcelas/pagamentos);
 *     caso contrário exclusão BLOQUEADA — resta ARQUIVAR.
 *   - Arquivar: sai das escolhas de lançamento e da listagem ativa; histórico preservado. */

import React from 'react';
import { View, Text, Pressable,  } from 'react-native';
import { showToast } from '../../lib/toast';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, EmptyState, Badge, Button, SectionTitle } from '../../src/components/ui';
import { ConfirmDialog } from '../../src/components/ConfirmDialog';
import { useDataEffect, useServices } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { formatBRL } from '../../src/lib/money';
import { monthLabel, nowIso, monthOf, todaySP } from '../../src/lib/dates';
import { CardRepo } from '../../src/repos/accounts';
import { ICONS } from '../../src/theme/icons';

interface CardRow {
  id: string;
  name: string;
  last_four_digits: string | null;
  closing_day: number;
  due_day: number;
  linked_account_id: string | null;
  limit_cents: number | null;
  archived: boolean;
}

/** v67 (BUG 6): próxima fatura em aberto do cartão (saldo do topo). */
interface NextOpenInvoice {
  dueCents: number;
  liveStatus: string;
  referenceMonth: string;
}

export default function CartaoDetalheScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [card, setCard] = React.useState<CardRow | null>(null);
  const [invoices, setInvoices] = React.useState<Array<{ invoice: { id: string; reference_month: string; total_cents: number }; dueCents: number; liveStatus: string }>>([]);
  /** v67 (BUG 6): saldo do topo = próxima fatura em aberto (null → R$ 0,00). */
  const [nextOpen, setNextOpen] = React.useState<NextOpenInvoice | null>(null);
  const [movements, setMovements] = React.useState(true);

  const load = React.useCallback(async (svc: typeof services) => {
    // v92: as consultas moram no CardRepo. Tudo junto: cartão, faturas e
    // movimentações numa rodada só (antes 4 cargas em sequência + uma
    // segunda assinatura só para movimentações, redesenhando a tela a
    // cada chegada).
    const repo = new CardRepo(svc.db);
    const [row, list, hasMovements] = await Promise.all([
      repo.getDetailById(id),
      svc.invoices.listInvoicesByCard(id),
      repo.hasMovements(id),
    ]);
    setCard(row ? {
      id: row.id,
      name: row.name,
      last_four_digits: row.last_four_digits,
      closing_day: row.closing_day,
      due_day: row.due_day,
      linked_account_id: row.linked_account_id,
      limit_cents: row.limit_cents,
      archived: !!row.archived_at,
    } : null);
    setInvoices(list.map((i) => ({
      invoice: { id: i.invoice.id, reference_month: i.invoice.reference_month, total_cents: i.invoice.total_cents },
      dueCents: i.dueCents,
      liveStatus: i.liveStatus,
    })));
    // v67 (BUG 6): topo = a PRÓXIMA fatura em aberto (mais antiga não quitada),
    // derivada da lista já lida (antes relia todas as faturas do cartão).
    const next = [...list].reverse().find((i) => i.dueCents > 0 && i.liveStatus !== 'PAID') ?? null;
    setNextOpen(next ? { dueCents: next.dueCents, liveStatus: next.liveStatus, referenceMonth: next.invoice.reference_month } : null);
    setMovements(hasMovements);
  }, [services, id]);

  useDataEffect(async (svc) => {
    await load(svc);
  }, [id], 'cartao-detalhe', 0);

  const doArchive = async () => {
    if (!card) return;
    // v87: sem try/catch, um erro virava unhandled rejection (sem aviso)
    try {
      await new CardRepo(services.db).setArchivedAt(card.id, card.archived ? null : nowIso());
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v21 (bug 4): exclusão do cartão com CONFIRMAÇÃO (modal).
   *  v87: a guarda só olhava transações e pagamentos — um cartão com
   *  PARCELAMENTO (installment_plans) ou fatura em aberto quebrava o DELETE
   *  com "FOREIGN KEY constraint failed" (erro cru). Agora a tela explica. */
  const [deleteConfirmOpen, setDeleteConfirmOpen] = React.useState(false);
  const [deleteBlockReason, setDeleteBlockReason] = React.useState<string | null>(null);
  const doDelete = async () => {
    if (!card) return;
    try {
      const blockers = await new CardRepo(services.db).getDeleteBlockers(card.id);
      if (blockers.plans > 0) {
        setDeleteBlockReason(
          `Este cartão tem ${blockers.plans} parcelamento(s) — apague ou arquive os parcelamentos antes.`
        );
        return;
      }
      if (blockers.openInvoices > 0) {
        setDeleteBlockReason(
          `Este cartão tem ${blockers.openInvoices} fatura(s) em aberto — quite-as antes de excluir o cartão.`
        );
        return;
      }
      await new CardRepo(services.db).deleteById(card.id);
      setDeleteConfirmOpen(false);
      bump();
      router.back();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const ensureCurrent = async () => {
    // Garante fatura do mês corrente (útil para pagamento avulso/crédito)
    // v87 (BUG MÉDIA): era toISOString() (UTC) — perto da virada do mês o app
    // abria/garantia a fatura do MÊS ERRADO. Agora usa a data LOCAL (SP).
    const ym = monthOf(todaySP());
    const inv = await services.invoices.ensureInvoice(id, ym);
    await services.invoices.rebuildTotals(inv.id);
    router.push(`/cartoes/${id}/fatura/${ym}`);
  };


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
      <View className="flex-1 min-w-0">
        <Text className="text-2xl font-bold text-white" numberOfLines={1}>{card?.name ?? 'Cartão'}</Text>
        {card ? (
          <Text className="text-sm text-white/85 mt-0.5" numberOfLines={1}>
            Fecha dia {card.closing_day} · vence dia {card.due_day}{card.limit_cents != null ? ` · limite ${formatBRL(card.limit_cents)}` : ''}
          </Text>
        ) : null}
      </View>
      {card && !card.archived ? (
        <Pressable onPress={() => router.push({ pathname: '/lancamento', params: { card: id } })} className="bg-emerald-600 rounded-lg px-3 py-1.5">
          <Text className="text-white font-semibold text-sm">+ Compra</Text>
        </Pressable>
      ) : null}
    </View>
  );

  return (
    <Screen hero={hero}>
      {!card ? <Card><Text className="text-slate-500">Carregando...</Text></Card> : null}

      {/* v67 (BUG 6): SALDO DO TOPO = próxima fatura em aberto do próprio cartão;
          sem fatura em aberto = R$ 0,00 · "Sem fatura em aberto" (não some). */}
      {card ? (
        <Card className="!py-3">
          <Pressable onPress={() => nextOpen && router.push(`/cartoes/${id}/fatura/${nextOpen.referenceMonth}`)}>
            <View className="flex-row justify-between items-center gap-2">
              <View className="flex-1">
                <Text className="text-xs font-semibold uppercase tracking-wide text-slate-400">Próxima fatura em aberto</Text>
                <Text className="text-xs text-slate-500 mt-0.5">
                  {nextOpen ? `${monthLabel(nextOpen.referenceMonth)} · toque para abrir` : 'Nenhuma fatura em aberto neste cartão'}
                </Text>
              </View>
              <View className="items-end gap-1">
                <Text className={`font-bold text-lg ${nextOpen && nextOpen.dueCents > 0 ? 'text-slate-900' : 'text-slate-400'}`}>
                  {formatBRL(nextOpen?.dueCents ?? 0)}
                </Text>
                {nextOpen ? <Badge status={nextOpen.liveStatus} /> : (
                  <Text className="text-xs font-semibold text-slate-400">Sem fatura em aberto</Text>
                )}
              </View>
            </View>
          </Pressable>
        </Card>
      ) : null}

      {card ? (
        <>
          {card.archived ? (
            <Card className="bg-slate-50">
              <Text className="text-sm text-slate-500 font-semibold">
                {ICONS.arquivar} Cartão arquivado — fora das escolhas de lançamento. Desarquive para usar.
              </Text>
            </Card>
          ) : null}

          {/* Ações de ciclo de vida (v8): Alterar · Arquivar · Excluir (só sem histórico) */}
          <Card className="gap-2">
            <View className="flex-row gap-2">
              <Pressable onPress={() => router.push({ pathname: '/cartao-novo', params: { edit: id } })} className="flex-1 bg-emerald-50 rounded-xl px-3 py-2.5 items-center">
                <Text className="text-emerald-700 font-semibold text-sm">{ICONS.editar} Alterar</Text>
              </Pressable>
              <Pressable onPress={doArchive} className="flex-1 bg-slate-100 rounded-xl px-3 py-2.5 items-center">
                <Text className="text-slate-600 font-semibold text-sm">
                  {ICONS.arquivar} {card.archived ? 'Desarquivar' : 'Arquivar'}
                </Text>
              </Pressable>
            </View>
            {!movements ? (
              <Pressable onPress={() => setDeleteConfirmOpen(true)} className="bg-rose-50 rounded-xl px-3 py-2.5 items-center">
                <Text className="text-rose-600 font-semibold text-sm">{ICONS.excluir} Excluir cartão</Text>
              </Pressable>
            ) : null}
          </Card>
        </>
      ) : null}

      <SectionTitle>Faturas</SectionTitle>
      {invoices.length === 0 ? (
        <EmptyState icon={ICONS.fatura} title="Sem faturas" hint="Compras e parcelas criam faturas automaticamente." />
      ) : (
        invoices.map((inv) => (
          <Pressable key={inv.invoice.id} onPress={() => router.push(`/cartoes/${id}/fatura/${inv.invoice.reference_month}`)}>
            <Card className="!py-3 mb-1">
              <View className="flex-row justify-between items-center">
                <View>
                  <Text className="font-semibold text-slate-900">{monthLabel(inv.invoice.reference_month)}</Text>
                  <Text className="text-xs text-slate-500">Total {formatBRL(inv.invoice.total_cents)}</Text>
                </View>
                <View className="items-end gap-1">
                  <Text className={`font-bold ${inv.dueCents > 0 ? 'text-slate-900' : 'text-emerald-600'}`}>
                    {inv.dueCents > 0 ? `Devido ${formatBRL(inv.dueCents)}` : 'Quitada'}
                  </Text>
                  <Badge status={inv.liveStatus} />
                </View>
              </View>
            </Card>
          </Pressable>
        ))
      )}

      <View className="mt-2">
        <Button label="Abrir fatura do mês atual" variant="outline" onPress={ensureCurrent} outlineClass="bg-transparent border border-[#064E3B]" outlineTextClass="text-[#064E3B]" />
      </View>

      {/* v21 (bug 4): confirmação da exclusão do cartão */}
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
