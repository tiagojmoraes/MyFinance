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
import { Screen, Card, EmptyState } from '../src/components/ui';
import { BankLogo } from '../src/components/BankWallet';
import { bankByName } from '../src/lib/banks';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { formatBRL } from '../src/lib/money';
import { todaySP, addDays } from '../src/lib/dates';
import { AccountRepo } from '../src/repos/accounts';
import { ICONS } from '../src/theme/icons';

interface AccountItem {
  id: string;
  name: string;
  type: string;
  bankCode: string | null;
  include: boolean;
  archived: boolean;
  balance: number;
}

const TYPE_LABELS: Record<string, string> = {
  CHECKING: 'Corrente',
  SAVINGS: 'Poupança',
  CASH: 'Dinheiro',
};

export default function ContasScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [accounts, setAccounts] = React.useState<AccountItem[]>([]);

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
        bankCode: r.bank_code ?? bankByName(r.name)?.code ?? null,
        include: r.include_in_general_balance === 1,
        archived: !!r.archived_at,
        balance: investmentLinked
          ? (inv?.balanceCents ?? 0)
          : anchored
            ? r.initial_balance_cents + st.credits - st.debits
            : 0,
      });
    }
    setAccounts(items);
  }, [services]);

  useDataEffect(async (svc) => {
    await load(svc);
  });

  const [archivedOpen, setArchivedOpen] = React.useState(false);

  const openEdit = (a: AccountItem) => {
    router.push({ pathname: '/conta-nova', params: { edit: a.id } });
  };

  /** Desarquivar direto da lista recolhida (arquivar/excluir moram no alterar). */
  const doUnarchive = async (acc: AccountItem) => {
    try {
      await new AccountRepo(services.db).setArchivedAt(acc.id, null);
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const active = accounts.filter((a) => !a.archived);
  const archived = accounts.filter((a) => a.archived);

  // Hero verde-escuro do esboço aprovado (mesmo do Catálogo).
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
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Contas</Text>
      {/* ＋ no cabeçalho, no mesmo nível do título (a pedido de Tiago, vídeo 2026-12-09): abre a tela de nova conta sem precisar rolar até o botão do fim da lista. */}
      <Pressable
        onPress={() => router.push('/conta-nova')}
        accessibilityRole="button"
        accessibilityLabel="Nova conta"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">＋</Text>
      </Pressable>
    </View>
  );
  return (
    <Screen hero={hero}>
      {active.length === 0 && archived.length === 0 ? (
        <EmptyState icon={ICONS.contas} title="Nenhuma conta cadastrada" hint="Toque no ＋ para cadastrar a primeira." />
      ) : null}

      {active.length > 0 ? (
        <Card className="!p-0 overflow-hidden">
          {active.map((acc, i) => (
            <Pressable
              key={acc.id}
              onPress={() => openEdit(acc)}
              accessibilityRole="button"
              accessibilityLabel={`Editar ${acc.name}`}
              style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
              className={`flex-row items-center gap-3 px-4 py-3.5 ${i > 0 ? 'border-t border-slate-100' : ''}`}
            >
              <View className="border border-slate-100 rounded-xl overflow-hidden">
                <BankLogo code={acc.bankCode} width={58} />
              </View>
              <View className="flex-1 min-w-0">
                <Text className="font-bold text-slate-900 text-[15px]" numberOfLines={1}>{acc.name}</Text>
                <Text className="text-[13px] text-slate-500" numberOfLines={1}>
                  {TYPE_LABELS[acc.type] ?? acc.type} · {acc.type !== 'SAVINGS' && acc.include ? 'no saldo geral' : 'fora do saldo'}
                </Text>
              </View>
              <Text className={`font-bold shrink-0 ${acc.balance < 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                {formatBRL(acc.balance)}
              </Text>
            </Pressable>
          ))}
        </Card>
      ) : null}

      {archived.length > 0 ? (
        <Card className="!p-0 overflow-hidden">
          <Pressable
            onPress={() => setArchivedOpen((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel={`Arquivadas, ${archived.length} contas`}
            style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
            className="flex-row items-center gap-3 px-4 py-3.5"
          >
            <View className="relative">
              <View className="w-[52px] h-[52px] rounded-full bg-[#E6F2EC] items-center justify-center">
                <Text className="text-[22px]">{ICONS.arquivar}</Text>
              </View>
              <View className="absolute -top-1 -right-1 bg-[#D97706] rounded-full min-w-[22px] h-[22px] px-1 items-center justify-center">
                <Text className="text-white text-xs font-bold">{archived.length}</Text>
              </View>
            </View>
            <View className="flex-1 min-w-0">
              <Text className="font-bold text-slate-900 text-[15px]">Arquivadas</Text>
              <Text className="text-[13px] text-slate-500">Fora das escolhas e do saldo</Text>
            </View>
          </Pressable>
          {archivedOpen
            ? archived.map((acc) => (
                <View key={acc.id} className="flex-row items-center gap-3 px-4 py-3 border-t border-slate-100">
                  <View className="flex-1 min-w-0">
                    <Text className="font-semibold text-slate-500" numberOfLines={1}>{acc.name}</Text>
                    <Text className="text-xs text-slate-400">{TYPE_LABELS[acc.type] ?? acc.type}</Text>
                  </View>
                  <Pressable
                    onPress={() => doUnarchive(acc)}
                    accessibilityRole="button"
                    accessibilityLabel={`Desarquivar ${acc.name}`}
                    style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
                    className="bg-emerald-50 rounded-full px-3 py-1.5"
                  >
                    <Text className="text-emerald-700 font-semibold text-[13px]">{ICONS.check} Desarquivar</Text>
                  </Pressable>
                </View>
              ))
            : null}
        </Card>
      ) : null}

    </Screen>
  );
}
