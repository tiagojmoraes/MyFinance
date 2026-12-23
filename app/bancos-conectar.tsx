/**
 * Tela Bancos (Open Finance) — v105: conexão gratuita para 1 usuário via
 * Meu Pluggy (até 5 bancos, sem custo).
 *
 * Como funciona (guia oficial de uso pessoal da Pluggy): os bancos são
 * conectados NO Meu Pluggy (meu.pluggy.ai), fora do app; no painel da Pluggy
 * a Demo conecta o MeuPluggy e cada banco vira um item — o itemId é copiado
 * para cá. O CLIENT_SECRET mora SÓ no Worker (pluggy-proxy/); o app nunca o
 * vê. O widget Connect, no caminho pessoal, roda na Demo do painel — por
 * isso esta tela abre o painel no navegador em vez de embutir o widget
 * (não há na documentação um retorno de itemId para navegador externo).
 *
 * Esta tela: salva a URL/chave do proxy e os itemIds (SecureStore), testa a
 * conexão listando as contas e liga cada conta da Pluggy a uma conta/cartão
 * do MyFinance. A busca e a importação chegam nas v106/v107.
 *
 * v111: configuração e contas conectadas em cards recolhíveis (Group); ao
 * entrar na tela com a configuração já salva, as contas carregam sozinhas;
 * Salvar faz tudo (salva + testa + sincroniza); Revisar é o único ponto de
 * atualização (v158: o botão "Sincronizar agora" saiu — a Revisão já busca
 * os últimos 30 dias na hora de abrir).
 *
 * v135: Salvar mostra o passo atual; senha mascarada com olhinho; saldos e
 * lucros sem Math.abs (negativo aparece com sinal, prejuízo não vira
 * "lucro"); título "Bancos", passo a passo recolhível sem jargão e com os
 * endereços em botões; um campo de código por banco (Inter, Itaú, Nubank),
 * com busca por banco — um código errado não quebra os outros e a tela diz
 * qual banco falhou; Revisar depois de "Contas conectadas".
 *
 * v141: fim do texto grande do topo e da seção "Passo a passo" (com os
 * botões de abrir os sites da Pluggy); olho de mostrar/esconder em todos
 * os campos de Configurações (endereço do servidor e os 3 códigos).
 *
 * v168: investimento (de QUALQUER banco, não só Nubank) só liga em
 * POUPANÇA — o seletor de destino do investimento oferece só as
 * poupanças — e o saldo buscado fica guardado junto com o vínculo, para
 * a poupança mostrar o saldo da Pluggy. Cartão de crédito e conta de
 * débito não mudam em nada (Revisão e importação intactas).
 *
 * v170: ao abrir, a tela usa a rotina unificada (syncAll) — a mesma da
 * Revisão — e usa só contas e investimentos; vincular continua aqui,
 * do mesmo jeito.
 */

import React from 'react';
import { View, Text, Pressable, TextInput, Share } from 'react-native';
import { router } from 'expo-router';
import { theme } from '../src/theme';
import { Screen, Card, Button, Select, EmptyState, SectionTitle } from '../src/components/ui';
import { ICONS } from '../src/theme/icons';
import { Group } from '../src/components/Group';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../lib/toast';
import { formatBRL } from '../src/lib/money';
import { ymdToBr, spDateOfIso, todaySP, addDays } from '../src/lib/dates';
import { loadAllAndSavingsAccounts, loadCards, loadCategories } from '../src/lib/formOptions';
import type { CategoryOption } from '../src/components/CategorySelect';
import { mapPluggyAccountType, type PluggyAccount, type PluggyAccountLink, type PluggyInvestment } from '../src/services/PluggyService';

/** Hora local (SP, UTC-3) de um instante ISO-UTC — mesmo padrão de spDateOfIso. */
const spTimeOfIso = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 16);
  return new Date(d.getTime() - 3 * 3600 * 1000).toISOString().slice(11, 16);
};

/**
 * v141 — campo mascarado com olhinho, mesmo padrão da senha do servidor:
 * endereço do servidor e códigos dos bancos ficam escondidos por padrão,
 * cada um com seu olho para mostrar.
 */
