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
 * Salvar faz tudo (salva + testa + sincroniza); Revisar vem antes de
 * Sincronizar, na ordem lógica de leitura.
 */

import React from 'react';
import { View, Text } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { router } from 'expo-router';
import { Screen, Card, Button, TextField, Select, EmptyState, SectionTitle } from '../src/components/ui';
import { Group } from '../src/components/Group';
import { useDataEffect } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../lib/toast';
import { formatBRL } from '../src/lib/money';
import { ymdToBr, spDateOfIso } from '../src/lib/dates';
import { loadAccounts, loadCards, loadCategories } from '../src/lib/formOptions';
import type { CategoryOption } from '../src/components/CategorySelect';
import { mapPluggyAccountType, type PluggyAccount, type PluggyAccountLink, type PluggyInvestment } from '../src/services/PluggyService';

/** Hora local (SP, UTC-3) de um instante ISO-UTC — mesmo padrão de spDateOfIso. */
const spTimeOfIso = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 16);
  return new Date(d.getTime() - 3 * 3600 * 1000).toISOString().slice(11, 16);
};

export default function BancosConectarScreen() {
  const services = useDataEffect();
  const bump = useAppStore((s) => s.bump);
  const [proxyUrl, setProxyUrl] = React.useState('');
  const [proxyKey, setProxyKey] = React.useState('');
  const [itemIdsText, setItemIdsText] = React.useState('');
  const [accounts, setAccounts] = React.useState<PluggyAccount[]>([]);
  const [investments, setInvestments] = React.useState<PluggyInvestment[]>([]);
  const [links, setLinks] = React.useState<Record<string, PluggyAccountLink>>({});
  const [localAccounts, setLocalAccounts] = React.useState<Array<{ id: string; label: string }>>([]);
  const [localCards, setLocalCards] = React.useState<Array<{ id: string; label: string }>>([]);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [lastSync, setLastSync] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [syncing, setSyncing] = React.useState(false);
  const [tested, setTested] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const autoTestStateRef = React.useRef<'idle' | 'running' | 'done'>('idle');

  const persistConfig = async () => {
    const itemIds = itemIdsText.split(',').map((s) => s.trim()).filter(Boolean);
    await services.pluggy.saveConfig({ proxyUrl, proxyKey, itemIds });
  };

  /** Busca contas e investimentos da Pluggy (lê a configuração salva). */
  const runTest = async () => {
    setBusy(true);
    try {
      const accs = await services.pluggy.testConnection();
      setAccounts(accs);
      // Investimentos são busca separada; item sem o produto não devolve nada.
      const invs = await services.pluggy.listAllInvestments().catch(() => [] as PluggyInvestment[]);
      setInvestments(invs);
      setTested(true);
      return accs.length;
    } finally {
      setBusy(false);
    }
  };

  const testConnection = async () => {
    try {
      await persistConfig();
      const n = await runTest();
      showToast(`${n} conta(s) encontrada(s) na Pluggy`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  /** v111 — Salvar faz tudo: salva, testa e já sincroniza. */
  const saveAll = async () => {
    try {
      await persistConfig();
      showToast('Configuração dos bancos salva');
      await runTest();
      await syncNow();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const openUrl = async (url: string) => {
    await WebBrowser.openBrowserAsync(url);
  };

  /** v107 — sincronização em 1 toque (só os novos entram sozinhos). */
  const syncNow = async () => {
    setSyncing(true);
    try {
      const res = await services.pluggy.syncNow(categories);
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
      loadAccounts(svc.db),
      loadCards(svc.db),
      loadCategories(svc.db),
      svc.pluggy.getLastSyncAt(),
    ]);
    setProxyUrl(cfg.proxyUrl);
    setProxyKey(cfg.proxyKey);
    setItemIdsText(cfg.itemIds.join(', '));
    setLinks(savedLinks);
    setLocalAccounts(accs);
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

  const typeLabel = (type: string) => {
    const mapped = mapPluggyAccountType(type);
    if (mapped === 'CHECKING') return 'Conta corrente';
    if (mapped === 'SAVINGS') return 'Poupança';
    if (mapped === 'ACCOUNT') return 'Conta';
    if (mapped === 'CREDIT') return 'Cartão de crédito';
    return `Tipo ${type} (sem destino no app)`;
  };

  const itemIdsCount = itemIdsText.split(',').map((s) => s.trim()).filter(Boolean).length;
  const configured = proxyUrl !== '' && proxyKey !== '' && itemIdsCount > 0;
  const linkedCount = [...accounts, ...investments].filter((a) => links[a.id]).length;
  const hasUnlinked =
    tested &&
    (accounts.some((a) => mapPluggyAccountType(a.type) && !links[a.id]) ||
      investments.some((i) => !links[i.id]));
  const lastSyncText = lastSync
    ? `Última sincronização: ${ymdToBr(spDateOfIso(lastSync))} às ${spTimeOfIso(lastSync)} — só entram os lançamentos novos; o resto aparece na revisão.`
    : 'Nunca sincronizado — a primeira sincronização busca os últimos 30 dias.';

  return (
    <Screen title="Bancos (Open Finance)">
      <Card className="gap-3">
        <Text className="text-sm text-slate-700">
          Sincronização gratuita para você, pelo Meu Pluggy (até 5 bancos). Os bancos são conectados no site do Meu Pluggy; aqui você só cola os códigos e liga cada conta ao MyFinance.
        </Text>
        <Text className="text-xs text-slate-500">
          1) Crie a conta em meu.pluggy.ai e conecte os bancos. 2) No painel da Pluggy, ative o conector MeuPluggy e, na Demo, conecte o MeuPluggy — cada banco vira um item; copie o itemId de cada um. 3) Cole os itemIds abaixo, separados por vírgula. 4) Suba o Worker (pluggy-proxy/README.md) e cole a URL e a senha dele.
        </Text>
        <Button label="Abrir o Meu Pluggy" variant="outline" onPress={() => openUrl('https://meu.pluggy.ai')} />
        <Button label="Abrir o painel da Pluggy" variant="outline" onPress={() => openUrl('https://dashboard.pluggy.ai')} />
      </Card>

      {loaded ? (
        <Group
          icon="🔌"
          title="Configurações Open Finance"
          summary={configured ? `${itemIdsCount} banco(s) · proxy configurado` : 'Toque para configurar'}
          defaultOpen={!configured}
        >
          <TextField label="URL do proxy (Worker)" value={proxyUrl} onChangeText={setProxyUrl} placeholder="https://myfinance-pluggy-proxy.seu-dominio.workers.dev" autoCapitalize="none" autoCorrect={false} />
          <TextField label="Senha do proxy (PROXY_KEY)" value={proxyKey} onChangeText={setProxyKey} placeholder="A senha que você inventou no deploy" autoCapitalize="none" autoCorrect={false} />
          <TextField label="ItemIds dos bancos (separados por vírgula)" value={itemIdsText} onChangeText={setItemIdsText} placeholder="id-do-inter, id-do-itau, id-do-nubank" multiline autoCapitalize="none" autoCorrect={false} />
          <Button label="Salvar" onPress={saveAll} loading={busy || syncing} />
          <Text className="text-xs text-slate-500">Salvar já testa a conexão e sincroniza os lançamentos novos.</Text>
          <Button label="Testar conexão" variant="outline" onPress={testConnection} loading={busy} />
          <Text className="text-xs text-slate-500">
            A chave secreta da Pluggy fica só no Worker — ela nunca entra no app.
          </Text>
        </Group>
      ) : null}

      <Card className="gap-3 mt-3">
        <Button label="Revisar e importar lançamentos" onPress={() => router.push('/pluggy-revisao')} />
        <Button label="Sincronizar agora" variant="outline" onPress={syncNow} loading={syncing} />
        <Text className="text-xs text-slate-500">{lastSyncText}</Text>
      </Card>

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
                : `${accounts.length} conta(s) · ${linkedCount} vinculada(s)`
          }
          defaultOpen={!tested || hasUnlinked}
        >
          <SectionTitle>Contas encontradas</SectionTitle>
          {!tested ? (
            <EmptyState icon="🏦" title="Contas ainda não carregadas" hint="Elas carregam sozinhas ao entrar na tela; se falhar, confira a configuração e toque em Testar conexão." />
          ) : accounts.length === 0 ? (
            <EmptyState icon="🏦" title="Nenhuma conta" hint="Confira os itemIds e se os bancos estão conectados no Meu Pluggy." />
          ) : (
            accounts.map((acc) => {
              const mapped = mapPluggyAccountType(acc.type);
              const link = links[acc.id];
              return (
                <Card key={acc.id} className="gap-3 mb-2">
                  <View>
                    <Text className="font-semibold text-slate-900">{acc.name}</Text>
                    <Text className="text-xs text-slate-500">
                      {typeLabel(acc.type)}
                      {acc.balance != null ? ` · saldo ${formatBRL(Math.round(Math.abs(acc.balance) * 100))}` : ''}
                    </Text>
                  </View>
                  {mapped === 'CREDIT' ? (
                    <Select
                      label="Cartão no MyFinance"
                      items={localCards}
                      selectedId={link?.kind === 'card' ? link.localId : null}
                      onSelect={(id) => {
                        const card = localCards.find((c) => c.id === id);
                        if (card) void setLink(acc.id, 'card', card.id, card.label);
                      }}
                    />
                  ) : mapped ? (
                    <Select
                      label="Conta no MyFinance"
                      items={localAccounts}
                      selectedId={link?.kind === 'account' ? link.localId : null}
                      onSelect={(id) => {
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
            <EmptyState icon="📈" title="Nenhum investimento" hint="A Pluggy não devolveu investimentos para estes bancos." />
          ) : (
            investments.map((inv) => {
              const link = links[inv.id];
              return (
                <Card key={inv.id} className="gap-3 mb-2">
                  <View>
                    <Text className="font-semibold text-slate-900">{inv.name}</Text>
                    <Text className="text-xs text-slate-500">
                      Investimento{inv.subtype ? ` · ${inv.subtype}` : inv.type ? ` · ${inv.type}` : ''}
                      {inv.balance != null ? ` · saldo ${formatBRL(Math.round(Math.abs(inv.balance) * 100))}` : ''}
                      {inv.amountOriginal != null ? ` · investido ${formatBRL(Math.round(Math.abs(inv.amountOriginal) * 100))}` : ''}
                      {inv.amountProfit != null ? ` · lucro ${formatBRL(Math.round(Math.abs(inv.amountProfit) * 100))}` : ''}
                    </Text>
                  </View>
                  <Select
                    label="Conta no MyFinance"
                    items={localAccounts}
                    selectedId={link?.kind === 'investment' ? link.localId : null}
                    onSelect={(id) => {
                      const account = localAccounts.find((a) => a.id === id);
                      if (account) void setLink(inv.id, 'investment', account.id, account.label);
                    }}
                  />
                </Card>
              );
            })
          )}
        </Group>
      ) : null}
    </Screen>
  );
}
