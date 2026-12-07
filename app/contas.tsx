/** Tela Contas (v8→v70) — lista de contas com saldo inicial (MoneyInput pt-BR).
 *  Regras de ciclo de vida (regra geral v8):
 *   - Alterar: sempre permitido — v70: abre a TELA PRÓPRIA /conta-nova?edit=ID
 *     (o formulário que ficava inline abaixo da lista saiu daqui).
 *   - Excluir: APENAS se a conta não tem movimentações E saldo zerado;
 *     caso contrário a exclusão é BLOQUEADA e resta a opção ARQUIVAR.
 *   - Arquivar: a conta sai das escolhas (Lançamento, Fluxo, filtros) e do
 *     saldo geral; o histórico é preservado. Pode ser desarquivada.
 *   - Toggle "Aparece no saldo do Fluxo" (coluna include_in_general_balance).
 *  v70 (MELHORIA 2.3): o botão "＋" do cabeçalho abre a TELA DE CADASTRAMENTO
 *  /conta-nova (antes abria o formulário embaixo da lista — fora do padrão).
 *  v20 (bug do saldo do dia): o saldo inicial ganha DATA ÂNCORA — o valor
 *  informado vale NO INÍCIO do dia escolhido (tela /conta-nova).
 *  v168: poupança vinculada a um investimento mostra o saldo da Pluggy
 *  (último saldo buscado, guardado junto com o vínculo) em vez do saldo
 *  dos lançamentos, com aviso de que vem da Pluggy. v169: a poupança
 *  vinculada ganha uma setinha ▸/▾ (recolhida por padrão) que expande
 *  "Depósito" (investido) e "Juros"/"Prejuízo" (lucro), dados já guardados
 *  pela v168. A poupança segue fora do saldo geral (regra v94) e o resto
 *  não muda. */

import React from 'react';
import { View, Text,  Pressable } from 'react-native';
import { router } from 'expo-router';
import { showToast } from '../lib/toast';
import { Screen, Card, EmptyState, ToggleRow } from '../src/components/ui';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { useDataEffect } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { formatBRL } from '../src/lib/money';
import { nowIso, todaySP, ymdToBr, addDays } from '../src/lib/dates';
import { AccountRepo } from '../src/repos/accounts';
import { ICONS } from '../src/theme/icons';

interface AccountItem {
  id: string;
  name: string;
  type: string;
  initial: number;
  initialDate: string | null;
  include: boolean;
  archived: boolean;
  balance: number;
  moves: number;
  /** v87: cartão vinculado a esta conta (não pode excluir a conta). */
  linkedCard: number;
  /** v168: poupança vinculada a um investimento — o saldo exibido é o
   *  saldo da Pluggy, não o saldo dos lançamentos. */
  investmentLinked: boolean;
  /** v169: investido e lucro guardados pela v168 (em centavos; null se a
   *  Pluggy não devolveu o valor) — aparecem na setinha ▸/▾. */
  investedCents: number | null;
  profitCents: number | null;
}

const TYPE_LABELS: Record<string, string> = {
  CHECKING: 'Corrente',
  SAVINGS: 'Poupança',
  CASH: 'Dinheiro',
};

/** v178 (TEMPORÁRIO — retirar na v180): exclusão forçada e cirúrgica só
 *  destas duas poupanças — o usuário vai excluí-las e recriá-las do zero
 *  com saldo inicial 0, para ficarem 100% vinculadas à sincronização. */
const FORCE_DELETE_NAMES = ['Nubank • Reserva Emergência', 'Nubank • Caução'];

