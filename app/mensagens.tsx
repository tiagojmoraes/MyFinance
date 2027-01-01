/**
 * Tela NOTIFICAÇÕES DO BANCO (v71) — captura AUTOMÁTICA, sem copiar/colar.
 *
 * Até a v70 o texto da notificação entrava na mão (colar) — com dezenas de
 * avisos acumulados virou inviável. v71: com a autorização
 * "Acesso às notificações" (tela do sistema Android, pedida pelo botão
 * "Permitir acesso às notificações"), o app captura as NOTIFICAÇÕES DO BANCO
 * direto da barra do aparelho — as que JÁ ESTÃO lá e as que CHEGAREM
 * (atualização em tempo real). Cada uma aparece no GRID com 02 botões:
 *  · "Lançar"  → entra na lista e abre o Novo Lançamento JÁ PREENCHIDO
 *                (débito = despesa, crédito = receita, valor, data e o cartão
 *                pelo final quando a notificação cita);
 *  · "Excluir" → tira a mensagem do grid (a notificação segue na barra).
 * NUNCA cria lançamento sozinho. Onde o Android não deixa ler as notificações
 * de outros apps (iOS/web/Expo Go), a tela explica a limitação — não falha.
 */

import React from 'react';
import { Text, Pressable, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Screen, Card, Button, EmptyState } from '../src/components/ui';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../src/lib/toast';
import { formatBRL } from '../src/lib/money';
import { ymdToBr } from '../src/lib/dates';
import { ICONS } from '../src/theme/icons';
import {
  bankNotificationsSupported,
  getCapturedBankNotifications,
  isBankListenerEnabled,
  openBankListenerSettings,
  removeCapturedBankNotification,
  subscribeBankNotificationsChanged,
} from '../src/lib/bankNotifications';
import { separarCapturadas, type GridBankNotification } from '../src/lib/bankNotificationGrid';
import type { BankMessageRow } from '../src/services/BankMessageService';

/** Janela crescente de renderização: grid e lista montam 25 cada e somam
 *  +25 ao rolar perto do fim. As listas cheias continuam na memória —
 *  contagens e ordem são sempre as das listas inteiras, sem LIMIT na
 *  consulta e sem virtualizar. */
const PAGE = 25;

/** Estado da autorização de leitura das notificações do banco. */
type Permissao = 'verificando' | 'concedida' | 'pendente' | 'sem-suporte';

