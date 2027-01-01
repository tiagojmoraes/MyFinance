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
import { View, Text, Pressable, TextInput } from 'react-native';
import { router } from 'expo-router';
import { theme } from '../src/theme';
import { Screen, Button, Select, CountBadge } from '../src/components/ui';
import { Feather, Ionicons, MaterialCommunityIcons } from '../src/components/icons';
import { ICONS } from '../src/theme/icons';
import { Group } from '../src/components/Group';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../src/lib/toast';
import { formatBRL } from '../src/lib/money';
import { todaySP, addDays } from '../src/lib/dates';
import type { CategoryOption } from '../src/components/CategorySelect';
import { mapPluggyAccountType, type PluggyAccount, type PluggyAccountLink, type PluggyInvestment } from '../src/services/PluggyService';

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
          <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={21} color="#64748b" />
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
  const [accounts, setAccounts] = React.useState<PluggyAccount[]>([]);
  const [investments, setInvestments] = React.useState<PluggyInvestment[]>([]);
  const [links, setLinks] = React.useState<Record<string, PluggyAccountLink>>({});
  const [localAccounts, setLocalAccounts] = React.useState<Array<{ id: string; label: string }>>([]);
  // v168 — investimento só liga em poupança: o seletor de destino do
  // investimento oferece só as poupanças (não todas as contas).
  const [localSavings, setLocalSavings] = React.useState<Array<{ id: string; label: string }>>([]);
  const [localCards, setLocalCards] = React.useState<Array<{ id: string; label: string }>>([]);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [syncing, setSyncing] = React.useState(false);
  const [tested, setTested] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  // 2026-12-31 — seletor de vínculo só abre ao tocar na linha da conta.
  const [editingId, setEditingId] = React.useState<string | null>(null);
  // 2026-12-31 — quadrado aberto da grade de Contas conectadas: um só
  // por vez (que nem Orçamento); parado ~3,5s recolhe, dedo segura.
  const [openGroup, setOpenGroup] = React.useState<string | null>(null);
  const [groupHolding, setGroupHolding] = React.useState(false);
  const scrollEndRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const onBancosScroll = React.useCallback(() => {
    setGroupHolding(true);
    if (scrollEndRef.current) clearTimeout(scrollEndRef.current);
    scrollEndRef.current = setTimeout(() => setGroupHolding(false), 700);
  }, []);
  React.useEffect(() => {
    if (!openGroup || groupHolding || editingId) return;
    const timer = setTimeout(() => setOpenGroup(null), 3500);
    return () => clearTimeout(timer);
  }, [openGroup, groupHolding, editingId]);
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
    const [cfg, savedLinks, accs, cards, cats] = await Promise.all([
      svc.pluggy.getConfig(),
      svc.pluggy.getAccountLinks(),
      svc.form.loadAllAndSavingsAccounts(),
      svc.form.loadCards(),
      svc.form.loadCategories(),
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

  const setLink = async (pluggyAccountId: string, kind: 'account' | 'card' | 'investment', localId: string, label: string, balance?: number | null) => {
    // Conta/cartão já nasce com o saldo da sincronização (2026-12-31).
    const next = {
      ...links,
      [pluggyAccountId]: {
        kind, localId, label,
        ...(balance != null ? { balanceCents: Math.round(balance * 100) } : {}),
      },
    };
    setLinks(next);
    await services.pluggy.saveAccountLinks(next);
  };

  /** v201.1 — "Não quero vincular": decisão explícita, diferente de
   *  ainda não ter decidido (que acende a bolinha vermelha). Sem decisão
   *  não é escolha: não entra no seletor (2026-12-31, palavra do Tiago). */
  const decline = async (pluggyAccountId: string) => {
    const next = {
      ...links,
      [pluggyAccountId]: { kind: 'declined' as const, localId: '', label: 'Não quero vincular' },
    };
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

  /** 2026-12-31 — Contas conectadas em quadrados (print aprovado):
   *  grade lado a lado, um quadrado por conta do app vinculada, mais
   *  "Não quero vincular" e, havendo, "Sem decisão" vermelho no topo.
   *  Clicou, expande embaixo da grade em colunas; um só aberto. */
  type FoundItem = {
    id: string;
    name: string;
    col2: string;
    undecided: boolean;
    groupKey: string;
    groupLabel: string;
    kind: 'account' | 'card' | 'investment' | 'declined' | 'undecided' | 'nodest';
    children?: React.ReactNode;
  };
  const fullLinkLabel = (link: PluggyAccountLink): string => {
    const pool = link.kind === 'card' ? localCards : link.kind === 'investment' ? localSavings : localAccounts;
    return pool.find((o) => o.id === link.localId)?.label
      ?? localAccounts.find((o) => o.id === link.localId)?.label
      ?? link.label;
  };
  const foundItems: FoundItem[] = [
    ...accounts.map((acc): FoundItem => {
      const mapped = mapPluggyAccountType(acc.type);
      const link = links[acc.id];
      const col2 = `${mapped === 'CREDIT' ? 'Cartão' : typeLabel(acc.type)}${acc.balance != null ? ` · ${formatBRL(Math.round(acc.balance * 100))}` : ''}`;
      if (!mapped) {
        return {
          id: acc.id, name: acc.name, col2, undecided: false,
          groupKey: '__nodest__', groupLabel: 'Sem destino no app', kind: 'nodest',
          children: <Text className="text-xs text-slate-500">Esta conta não tem destino no MyFinance e será ignorada na sincronização.</Text>,
        };
      }
      const isCard = mapped === 'CREDIT';
      const label = link && link.kind !== 'declined' ? fullLinkLabel(link) : null;
      return {
        id: acc.id, name: isCard && label?.match(/••\d+$/) ? `${acc.name} ${label.match(/••\d+$/)![0]}` : acc.name, col2,
        undecided: !link,
        groupKey: !link ? '__undecided__' : link.kind === 'declined' ? '__declined__' : (label ?? '').replace(/\s••\d+$/, ''),
        groupLabel: !link ? 'Sem decisão' : link.kind === 'declined' ? 'Não quero vincular' : (label ?? '').replace(/\s••\d+$/, ''),
        kind: !link ? 'undecided' : link.kind === 'declined' ? 'declined' : isCard ? 'card' : 'account',
        children: (
          <Select
            label={isCard ? 'Cartão no MyFinance' : 'Conta no MyFinance'}
            items={isCard ? cardOptions : accountOptions}
            selectedId={link?.kind === 'declined' ? '__declined__' : link ? link.localId : null}
            emptyLabel="Escolher"
            onSelect={(id) => {
              setEditingId(null);
              if (id === '__declined__') { void decline(acc.id); return; }
              const dest = (isCard ? localCards : localAccounts).find((c) => c.id === id);
              if (dest) void setLink(acc.id, isCard ? 'card' : 'account', dest.id, dest.label, acc.balance);
            }}
          />
        ),
      };
    }),
    ...investments.map((inv): FoundItem => {
      const link = links[inv.id];
      const col2 = `${inv.subtype ?? inv.type ?? 'Investimento'}${inv.balance != null ? ` · ${formatBRL(Math.round(inv.balance * 100))}` : ''}`;
      const label = link && link.kind !== 'declined' ? fullLinkLabel(link) : null;
      return {
        id: inv.id, name: inv.name, col2,
        undecided: !link,
        groupKey: !link ? '__undecided__' : link.kind === 'declined' ? '__declined__' : (label ?? ''),
        groupLabel: !link ? 'Sem decisão' : link.kind === 'declined' ? 'Não quero vincular' : (label ?? ''),
        kind: !link ? 'undecided' : link.kind === 'declined' ? 'declined' : 'investment',
        children: (
          <>
            <Select
              label="Poupança no MyFinance"
              items={savingsOptions}
              selectedId={link?.kind === 'declined' ? '__declined__' : link ? link.localId : null}
              emptyLabel="Escolher"
              onSelect={(id) => {
                setEditingId(null);
                if (id === '__declined__') { void decline(inv.id); return; }
                if (id) void setInvestmentLink(inv, id);
              }}
            />
            {localSavings.length === 0 ? (
              <Text className="text-xs text-slate-500 mt-1">Cadastre uma poupança em Contas para vincular este investimento — investimento só liga em poupança.</Text>
            ) : null}
          </>
        ),
      };
    }),
  ];
  const foundGroups = (() => {
    const byKey = new Map<string, { key: string; label: string; sub: string; items: FoundItem[] }>();
    for (const item of foundItems) {
      const group = byKey.get(item.groupKey) ?? { key: item.groupKey, label: item.groupLabel, sub: '', items: [] };
      group.items.push(item);
      byKey.set(item.groupKey, group);
    }
    for (const group of byKey.values()) {
      group.sub =
        group.key === '__undecided__' ? 'precisa decidir'
        : group.key === '__declined__' ? 'decisão tomada'
        : group.key === '__nodest__' ? 'ignorado na sincronização'
        : group.items.every((i) => i.kind === 'investment') ? 'poupança no MyFinance'
        : group.items.some((i) => i.kind === 'account') ? 'conta no MyFinance'
        : 'cartão no MyFinance';
    }
    const rank = (key: string) => key === '__undecided__' ? 0 : key === '__declined__' ? 2 : key === '__nodest__' ? 3 : 1;
    return [...byKey.values()].sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label, 'pt-BR'));
  })();
  const openFoundGroup = foundGroups.find((g) => g.key === openGroup) ?? null;

  return (
    <Screen hero={hero} onScroll={onBancosScroll}>
      {loaded ? (
        <Group
          icon={<Feather name="settings" size={21} color="#92600A" />}
          title="Configurações"
          summary={configured ? `${itemIdsCount} ${itemIdsCount === 1 ? 'banco conectado' : 'bancos conectados'}` : 'Toque para configurar'}
          count={itemIdsCount}
          defaultOpen={!configured}
        >
          <SecretField label="Endereço do servidor" value={proxyUrl} onChangeText={setProxyUrl} placeholder="https://seu-servidor.workers.dev" />
          <View className="gap-1">
            <Text className={`text-sm font-medium ${theme.textMuted}`}>Senha do servidor</Text>
            <View className="flex-row items-center gap-2">
              <TextInput
                className={`flex-1 ${theme.surface} ${theme.border} border rounded-xl px-3 py-2.5 ${theme.text} text-base`}
                value={proxyKey}
                onChangeText={setProxyKey}
                placeholder="Senha do servidor"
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
                <Ionicons name={showKey ? 'eye-off-outline' : 'eye-outline'} size={21} color="#64748b" />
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
          <View className="flex-row gap-[9px] mt-1">
            <View className="flex-1">
              <Button label="Salvar" onPress={saveAll} loading={busy || syncing} />
            </View>
            <View className="flex-1">
              <Button
                label="Testar conexão"
                variant="outline"
                outlineClass="bg-[#FEF3C7] border border-[#F59E0B]"
                outlineTextClass="text-[#92600A]"
                onPress={testConnection}
                loading={busy}
              />
            </View>
          </View>
          {saveStep ? <Text className="text-xs text-slate-700">{saveStep}</Text> : null}
        </Group>
      ) : null}

      {loaded ? (
        <Group
          key={`contas-${tested}`}
          icon={<MaterialCommunityIcons name="bank" size={21} color="#92600A" />}
          title="Contas conectadas"
          summary={
            !tested
              ? 'Carregando…'
              : accounts.length === 0
                ? 'Nenhuma conta encontrada'
                : `${linkedCount} ${linkedCount === 1 ? 'vinculada' : 'vinculadas'}${undecidedCount > 0 ? ` · ${undecidedCount} sem decisão` : ''}`
          }
          count={accounts.length}
          defaultOpen={!tested || hasUnlinked}
        >
          {!tested ? (
            <Text className="text-sm text-slate-500 py-2">Carregando…</Text>
          ) : foundItems.length === 0 ? (
            <Text className="text-sm text-slate-500 py-2">Confira os códigos dos bancos e se os bancos estão conectados na sincronização.</Text>
          ) : (
            <View
              className="mt-2"
              onTouchStart={() => setGroupHolding(true)}
              onTouchEnd={() => setGroupHolding(false)}
              onTouchCancel={() => setGroupHolding(false)}
            >
              <View className="flex-row flex-wrap gap-3">
                {foundGroups.map((group) => {
                  const open = openGroup === group.key;
                  const undecidedGroup = group.key === '__undecided__';
                  return (
                    <Pressable
                      key={group.key}
                      onPress={() => { setEditingId(null); setOpenGroup(open ? null : group.key); }}
                      accessibilityRole="button"
                      accessibilityLabel={`${group.label}, ${group.items.length} — tocar para ${open ? 'recolher' : 'expandir'}`}
                      accessibilityState={{ expanded: open }}
                      className="relative rounded-[18px] border p-4 active:opacity-70"
                      style={{
                        flexBasis: '47%', flexGrow: 1, maxWidth: '49%', minHeight: 92,
                        borderColor: undecidedGroup ? '#991B1B' : open ? '#047857' : '#E7E0CF',
                        backgroundColor: undecidedGroup ? '#FEF2F2' : open ? '#ECFDF5' : '#FFFFFF',
                      }}
                    >
                      <CountBadge count={group.items.length} variant="alert" />
                      <Text
                        className={`text-[15px] font-bold leading-5 ${undecidedGroup ? 'text-[#991B1B]' : 'text-slate-900'}`}
                        numberOfLines={2}
                      >
                        {group.label}
                      </Text>
                      <Text className="text-xs text-slate-500 mt-1" numberOfLines={1}>{group.sub}</Text>
                    </Pressable>
                  );
                })}
              </View>
              {openFoundGroup ? (
                <View className="mt-3 -mx-[14px] rounded-[18px] border" style={{ borderColor: '#E7E0CF' }}>
                  {openFoundGroup.items.map((item, idx) => (
                    <View
                      key={item.id}
                      className="px-4 py-3"
                      style={{
                        backgroundColor: '#FFFDF7',
                        borderTopWidth: idx === 0 ? 0 : 1,
                        borderTopColor: '#F1EAD9',
                        borderTopLeftRadius: idx === 0 ? 18 : 0,
                        borderTopRightRadius: idx === 0 ? 18 : 0,
                        borderBottomLeftRadius: idx === openFoundGroup.items.length - 1 ? 18 : 0,
                        borderBottomRightRadius: idx === openFoundGroup.items.length - 1 ? 18 : 0,
                      }}
                    >
                      <Pressable
                        onPress={() => setEditingId((cur) => (cur === item.id ? null : item.id))}
                        accessibilityRole="button"
                        accessibilityLabel={`${item.name} — tocar para ${item.undecided ? 'decidir o vínculo' : 'trocar o vínculo'}`}
                        className="flex-row items-center gap-2 active:opacity-70"
                      >
                        <Text
                          className={`text-[13.5px] font-bold ${item.undecided ? 'text-[#991B1B]' : 'text-slate-900'}`}
                          style={{ flex: 1 }}
                          numberOfLines={1}
                        >
                          {item.name}
                        </Text>
                        <Text className="text-[12.5px] font-semibold text-slate-600 text-right" numberOfLines={1}>
                          {item.col2}
                        </Text>
                      </Pressable>
                      {editingId === item.id ? <View className="mt-2 mb-1">{item.children}</View> : null}
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
          )}
        </Group>
      ) : null}
    </Screen>
  );
}