export default function ContasScreen() {
  const services = useDataEffect();
  const bump = useAppStore((s) => s.bump);
  const [accounts, setAccounts] = React.useState<AccountItem[]>([]);
  /** v169 — setinha ▸/▾ do investimento por conta (chave: id da conta);
   *  recolhida por padrão; só existe para poupança vinculada. */
  const [invOpen, setInvOpen] = React.useState<Record<string, boolean>>({});

  const load = React.useCallback(async (svc: typeof services) => {
    // v91: as consultas moram no AccountRepo (lista + estatísticas em lote).
    const repo = new AccountRepo(svc.db);
    const rows = await repo.listWithArchived();
    const items: AccountItem[] = [];
    // v87 (BUG MÉDIA): a janela era date('now','+1 day') — o 'now' do SQLite é
    // UTC (à noite em SP o UTC já é o dia seguinte) e o '+1 day' incluía
    // lançamentos de AMANHÃ no saldo. Agora a janela vai até a data LOCAL de
    // amanhã (addDays(todaySP(), 1)).
    const limite = addDays(todaySP(), 1);
    const stats = await repo.getScreenStats(rows.map((r) => r.id), limite);
    // v168 — saldo guardado dos investimentos vinculados (chave: id da
    // conta); só vale para poupança, que é o único destino do investimento.
    const invBalances = await svc.pluggy.getInvestmentBalancesByAccount();
    for (const r of rows) {
      const st = stats.get(r.id) ?? { moves: 0, linkedCard: 0, credits: 0, debits: 0 };
      // v20: o saldo exibido respeita a âncora — movimentos ANTERIORES à data
      // do saldo inicial já estão dentro dele (não somam); antes dela, saldo 0.
      const anchored = !r.initial_balance_date || todaySP() >= r.initial_balance_date;
      // v168: poupança vinculada ao investimento mostra o saldo da Pluggy
      // em vez do saldo dos lançamentos (sem saldo guardado, segue o normal).
      // v169: investido e lucro vêm junto no mesmo objeto guardado.
      const inv = r.type === 'SAVINGS' ? invBalances[r.id] : undefined;
      const investmentLinked = inv?.balanceCents != null;
      items.push({
        id: r.id,
        name: r.name,
        type: r.type,
        initial: r.initial_balance_cents,
        initialDate: r.initial_balance_date,
        include: r.include_in_general_balance === 1,
        archived: !!r.archived_at,
        balance: investmentLinked
          ? (inv?.balanceCents ?? 0)
          : anchored
            ? r.initial_balance_cents + st.credits - st.debits
            : 0,
        moves: st.moves,
        linkedCard: st.linkedCard,
        investmentLinked,
        investedCents: investmentLinked ? (inv?.investedCents ?? null) : null,
        profitCents: investmentLinked ? (inv?.profitCents ?? null) : null,
      });
    }
    setAccounts(items);
  }, [services]);

  useDataEffect(async (svc) => {
    await load(svc);
  });

  /** Exclusão liberada só sem histórico e sem saldo (regra v8).
   *  v87: conta com CARTÃO vinculado também não pode ser excluída. */
  const canDelete = (a: AccountItem) =>
    a.moves === 0 && a.initial === 0 && a.balance === 0 && a.linkedCard === 0;

  /** v178 (TEMPORÁRIO — retirar na v180): só as duas poupanças da lista
   *  acima ganham o botão de exclusão forçada (com as movimentações). */
  const isForceDelete = (a: AccountItem) => FORCE_DELETE_NAMES.includes(a.name);

  const openEdit = (a: AccountItem) => {
    // v70 (MELHORIA 2.3): edição na TELA PRÓPRIA (mesma tela do cadastro)
    router.push({ pathname: '/conta-nova', params: { edit: a.id } });
  };

  const toggleInclude = async (a: AccountItem, value: boolean) => {
    // v87: sem try/catch, um erro virava unhandled rejection (sem aviso)
    try {
      await new AccountRepo(services.db).update(a.id, { include_in_general_balance: value ? 1 : 0 });
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v21 (bug 4): exclusão de conta com CONFIRMAÇÃO (modal) — o botão só
   *  existe para conta sem movimentações nem saldo; o banco reabre se precisar. */
  const [deleteConfirm, setDeleteConfirm] = React.useState<AccountItem | null>(null);
  /** v178 (TEMPORÁRIO — retirar na v180): contagem real da exclusão
   *  forçada (lançamentos e transferências que vão junto). */
  const [forceInfo, setForceInfo] = React.useState<{ tx: number; transfers: number } | null>(null);

  /** v178 (TEMPORÁRIO — retirar na v180): abrir a confirmação da exclusão
   *  forçada carrega a contagem real de lançamentos (e transferências). */
  const openDeleteConfirm = async (acc: AccountItem) => {
    if (isForceDelete(acc)) {
      try {
        const info = await services.transactions.countForceDeleteTransactions(acc.id);
        setForceInfo(info);
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), 'err');
        return;
      }
    } else {
      setForceInfo(null);
    }
    setDeleteConfirm(acc);
  };

  const doDelete = async (acc: AccountItem) => {
    try {
      if (isForceDelete(acc)) {
        // v178 (TEMPORÁRIO): a exclusão forçada é atômica — se alguma trava
        // abortar, nada foi apagado; só depois dela os vínculos são desfeitos.
        const res = await services.transactions.forceDeleteAccount(acc.id);
        try {
          await services.pluggy.removeLinksForLocalId(acc.id);
        } catch {
          showToast('Conta excluída, mas os vínculos não foram desfeitos — vincule os investimentos de novo em Bancos.', 'err');
        }
        setDeleteConfirm(null);
        setForceInfo(null);
        bump();
        showToast(`"${acc.name}" excluída (${res.deletedTx} lançamento${res.deletedTx === 1 ? '' : 's'} apagado${res.deletedTx === 1 ? '' : 's'}).`);
      } else {
        await new AccountRepo(services.db).deleteById(acc.id);
        setDeleteConfirm(null);
        bump();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v19: arquivar/desarquivar direto (sem diálogo). */
  const doArchive = async (acc: AccountItem) => {
    try {
      await new AccountRepo(services.db).setArchivedAt(acc.id, acc.archived ? null : nowIso());
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const active = accounts.filter((a) => !a.archived);
  const archived = accounts.filter((a) => a.archived);

  return (
    <Screen
      title="Contas"
      action={
        // v70 (MELHORIA 2.3): o "＋" abre a TELA DE CADASTRAMENTO (padrão do app)
        <Pressable
          onPress={() => router.push('/conta-nova')}
          accessibilityRole="button"
          accessibilityLabel="Adicionar nova conta"
          className="bg-emerald-600 rounded-xl px-4 py-2"
        >
          <Text className="text-white font-bold text-lg leading-6">＋</Text>
        </Pressable>
      }
    >
      {active.length === 0 ? (
        <EmptyState icon={ICONS.contas} title="Nenhuma conta cadastrada" hint="Toque no ＋ para cadastrar a primeira." />
      ) : (
        active.map((acc) => (
          <Card key={acc.id} className="!py-3 gap-2">
            <View className="flex-row justify-between items-center">
              <Pressable onPress={() => openEdit(acc)} accessibilityLabel={`Editar ${acc.name}`} className="flex-1 min-w-0">
                <View className="flex-row items-center gap-1.5">
                  <Text className="font-semibold text-slate-900">{acc.name}</Text>
                  <Text className="text-slate-300">{ICONS.editar}</Text>
                </View>
                <Text className="text-xs text-slate-500">
                  {TYPE_LABELS[acc.type] ?? acc.type} · inicial {formatBRL(acc.initial)}{' '}
                  {acc.initialDate ? `em ${ymdToBr(acc.initialDate)}` : '(desde sempre)'}
                </Text>
                {acc.investmentLinked ? (
                  <>
                    <Text className="text-sm font-semibold text-emerald-700">Saldo da sincronização — vem do investimento vinculado.</Text>
                    {/* v169: setinha ▸/▾ (recolhida por padrão) com Depósito
                        (investido) e Juros/Prejuízo (lucro); só aparece se
                        a Pluggy devolveu ao menos um dos dois valores. O
                        Pressable filho consome o toque sem disparar a
                        edição (mesmo padrão das categorias, v144). */}
                    {acc.investedCents != null || acc.profitCents != null ? (
                      <>
                        <Pressable
                          onPress={() => setInvOpen((cur) => ({ ...cur, [acc.id]: !cur[acc.id] }))}
                          accessibilityRole="button"
                          accessibilityLabel={`${invOpen[acc.id] ? 'Recolher' : 'Expandir'} depósito e juros do investimento`}
                          hitSlop={6}
                        >
                          <Text className="text-sm font-semibold text-emerald-700">
                            {invOpen[acc.id] ? '▾' : '▸'} Depósito e juros
                          </Text>
                        </Pressable>
                        {invOpen[acc.id] ? (
                          <View className="gap-0.5">
                            {acc.investedCents != null ? (
                              <Text className="text-xs text-slate-500">Depósito {formatBRL(acc.investedCents)}</Text>
                            ) : null}
                            {acc.profitCents != null ? (
                              <Text className={`text-xs ${acc.profitCents < 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                                {acc.profitCents < 0 ? 'Prejuízo' : 'Juros'} {formatBRL(acc.profitCents)}
                              </Text>
                            ) : null}
                          </View>
                        ) : null}
                      </>
                    ) : null}
                  </>
                ) : null}
              </Pressable>
              <Text className={`font-bold shrink-0 ${acc.balance < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                {formatBRL(acc.balance)}
              </Text>
            </View>

            <ToggleRow
              label="Aparece no saldo do Fluxo"
              description={acc.include ? 'Esta conta soma no saldo geral da tela Início.' : 'Esta conta NÃO soma no saldo geral.'}
              value={acc.include}
              onChange={(v) => toggleInclude(acc, v)}
              // v94: conta poupança é destino de transferência — não pode entrar
              // no saldo geral; a migração 58 + /conta-nova já fixam em 0.
              hidden={acc.type === 'SAVINGS'}
            />

            <View className="flex-row gap-2 items-center">
              {canDelete(acc) || isForceDelete(acc) ? (
                <Pressable
                  onPress={() => { void openDeleteConfirm(acc); }}
                  className="flex-1 bg-rose-50 rounded-xl px-3 py-2 items-center"
                  accessibilityRole="button"
                  accessibilityLabel={`Excluir ${acc.name}`}
                >
                  <Text className="text-rose-600 font-semibold text-sm">{ICONS.excluir} Excluir</Text>
                </Pressable>
              ) : (
                <Text className="flex-1 text-xs text-slate-400 leading-4">
                  Possui {'movimentações ou saldo'} — exclusão bloqueada; use ARQUIVAR.
                </Text>
              )}
              <Pressable
                onPress={() => doArchive(acc)}
                className="flex-1 bg-slate-100 rounded-xl px-3 py-2 items-center"
                accessibilityRole="button"
                accessibilityLabel={`Arquivar ${acc.name}`}
              >
                <Text className="text-slate-600 font-semibold text-sm">{ICONS.arquivar} Arquivar</Text>
              </Pressable>
            </View>
          </Card>
        ))
      )}

      {archived.length > 0 ? (
        <>
          <View className="mt-2">
            <Text className="text-sm font-semibold uppercase tracking-wide text-slate-400">Arquivadas</Text>
          </View>
          {archived.map((acc) => (
            <Card key={acc.id} className="!py-3 gap-2 opacity-80">
              <View className="flex-row justify-between items-center">
                <View>
                  <Text className="font-semibold text-slate-500">{acc.name}</Text>
                  <Text className="text-xs text-slate-400">{TYPE_LABELS[acc.type] ?? acc.type} · fora das escolhas e do saldo</Text>
                </View>
                <Pressable
                  onPress={() => doArchive(acc)}
                  className="bg-emerald-50 rounded-xl px-3 py-2"
                  accessibilityRole="button"
                  accessibilityLabel={`Desarquivar ${acc.name}`}
                >
                  <Text className="text-emerald-700 font-semibold text-sm">{ICONS.check} Desarquivar</Text>
                </Pressable>
              </View>
            </Card>
          ))}
        </>
      ) : null}

      <Text className="text-xs text-slate-400 text-center px-6">
        {ICONS.arquivar} Arquivar esconde a conta das escolhas de lançamento e do saldo geral, preservando o histórico. O "＋" abre a tela de cadastramento.
      </Text>

      {/* v21 (bug 4): confirmação da exclusão de conta */}
      <ConfirmDialog
        visible={!!deleteConfirm}
        title="Excluir conta?"
        message={
          deleteConfirm
            ? forceInfo
              // v178 (TEMPORÁRIO — retirar na v180): a exclusão forçada apaga
              // a conta JUNTO com os lançamentos dela — sem volta.
              ? `"${deleteConfirm.name}" sai definitivamente do app junto com ${forceInfo.tx === 0 ? 'nenhum lançamento' : forceInfo.tx === 1 ? '1 lançamento' : `${forceInfo.tx} lançamentos`}. Não tem volta — faça backup antes.${forceInfo.transfers > 0 ? ` Atenção: ${forceInfo.transfers === 1 ? '1 é transferência' : `${forceInfo.transfers} são transferências`} — o outro lado some da outra conta também.` : ''} Os vínculos de investimento desta conta são desfeitos (depois de recriar a conta, vincule os CDBs de novo).`
              : `"${deleteConfirm.name}" sai definitivamente do app (só é possível com conta sem movimentações e saldo zerado).`
            : undefined
        }
        buttons={[
          { label: 'Excluir conta', color: 'red', onPress: () => { if (deleteConfirm) doDelete(deleteConfirm); } },
          { label: 'Cancelar', color: 'gray', onPress: () => setDeleteConfirm(null) },
        ]}
        onClose={() => setDeleteConfirm(null)}
      />

    </Screen>
  );
}