export default function MensagensScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [msgs, setMsgs] = React.useState<BankMessageRow[]>([]);
  const [bodiesAtivos, setBodiesAtivos] = React.useState<string[]>([]);
  const [capturadas, setCapturadas] = React.useState(
    [] as ReturnType<typeof getCapturedBankNotifications>
  );
  const [permissao, setPermissao] = React.useState<Permissao>('verificando');
  const [deleting, setDeleting] = React.useState<BankMessageRow | null>(null);
  const [busyGridId, setBusyGridId] = React.useState<string | null>(null);
  // recarga ao voltar para a tela (ex.: depois de autorizar no sistema)
  const [focusTick, setFocusTick] = React.useState(0);
  const [visibleCount, setVisibleCount] = React.useState(PAGE);
  // Guarda da janela: o onScroll dispara dezenas de vezes; o ref segura o
  // tamanho atual para o setState só acontecer ao cruzar o limiar do fim
  // (e nunca além do maior total entre grid e lista, que dividem a janela).
  const visibleRef = React.useRef(PAGE);
  // Altura do conteúdo no último crescimento: eventos repetidos perto do
  // fim (antes do re-render) têm a mesma altura e não somam outra página.
  const lastGrowHeightRef = React.useRef(0);

  const load = React.useCallback(async () => {
    // permissão + capturas da barra (nativo, sincrônico e barato)
    setPermissao(
      bankNotificationsSupported()
        ? isBankListenerEnabled()
          ? 'concedida'
          : 'pendente'
        : 'sem-suporte'
    );
    const caps = getCapturedBankNotifications();
    setCapturadas(caps);
    // v201 — auto-importa notificações capturadas com valor para a lista:
    // a notificação da barra (ex.: Pix recebido) entra na lista de lançar
    // sozinha, sem precisar tocar em "Lançar" no grid; sem valor (promo)
    // não entra (ingest devolve motivo e não insere). O dedupe do ingest
    // evita duplicar o que já está na lista ou já virou lançamento.
    // Só as capturas novas entram no ingest, em paralelo (as conhecidas
    // e as sem valor são puladas sem parse/consulta repetidos).
    await services.bankMessages.ingestNew(
      caps.filter((c) => c?.body).map((c) => ({
        sender: c.appName ?? c.appPackage,
        body: c.body,
        receivedAt: c.postTime ? new Date(c.postTime).toISOString() : undefined,
        title: c.title,
      }))
    ).catch(() => {});
    // lista do banco (notificações já importadas, esperando o lançamento)
    const [pending, activeBodies] = await Promise.all([
      services.bankMessages.listPending(),
      services.bankMessages.listActiveBodies(),
    ]);
    setMsgs(pending);
    setBodiesAtivos(activeBodies);
  }, [services]);

  useDataEffect(load, [focusTick]);

  // v71: ao voltar para a tela (ex.: depois de autorizar no sistema) re-checa
  // a permissão e recaptura a barra — as notificações JÁ na barra entram no grid.
  useFocusEffect(
    React.useCallback(() => {
      setFocusTick((t) => t + 1);
    }, [])
  );

  // v71: notificação chegou AGORA (app aberto) — grid atualiza sozinho.
  React.useEffect(
    () =>
      subscribeBankNotificationsChanged(() => {
        setPermissao('concedida');
        setCapturadas(getCapturedBankNotifications());
      }),
    []
  );

  const grid = React.useMemo(
    () => separarCapturadas(capturadas, bodiesAtivos),
    [capturadas, bodiesAtivos]
  );

  const onScrollNearEnd = (e: { nativeEvent: { contentOffset: { y: number }; layoutMeasurement: { height: number }; contentSize: { height: number } } }) => {
    const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
    if (contentOffset.y + layoutMeasurement.height < contentSize.height - 600) return;
    if (visibleRef.current >= Math.max(grid.grid.length, msgs.length)) return;
    if (contentSize.height === lastGrowHeightRef.current) return;
    lastGrowHeightRef.current = contentSize.height;
    visibleRef.current += PAGE;
    setVisibleCount(visibleRef.current);
  };

  const permitirAcesso = () => {
    openBankListenerSettings();
    showToast('Ative o MyFinance na lista “Acesso às notificações” e volte aqui');
  };

  /** Botão "Lançar" do GRID: importa a notificação e abre o Novo Lançamento
   *  preenchido (débito = despesa, crédito = receita). NUNCA cria sozinho. */
  const lancarCapturada = async (item: GridBankNotification) => {
    setBusyGridId(item.id);
    try {
      const r = await services.bankMessages.ingest(
        item.appName ?? item.appPackage,
        item.body,
        item.postTime ? new Date(item.postTime).toISOString() : undefined,
        item.title
      );
      if (!r.id) {
        showToast(r.motivo ?? 'Não encontrei valor (R$) nessa notificação', 'err');
        return;
      }
      if (!r.inserted && r.status === 'LANCADO') {
        showToast('Essa notificação já foi lançada — confira no Fluxo');
        return;
      }
      showToast(
        r.inserted
          ? 'Notificação na lista — revise e salve no Novo Lançamento'
          : 'Já estava na lista — revise e salve no Novo Lançamento'
      );
      router.push({ pathname: '/lancamento', params: { msg: r.id } });
      // sai do grid (agora está no banco) e entra na "Lista para lançar"
      bump(); // recarrega pelo useDataEffect
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusyGridId(null);
    }
  };

  /** Botão "Excluir" do GRID: tira a mensagem do grid (sem confirmação —
   *  a notificação continua na barra do sistema; nada é apagado do banco). */
  const excluirCapturada = (item: GridBankNotification) => {
    removeCapturedBankNotification(item.id);
    setCapturadas((prev) => prev.filter((c) => c.id !== item.id));
  };

  const removerDaLista = async () => {
    if (!deleting) return;
    try {
      await services.bankMessages.discard(deleting.id);
      // Rodada 6: escrita sinalizada — sem o bump, a bolinha da Visão
      // Geral (quieta no foco por 5 min) ficava com a contagem velha.
      bump();
      // A notificação continua na barra do Android — sem tirar daqui, ela
      // voltava para o grid na próxima recarga. Tira dos dois lugares.
      const corpo = (deleting.body ?? '').trim();
      const cap = capturadas.find((c) => (c.body ?? '').trim() === corpo);
      if (cap) {
        removeCapturedBankNotification(cap.id);
        setCapturadas((prev) => prev.filter((c) => c.id !== cap.id));
      }
      setDeleting(null);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const hintGridVazio =
    permissao === 'pendente'
      ? 'Toque em “Permitir acesso às notificações” — as notificações que já estão na barra e as que chegarem aparecem aqui.'
      : permissao === 'concedida'
        ? 'Assim que o banco mandar uma notificação, ela aparece aqui para você decidir Lançar ou Excluir.'
        : 'A captura automática é um recurso do Android.';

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
      <Text className="text-2xl font-bold text-white flex-1" numberOfLines={1}>Notificações do banco</Text>
    </View>
  );

  return (
    <Screen hero={hero} onScroll={onScrollNearEnd}>
      {/* v71 — AUTORIZAÇÃO/PERMISSÃO (pedida ao usuário, como manda o sistema) */}
      {permissao === 'pendente' ? (
        <Card className="!py-3 gap-2 border border-amber-200 bg-amber-50">
          <Text className="text-sm font-bold text-amber-900">
            Permita o acesso às notificações do aparelho
          </Text>
          <Text className="text-xs text-amber-800">
            Toque no botão, procure “MyFinance” na lista
            “Acesso às notificações” do Android e ATIVE. É o Android quem pede a
            autorização — sem ela o app não lê nada.
          </Text>
          <Button label="Permitir acesso às notificações" onPress={permitirAcesso} />
        </Card>
      ) : null}
      {permissao === 'concedida' ? (
        <Text className="text-xs font-semibold text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2">
          ✓ Permissão concedida — capturando as notificações do seu banco
        </Text>
      ) : null}
      {permissao === 'sem-suporte' ? (
        <Card className="!py-3">
          <Text className="text-xs text-slate-600">
            A captura automática das notificações é um recurso do ANDROID (o iOS
            não deixa um app ler as notificações de outro). Neste aparelho a
            leitura automática não está disponível.
          </Text>
        </Card>
      ) : null}

      {/* v71 — GRID: notificações do banco capturadas da barra do sistema */}
      <View className="flex-row items-center justify-between mt-2">
        <Text className="text-sm font-semibold uppercase tracking-wide text-slate-500">
          Notificações capturadas ({grid.grid.length})
        </Text>
        {grid.jaNaLista > 0 ? (
          <Text className="text-xs text-slate-400">+{grid.jaNaLista} já na lista</Text>
        ) : null}
      </View>

      {grid.grid.length === 0 ? (
        <EmptyState icon={ICONS.mensagens} title="Nenhuma notificação capturada" hint={hintGridVazio} />
      ) : (
        grid.grid.slice(0, visibleCount).map((item) => {
          const p = item.parsed;
          return (
            <Card key={item.id} className="!py-3 gap-1.5">
              <View className="flex-row justify-between items-start gap-2">
                <View className="flex-1">
                  <View className="flex-row items-center gap-1.5 flex-wrap">
                    {p ? (
                      <Text
                        className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                          p.kind === 'CREDIT' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {p.kind === 'CREDIT' ? 'ENTRADA · +' : 'SAÍDA · −'}
                      </Text>
                    ) : (
                      <Text className="text-xs font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                        sem valor
                      </Text>
                    )}
                    {p?.paymentMethod ? (
                      <Text className="text-xs font-semibold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                        {p.paymentMethod === 'CREDITO' ? 'CARTÃO CRÉDITO' : 'CARTÃO DÉBITO'}
                      </Text>
                    ) : null}
                    {p?.cardFinal ? (
                      <Text className="text-xs font-semibold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                        final {p.cardFinal}
                      </Text>
                    ) : null}
                    <Text className="text-xs text-slate-400 bg-slate-50 px-1.5 py-0.5 rounded">
                      {p?.date ? ymdToBr(p.date) : 'hoje'}
                    </Text>
                    {item.appName ? (
                      <Text className="text-xs text-slate-400 bg-slate-50 px-1.5 py-0.5 rounded">
                        {item.appName}
                      </Text>
                    ) : null}
                  </View>
                  <Text className="font-semibold text-slate-900 mt-1" numberOfLines={2}>
                    {p?.description ?? item.title ?? 'Notificação do banco'}
                  </Text>
                  <Text className="text-xs text-slate-500" numberOfLines={3}>
                    {item.body}
                  </Text>
                </View>
                <Text
                  className={`font-bold ${
                    !p ? 'text-slate-400' : p.kind === 'CREDIT' ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {p ? `${p.kind === 'CREDIT' ? '+' : '−'}${formatBRL(p.amountCents)}` : 'R$ ?'}
                </Text>
              </View>
              {/* v71 — 02 botões por notificação: Lançar / Excluir */}
              <View className="flex-row gap-2 justify-end">
                <Pressable
                  onPress={() => lancarCapturada(item)}
                  disabled={busyGridId === item.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Lançar notificação${p ? ` de ${formatBRL(p.amountCents)}` : ''}`}
                  className={`rounded-lg px-3 py-2 ${
                    busyGridId === item.id ? 'bg-emerald-300' : 'bg-emerald-600'
                  }`}
                >
                  <Text className="text-xs font-bold text-white">Lançar</Text>
                </Pressable>
                <Pressable
                  onPress={() => excluirCapturada(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Excluir notificação do grid${p ? ` de ${formatBRL(p.amountCents)}` : ''}`}
                  className="bg-rose-50 rounded-lg px-3 py-2"
                >
                  <Text className="text-xs font-semibold text-rose-600">Excluir</Text>
                </Pressable>
              </View>
            </Card>
          );
        })
      )}

      {/* v70 — LISTA DO BANCO: notificações já importadas, esperando salvar */}
      <View className="flex-row items-center justify-between mt-2">
        <Text className="text-sm font-semibold uppercase tracking-wide text-slate-500">
          Lista para lançar ({msgs.length})
        </Text>
      </View>

      {msgs.length === 0 ? (
        <EmptyState
          icon={ICONS.mensagens}
          title="Nenhuma notificação na lista"
          hint="Toque em Lançar no grid acima — a notificação entra aqui e abre o Novo Lançamento preenchido para você salvar."
        />
      ) : (
        msgs.slice(0, visibleCount).map((m) => (
          <Card key={m.id} className="!py-3 gap-1.5">
            <View className="flex-row justify-between items-start gap-2">
              <View className="flex-1">
                <View className="flex-row items-center gap-1.5 flex-wrap">
                  <Text
                    className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                      m.kind === 'CREDIT' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {m.kind === 'CREDIT' ? 'ENTRADA · +' : 'SAÍDA · −'}
                  </Text>
                  {m.payment_method ? (
                    <Text className="text-xs font-semibold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                      {m.payment_method === 'CREDITO' ? 'CARTÃO CRÉDITO' : 'CARTÃO DÉBITO'}
                    </Text>
                  ) : null}
                  {m.card_final ? (
                    <Text className="text-xs font-semibold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                      final {m.card_final}
                    </Text>
                  ) : null}
                  <Text className="text-xs text-slate-400 bg-slate-50 px-1.5 py-0.5 rounded">
                    {m.tx_date ? ymdToBr(m.tx_date) : 'sem data'}
                  </Text>
                  {m.sender ? (
                    <Text className="text-xs text-slate-400 bg-slate-50 px-1.5 py-0.5 rounded">{m.sender}</Text>
                  ) : null}
                </View>
                <Text className="font-semibold text-slate-900 mt-1" numberOfLines={2}>
                  {m.description ?? 'Notificação bancária'}
                </Text>
                <Text className="text-xs text-slate-500" numberOfLines={3}>
                  {m.body}
                </Text>
              </View>
              <Text className={`font-bold ${m.kind === 'CREDIT' ? 'text-emerald-600' : 'text-rose-600'}`}>
                {m.kind === 'CREDIT' ? '+' : '−'}
                {formatBRL(m.amount_cents)}
              </Text>
            </View>
            <View className="flex-row gap-2 justify-end">
              <Pressable
                onPress={() => router.push({ pathname: '/lancamento', params: { msg: m.id } })}
                accessibilityRole="button"
                accessibilityLabel={`Lançar notificação de ${formatBRL(m.amount_cents)}`}
                className="bg-emerald-600 rounded-lg px-3 py-2"
              >
                <Text className="text-xs font-bold text-white">Lançar</Text>
              </Pressable>
              <Pressable
                onPress={() => setDeleting(m)}
                accessibilityRole="button"
                accessibilityLabel={`Excluir notificação de ${formatBRL(m.amount_cents)}`}
                className="bg-rose-50 rounded-lg px-3 py-2"
              >
                <Text className="text-xs font-semibold text-rose-600">Excluir</Text>
              </Pressable>
            </View>
          </Card>
        ))
      )}

      <ConfirmDialog
        visible={deleting != null}
        title="Excluir notificação?"
        message={deleting ? 'A notificação sai da lista de lançamento (ela continua no histórico do banco).' : undefined}
        buttons={[
          { label: 'Excluir', color: 'red', onPress: removerDaLista },
          { label: 'Cancelar', color: 'gray', onPress: () => setDeleting(null) },
        ]}
        onClose={() => setDeleting(null)}
      />
    </Screen>
  );
}