function SecretField({ label, value, onChangeText, placeholder }: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
}) {
  const [show, setShow] = React.useState(false);
  return (
    <View className="gap-1">
      <Text className={`text-sm font-medium ${theme.textMuted}`}>{label}</Text>
      <View className="flex-row items-center gap-2">
        <TextInput
          className={`flex-1 ${theme.surface} ${theme.border} border rounded-xl px-3 py-2.5 ${theme.text} text-base`}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor="#94a3b8"
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry={!show}
        />
        <Pressable
          onPress={() => setShow((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={show ? `Esconder ${label}` : `Mostrar ${label}`}
          className="px-2 py-2"
        >
          <Text className="text-xl">{show ? '🙈' : '👁️'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function BancosConectarScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [proxyUrl, setProxyUrl] = React.useState('');
  const [proxyKey, setProxyKey] = React.useState('');
  const [showKey, setShowKey] = React.useState(false);
  // v135 — um campo por banco; o armazenamento continua sendo a lista de
  // códigos (itemIds), na ordem Inter, Itaú, Nubank. Códigos além dos 3
  // bancos ficam guardados em extraItemIds (sem campo na tela) para não se
  // perderem ao salvar.
  const [itemIdInter, setItemIdInter] = React.useState('');
  const [itemIdItau, setItemIdItau] = React.useState('');
  const [itemIdNubank, setItemIdNubank] = React.useState('');
  const [extraItemIds, setExtraItemIds] = React.useState<string[]>([]);
  const [failedBanks, setFailedBanks] = React.useState<string[]>([]);
  const [saveStep, setSaveStep] = React.useState<string | null>(null);
  // v201.1 — diagnóstico temporário: retorno cru da integração (remover
  // junto com PluggyService.rawDiagnostic depois da análise).
  const [rawText, setRawText] = React.useState<string | null>(null);
  const [rawLoading, setRawLoading] = React.useState(false);
  const [accounts, setAccounts] = React.useState<PluggyAccount[]>([]);
  const [investments, setInvestments] = React.useState<PluggyInvestment[]>([]);
  const [links, setLinks] = React.useState<Record<string, PluggyAccountLink>>({});
  const [localAccounts, setLocalAccounts] = React.useState<Array<{ id: string; label: string }>>([]);
  // v168 — investimento só liga em poupança: o seletor de destino do
  // investimento oferece só as poupanças (não todas as contas).
  const [localSavings, setLocalSavings] = React.useState<Array<{ id: string; label: string }>>([]);
  const [localCards, setLocalCards] = React.useState<Array<{ id: string; label: string }>>([]);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [lastSync, setLastSync] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [syncing, setSyncing] = React.useState(false);
  const [tested, setTested] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const autoTestStateRef = React.useRef<'idle' | 'running' | 'done'>('idle');

  const bankItemIds = (): Array<{ label: string; itemId: string }> => [
    { label: 'Inter', itemId: itemIdInter.trim() },
    { label: 'Itaú', itemId: itemIdItau.trim() },
    { label: 'Nubank', itemId: itemIdNubank.trim() },
  ].filter((b) => b.itemId !== '');

  const persistConfig = async () => {
    const itemIds = [...bankItemIds().map((b) => b.itemId), ...extraItemIds];
    await services.pluggy.saveConfig({ proxyUrl, proxyKey, itemIds });
  };

  /** v170 — rotina unificada (syncAll): busca tudo de uma vez — contas e
   *  cartões, investimentos (com o saldo guardado dos vinculados
   *  atualizado) e a revisão dos últimos 30 dias. A tela usa só contas e
   *  investimentos (para vincular); a revisão fica para a tela de Revisão.
   *  v135 — busca por banco: um código errado não quebra os outros; os
   *  bancos que falharam voltam em `failed` para a tela dizer quais são. */
  const runTest = async () => {
    setBusy(true);
    try {
      const dateTo = todaySP();
      const dateFrom = addDays(dateTo, -30);
      const res = await services.pluggy.syncAll(dateFrom, dateTo, categories, { force: true });
      const failed = res.failedItemIds.map((id) => bankItemIds().find((b) => b.itemId === id)?.label ?? 'Banco');
      setAccounts(res.accounts);
      setFailedBanks(failed);
      setInvestments(res.investments);
      setLinks(await services.pluggy.getAccountLinks());
      setTested(true);
      return { count: res.accounts.length, failed, review: res.review, dateFrom };
    } finally {
      setBusy(false);
    }
  };

  const testConnection = async () => {
    try {
      await persistConfig();
      const { count, failed } = await runTest();
      showToast(
        failed.length
          ? `${count} conta(s) encontrada(s) — ${failed.join(', ')}: não foi possível buscar, confira o código`
          : `${count} conta(s) encontrada(s) na sincronização`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v111 — Salvar faz tudo: salva, testa e já sincroniza.
   *  v135 — mostra o passo atual, na ordem real das operações, e só diz
   *  "pronto" no fim (antes avisava que salvou antes de testar). */
  const saveAll = async () => {
    try {
      setSaveStep('Salvando…');
      await persistConfig();
      setSaveStep('Buscando contas…');
      const tested = await runTest();
      setSaveStep('Sincronizando…');
      // Reaproveita a revisão que o syncAll acabou de buscar: sincronizar
      // de novo aqui era a segunda busca completa no mesmo toque.
      await syncNow({ items: tested.review.items, dateFrom: tested.dateFrom });
      setSaveStep('Pronto');
      setTimeout(() => setSaveStep(null), 4000);
    } catch (err) {
      setSaveStep(null);
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v107 — sincronização em 1 toque (só os novos entram sozinhos). */
  const syncNow = async (prefetched?: { items: Awaited<ReturnType<typeof services.pluggy.syncAll>>['review']['items']; dateFrom: string }) => {
    setSyncing(true);
    try {
      const res = await services.pluggy.syncNow(categories, prefetched);
      setLastSync(await services.pluggy.getLastSyncAt());
      showToast(
        res.errors.length
          ? `${res.created} importado(s) · ${res.errors.length} erro(s): ${res.errors[0]}`
          : `${res.created} novo(s) · ${res.already} já existiam · ${res.matched} conciliados${res.ambiguous ? ` · ${res.ambiguous} ambíguo(s) na revisão` : ''}`
      );
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setSyncing(false);
    }
  };

  useDataEffect(async (svc) => {
    const [cfg, savedLinks, accs, cards, cats, last] = await Promise.all([
      svc.pluggy.getConfig(),
      svc.pluggy.getAccountLinks(),
      loadAllAndSavingsAccounts(svc.db),
      loadCards(svc.db),
      loadCategories(svc.db),
      svc.pluggy.getLastSyncAt(),
    ]);
    setProxyUrl(cfg.proxyUrl);
    setProxyKey(cfg.proxyKey);
    // v135 — os códigos guardados vão para o campo do banco pela posição
    // (a ordem antiga era Inter, Itaú, Nubank); o que passar de 3 fica
    // guardado para não se perder ao salvar.
    setItemIdInter(cfg.itemIds[0] ?? '');
    setItemIdItau(cfg.itemIds[1] ?? '');
    setItemIdNubank(cfg.itemIds[2] ?? '');
    setExtraItemIds(cfg.itemIds.slice(3));
    setLinks(savedLinks);
    setLocalAccounts(accs.all);
    setLocalSavings(accs.savings);
    setLocalCards(cards);
    setCategories(cats);
    setLastSync(last);
    setLoaded(true);
    // v111 — ao entrar na tela com a configuração já salva, as contas
    // carregam sozinhas (sem tocar em Testar conexão). Se falhar, tenta
    // de novo na próxima entrada (não marca como feito).
    if (autoTestStateRef.current === 'idle' && cfg.proxyUrl && cfg.proxyKey && cfg.itemIds.length > 0) {
      autoTestStateRef.current = 'running';
      void runTest()
        .then(() => {
          autoTestStateRef.current = 'done';
        })
        .catch((err) => {
          autoTestStateRef.current = 'idle';
          showToast(err instanceof Error ? err.message : String(err), 'err');
        });
    }
  });

  const setLink = async (pluggyAccountId: string, kind: 'account' | 'card' | 'investment', localId: string, label: string) => {
    const next = { ...links, [pluggyAccountId]: { kind, localId, label } };
    setLinks(next);
    await services.pluggy.saveAccountLinks(next);
  };

  /** Desvincula um item do banco (conta, cartão ou investimento): apaga o
   *  vínculo guardado e o item volta a não ter destino — a sincronização
   *  passa a ignorá-lo. No investimento, o saldo guardado some junto. */
  /** v201.1 — "Não quero vincular": decisão explícita, diferente de
   *  ainda não ter decidido (que acende a bolinha vermelha). */
  const decline = async (pluggyAccountId: string) => {
    const next = {
      ...links,
      [pluggyAccountId]: { kind: 'declined' as const, localId: '', label: 'Não quero vincular' },
    };
    setLinks(next);
    await services.pluggy.saveAccountLinks(next);
  };

  const unlink = async (pluggyAccountId: string) => {
    const next = { ...links };
    delete next[pluggyAccountId];
    setLinks(next);
    await services.pluggy.saveAccountLinks(next);
  };

  /** v168 — vincular o investimento a uma poupança guarda junto o último
   *  saldo buscado na Pluggy (para a poupança mostrar esse saldo). */
  const setInvestmentLink = async (inv: PluggyInvestment, localId: string) => {
    const account = localSavings.find((a) => a.id === localId);
    if (!account) return;
    await services.pluggy.linkInvestment(inv, account.id, account.label);
    setLinks(await services.pluggy.getAccountLinks());
  };

  const typeLabel = (type: string) => {
    const mapped = mapPluggyAccountType(type);
    if (mapped === 'CHECKING') return 'Conta corrente';
    if (mapped === 'SAVINGS') return 'Poupança';
    if (mapped === 'ACCOUNT') return 'Conta';
    if (mapped === 'CREDIT') return 'Cartão de crédito';
    return `Tipo ${type} (sem destino no app)`;
  };

  const cardOptions = React.useMemo(
    () => [...localCards, { id: '__declined__', label: 'Não quero vincular' }],
    [localCards]
  );
  const accountOptions = React.useMemo(
    () => [...localAccounts, { id: '__declined__', label: 'Não quero vincular' }],
    [localAccounts]
  );
  const savingsOptions = React.useMemo(
    () => [...localSavings, { id: '__declined__', label: 'Não quero vincular' }],
    [localSavings]
  );
  const itemIdsCount = bankItemIds().length + extraItemIds.length;
  const configured = proxyUrl !== '' && proxyKey !== '' && itemIdsCount > 0;
  const linkedCount = [...accounts, ...investments].filter(
    (a) => links[a.id] && links[a.id].kind !== 'declined'
  ).length;
  const undecidedCount = tested
    ? [...accounts.filter((a) => mapPluggyAccountType(a.type)), ...investments].filter((a) => !links[a.id]).length
    : 0;
  const hasUnlinked =
    tested &&
    (accounts.some((a) => mapPluggyAccountType(a.type) && !links[a.id]) ||
      investments.some((i) => !links[i.id]));
  const lastSyncText = lastSync
    ? `Última sincronização: ${ymdToBr(spDateOfIso(lastSync))} às ${spTimeOfIso(lastSync)}`
    : 'Nunca sincronizado';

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
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Bancos</Text>
    </View>
  );

  return (
    <Screen hero={hero}>
      {loaded ? (
        <Group
          icon="🔌"
          title="Configurações"
          summary={configured ? `${itemIdsCount} banco(s) · servidor configurado` : 'Toque para configurar'}
          defaultOpen={!configured}
        >
          <SecretField label="Endereço do servidor" value={proxyUrl} onChangeText={setProxyUrl} placeholder="https://myfinance-pluggy-proxy.seu-dominio.workers.dev" />
          <View className="gap-1">
            <Text className={`text-sm font-medium ${theme.textMuted}`}>Senha do servidor</Text>
            <View className="flex-row items-center gap-2">
              <TextInput
                className={`flex-1 ${theme.surface} ${theme.border} border rounded-xl px-3 py-2.5 ${theme.text} text-base`}
                value={proxyKey}
                onChangeText={setProxyKey}
                placeholder="A senha que você inventou no deploy"
                placeholderTextColor="#94a3b8"
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry={!showKey}
              />
              <Pressable
                onPress={() => setShowKey((v) => !v)}
                accessibilityRole="button"
                accessibilityLabel={showKey ? 'Esconder a senha' : 'Mostrar a senha'}
                className="px-2 py-2"
              >
                <Text className="text-xl">{showKey ? '🙈' : '👁️'}</Text>
              </Pressable>
            </View>
          </View>
          <SecretField label="Código do Inter" value={itemIdInter} onChangeText={setItemIdInter} placeholder="Código do Inter" />
          <SecretField label="Código do Itaú" value={itemIdItau} onChangeText={setItemIdItau} placeholder="Código do Itaú" />
          <SecretField label="Código do Nubank" value={itemIdNubank} onChangeText={setItemIdNubank} placeholder="Código do Nubank" />
          {failedBanks.length > 0 ? (
            <Text className="text-xs text-red-600">
              Não foi possível buscar: {failedBanks.join(', ')} — confira o código.
            </Text>
          ) : null}
          <Button label="Salvar" onPress={saveAll} loading={busy || syncing} />
          {saveStep ? (
            <Text className="text-xs text-slate-700">{saveStep}</Text>
          ) : (
            <Text className="text-xs text-slate-500">Salvar já testa a conexão e sincroniza os lançamentos novos.</Text>
          )}
          <Button label="Testar conexão" variant="outline" onPress={testConnection} loading={busy} />
          <Text className="text-xs text-slate-500">
            A chave secreta fica só no servidor — ela nunca entra no app.
          </Text>
        </Group>
      ) : null}

      {loaded ? (
        <Group
          key={`contas-${tested}`}
          icon="🏦"
          title="Contas conectadas"
          summary={
            !tested
              ? 'Carregando…'
              : accounts.length === 0
                ? 'Nenhuma conta encontrada'
                : `${accounts.length} conta(s) · ${linkedCount} vinculada(s)${undecidedCount > 0 ? ` · ${undecidedCount} sem decisão` : ''}`
          }
          defaultOpen={!tested || hasUnlinked}
        >
          <SectionTitle>Contas encontradas</SectionTitle>
          {!tested ? (
            <EmptyState icon="🏦" title="Contas ainda não carregadas" hint="Elas carregam sozinhas ao entrar na tela; se falhar, confira a configuração e toque em Testar conexão." />
          ) : accounts.length === 0 ? (
            <EmptyState icon="🏦" title="Nenhuma conta" hint="Confira os códigos dos bancos e se os bancos estão conectados na sincronização." />
          ) : (
            accounts.map((acc) => {
              const mapped = mapPluggyAccountType(acc.type);
              const link = links[acc.id];
              return (
                <Card key={acc.id} className="gap-3 mb-2">
                  <View>
                    <View className="flex-row items-center gap-2">
                      <Text className="font-semibold text-slate-900">{acc.name}</Text>
                      {!link && mapped ? (
                        <View className="rounded-full bg-rose-600 px-2 py-0.5">
                          <Text className="text-[11px] font-bold text-white">Nova — sem decisão</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text className="text-xs text-slate-500">
                      {typeLabel(acc.type)}
                      {acc.balance != null ? ` · saldo ${formatBRL(Math.round(acc.balance * 100))}` : ''}
                    </Text>
                  </View>
                  {mapped === 'CREDIT' ? (
                    <Select
                      label="Cartão no MyFinance"
                      items={cardOptions}
                      selectedId={link?.kind === 'declined' ? '__declined__' : link?.kind === 'card' ? link.localId : null}
                      allowEmpty
                      emptyLabel="Nova — sem decisão"
                      onSelect={(id) => {
                        if (id == null) { void unlink(acc.id); return; }
                        if (id === '__declined__') { void decline(acc.id); return; }
                        const card = localCards.find((c) => c.id === id);
                        if (card) void setLink(acc.id, 'card', card.id, card.label);
                      }}
                    />
                  ) : mapped ? (
                    <Select
                      label="Conta no MyFinance"
                      items={accountOptions}
                      selectedId={link?.kind === 'declined' ? '__declined__' : link?.kind === 'account' ? link.localId : null}
                      allowEmpty
                      emptyLabel="Nova — sem decisão"
                      onSelect={(id) => {
                        if (id == null) { void unlink(acc.id); return; }
                        if (id === '__declined__') { void decline(acc.id); return; }
                        const account = localAccounts.find((a) => a.id === id);
                        if (account) void setLink(acc.id, 'account', account.id, account.label);
                      }}
                    />
                  ) : (
                    <Text className="text-xs text-slate-500">Esta conta não tem destino no MyFinance e será ignorada na sincronização.</Text>
                  )}
                </Card>
              );
            })
          )}

          <SectionTitle>Investimentos encontrados</SectionTitle>
          {!tested ? (
            <EmptyState icon="📈" title="Nenhum teste ainda" hint="Elas carregam sozinhas ao entrar na tela, junto com as contas." />
          ) : investments.length === 0 ? (
            <EmptyState icon="📈" title="Nenhum investimento" hint="Nenhum investimento encontrado nestes bancos." />
          ) : (
            investments.map((inv) => {
              const link = links[inv.id];
              return (
                <Card key={inv.id} className="gap-3 mb-2">
                  <View>
                    <View className="flex-row items-center gap-2">
                      <Text className="font-semibold text-slate-900">{inv.name}</Text>
                      {!link ? (
                        <View className="rounded-full bg-rose-600 px-2 py-0.5">
                          <Text className="text-[11px] font-bold text-white">Novo — sem decisão</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text className="text-xs text-slate-500">
                      Investimento{inv.subtype ? ` · ${inv.subtype}` : inv.type ? ` · ${inv.type}` : ''}
                      {inv.balance != null ? ` · saldo ${formatBRL(Math.round(inv.balance * 100))}` : ''}
                      {inv.amountOriginal != null ? ` · investido ${formatBRL(Math.round(inv.amountOriginal * 100))}` : ''}
                      {inv.amountProfit != null ? ` · ${inv.amountProfit >= 0 ? 'lucro' : 'prejuízo'} ${formatBRL(Math.round(inv.amountProfit * 100))}` : ''}
                    </Text>
                  </View>
                  <Select
                    label="Poupança no MyFinance"
                    items={savingsOptions}
                    selectedId={link?.kind === 'declined' ? '__declined__' : link?.kind === 'investment' ? link.localId : null}
                    allowEmpty
                    emptyLabel="Novo — sem decisão"
                    onSelect={(id) => {
                      if (id == null) { void unlink(inv.id); return; }
                      if (id === '__declined__') { void decline(inv.id); return; }
                      void setInvestmentLink(inv, id);
                    }}
                  />
                  {localSavings.length === 0 ? (
                    <Text className="text-xs text-slate-500">Cadastre uma poupança em Contas para vincular este investimento — investimento só liga em poupança.</Text>
                  ) : null}
                </Card>
              );
            })
          )}
        </Group>
      ) : null}

      <View className="gap-2 mt-3">
        <Button label="Revisar e importar lançamentos" onPress={() => router.push('/pluggy-revisao')} bg="bg-[#064E3B]" />
        <Text className="text-xs text-slate-500 text-center">{lastSyncText}</Text>
      </View>

      <View className="gap-2 mt-6">
        <Button
          label={rawLoading ? 'Buscando…' : 'Ver retorno da sincronização'}
          loading={rawLoading}
          onPress={async () => {
            setRawLoading(true);
            try {
              setRawText(await services.pluggy.rawDiagnostic());
            } catch (e) {
              showToast(e instanceof Error ? e.message : String(e), 'err');
            } finally {
              setRawLoading(false);
            }
          }}
        />
        {rawText ? (
          <Card className="gap-3">
            <Text className="font-bold text-slate-900">Retorno cru (CPF e conta mascarados)</Text>
            <Text selectable className="text-[11px] text-slate-700" style={{ fontFamily: 'monospace' }}>{rawText}</Text>
            <Button
              label="Compartilhar retorno"
              bg="bg-[#064E3B]"
              onPress={() => { void Share.share({ message: rawText }); }}
            />
          </Card>
        ) : null}
      </View>
    </Screen>
  );
}
