/**
 * Tela PROGRAMAÇÃO DE COMPRA (v69) — visão de como CONSEGUIR comprar cada item.
 *
 * CADASTRO: Prioridade* (classificação: Prioridade / Necessário / Desejo),
 * Descrição*, Valor* e Link (opcional). Tudo que tem * é obrigatório.
 *
 * LAYOUT (repaginado aprovado em print 2026-12-29, mesma
 * linguagem e movimentos do Orçamento): card marrom-âmbar
 * "Como conseguir comprar" fixo abaixo do hero — cheio no
 * topo, faixa breve resumida rolando ou com grupo aberto;
 * grupos Prioridade/Necessário/Desejo recolhidos com bolinha,
 * um aberto por vez, recolhe em 2,5s deslizando tipo cartão.
 * Mês fechado (2027-01-01): mesmo desenho, tudo em cinza e
 * travado — sem ＋, sem Reservar/Comprar/Alterar/Excluir.
 * Empenho do mês (2027-01-01): card mostra quanto separar
 * NAQUELE mês (falta grande, total menor), igual orçamento;
 * transferir abate a falta, furar empurra pra cascata seguinte.
 *
 * METODOLOGIA (hierarquia — 5.2): Orçamento + Poupança Mensal entram primeiro
 * (obrigatórios); a sobra do mês concorre para a Programação de Compra na ordem
 * Prioridade > Necessário > Desejo (o que não cabe passa para o mês seguinte);
 * o que sobrar depois é da Poupança "Fechamento do Mês".
 *
 * v89: as frases antigas ("Para comprar tudo de Prioridade…", "Para comprar
 * tudo, você demora…", "Sobra do mês · Orçamento…") SAÍRAM daqui. A PROJEÇÃO
 * MÊS A MÊS (cascata Prioridade → Necessário → Desejo com barras de
 * progresso) agora vive EXCLUSIVAMENTE no card "Programação de Compra" do
 * Fluxo, calculada sob demanda via WishlistService.getProjection(month).
 *
 * BARRA DE PROGRESSÃO: reservado/valor; 100% = "Pronto para comprar"; ao
 * COMPRAR, o item sai da lista e vira lançamento normal.
 *
 * RESERVAR: transferência real para a caixinha "Reserva · Programação de Compra"
 * (conta que NUNCA entra no saldo geral) ou para a conta POUPANÇA (fatia
 * separada "Reserva Programação de Compra" na fechinha da conta na tela inicial).
 */

import React from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { View, Text, Pressable, Linking, Modal, BackHandler, useWindowDimensions } from 'react-native';
import {
  BottomSheetModal, BottomSheetBackdrop, BottomSheetView,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';
import {
  Screen, Card, Button, EmptyState, Select, TextField, ProgressBar, CountBadge,
} from '../src/components/ui';
import {
  CalendarioIcon, CardMesMovimento, CardStackCollapse,
} from '../src/components/CardMesMovimento';
import { budgetMonthClosed } from '../src/lib/budgetSummaryView';
import { MoneyInput } from '../src/components/MoneyInput';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../src/lib/toast';
import { formatBRL } from '../src/lib/money';
import { monthOf, monthLabel, todaySP } from '../src/lib/dates';
import { ICONS } from '../src/theme/icons';
import type {
  WishlistClass, WishlistClassView, WishlistItemView, WishlistMethodology,
} from '../src/services/WishlistService';
import { RESERVA_ACCOUNT_NAME, projectionMonthPlan, monthEmpenho } from '../src/services/WishlistService';

const CLASSES: Array<{ id: WishlistClass; label: string }> = [
  { id: 'PRIORIDADE', label: 'Prioridade' },
  { id: 'NECESSARIO', label: 'Necessário' },
  { id: 'DESEJO', label: 'Desejo' },
];

const CLASS_ICONS: Record<WishlistClass, string> = {
  PRIORIDADE: '⭐',
  NECESSARIO: '🧺',
  DESEJO: '🎁',
};

const MONTHS_LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export default function ListaDesejosScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  // Mês visto no Fluxo é a fonte única desta tela: título, metodologia,
  // cadastro (início da fila) e reserva usam o MESMO mês. Antes o título e
  // a metodologia liam o mês de hoje (dez/2026 no print) enquanto o cadastro
  // já entrava no mês visto (jan/2027) — tela e fila divergiam.
  const { month: fluxoMonthParam } = useLocalSearchParams<{ month?: string }>();
  const fluxoMonth =
    typeof fluxoMonthParam === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(fluxoMonthParam)
      ? fluxoMonthParam
      : null;
  const month = fluxoMonth ?? monthOf(todaySP());

  const closed = budgetMonthClosed(month, monthOf(todaySP()));
  const [classes, setClasses] = React.useState<WishlistClassView[]>([]);
  const [method, setMethod] = React.useState<WishlistMethodology | null>(null);
  // Empenho daquele mês: falta separar (cascata) + separado no mês.
  const [empenhoMes, setEmpenhoMes] = React.useState(() => monthEmpenho(0, 0));
  // Grupo aberto: começa tudo recolhido, um por vez, recolhe
  // sozinho em 2,5s parado (dedo pousado dentro segura).
  const [expandedCls, setExpandedCls] = React.useState<string | null>(null);
  const [scrolled, setScrolled] = React.useState(false);
  const expandedTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const armExpandedTimer = React.useCallback((cls?: string) => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
    expandedTimer.current = setTimeout(
      () => setExpandedCls((cur) => (cls == null || cur === cls ? null : cur)),
      2500
    );
  }, []);
  const holdExpandedTimer = React.useCallback(() => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
  }, []);
  React.useEffect(() => () => {
    if (expandedTimer.current) clearTimeout(expandedTimer.current);
  }, []);
  const [accounts, setAccounts] = React.useState<Array<{ id: string; label: string; include: number; type: string }>>([]);
  const [boxId, setBoxId] = React.useState<string | null>(null);

  // cadastro / alteração
  const [formOpen, setFormOpen] = React.useState(false);
  // Grupo 2 (2027-01-01): a telinha virou Bottom Sheet do Gorhom (arrastar
  // e snap) — mesmo conteúdo/cores/botões; só o invólucro trocou.
  const formSheetRef = React.useRef<BottomSheetModal>(null);
  const { height: windowHeight } = useWindowDimensions();
  const [editId, setEditId] = React.useState<string | null>(null);
  const [formCls, setFormCls] = React.useState<WishlistClass>('PRIORIDADE');
  const [formDesc, setFormDesc] = React.useState('');
  const [formCents, setFormCents] = React.useState(0);
  const [formLink, setFormLink] = React.useState('');
  // reserva
  const [reserving, setReserving] = React.useState<WishlistItemView | null>(null);
  const [reserveCents, setReserveCents] = React.useState(0);
  const [destino, setDestino] = React.useState<string | null>(null); // 'BOX' | id de conta
  const [origem, setOrigem] = React.useState<string | null>(null);
  // excluir / comprar
  const [deleting, setDeleting] = React.useState<WishlistItemView | null>(null);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async (_svc?: unknown, _isCurrent?: unknown, dataVersion?: number) => {
    // Auditoria 2026-12-22: a tela calculava o resumo do Orçamento e o
    // panorama da Poupança para passar ao getMethodology — que IGNORA os
    // dois (a fonte é o livro-razão; ver WishlistService). Eram duas
    // cargas pesadas jogadas fora a cada abertura. Fora.
    // dataVersion nas duas leituras da lista: a 2ª (dentro da
    // metodologia) acerta o cache em vez de reler itens+reservas.
    const repo = services.repos.accounts;
    const [classes, method, projection, separadoMes, accs, box] = await Promise.all([
      services.wishlist.listOpen(dataVersion),
      services.wishlist.getMethodology(month, { dataVersion }).catch(() => null),
      services.wishlist.getProjection(month, { dataVersion }).catch(() => null),
      services.wishlist.reservedInMonthCents(month).catch(() => 0),
      // v99: as contas moram no AccountRepo.
      repo.listWithInclude(),
      repo.getByName(RESERVA_ACCOUNT_NAME),
    ]);
    setClasses(classes);
    setMethod(method);
    setEmpenhoMes(monthEmpenho(projectionMonthPlan(projection, month).planoCents, separadoMes));
    setAccounts(accs.map((a) => ({ id: a.id, label: a.name, include: a.include, type: a.type })));
    setBoxId(box?.id ?? null);
    // v87 (BUG BAIXO): o `load` dependia de `origem` e DEFINIA `origem` dentro
    // dele → o useCallback mudava e a carga rodava DUAS vezes na primeira
    // abertura. Agora a origem é preenchida com atualização funcional (sem
    // depender do estado) e não entra mais na lista de dependências.
    setOrigem((atual) => atual ?? (accs.length > 0 ? accs.find((a) => a.include === 1)?.id ?? accs[0].id : null));
  }, [services, month]);

  useDataEffect(load);

  const resetForm = () => {
    setFormOpen(false);
    setEditId(null);
    setFormCls('PRIORIDADE');
    setFormDesc('');
    setFormCents(0);
    setFormLink('');
  };

  // formOpen continua a fonte única: abre/fecha a folha por ele (salvar,
  // cancelar, tocar fora e arrastar para baixo caem todos no resetForm).
  React.useEffect(() => {
    if (formOpen) formSheetRef.current?.present();
    else formSheetRef.current?.dismiss();
  }, [formOpen]);

  // Voltar do Android fecha a folha (o Modal antigo fazia via onRequestClose;
  // a lib não trata o botão voltar).
  React.useEffect(() => {
    if (!formOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      resetForm();
      return true;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formOpen]);

  // Fundo escuro igual ao do Modal antigo (bg-black/40), toque fora fecha.
  const renderFormBackdrop = React.useCallback(
    (props: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        opacity={0.4}
        pressBehavior="close"
      />
    ),
    []
  );

  const novoItem = () => {
    setEditId(null);
    setFormCls('PRIORIDADE');
    setFormDesc('');
    setFormCents(0);
    setFormLink('');
    setFormOpen(true);
  };

  const alterar = (it: WishlistItemView) => {
    setEditId(it.id);
    setFormCls(it.classificacao);
    setFormDesc(it.description);
    setFormCents(it.target_cents);
    setFormLink(it.link ?? '');
    setFormOpen(true);
  };

  const salvarForm = async () => {
    setBusy(true);
    try {
      if (editId) {
        await services.wishlist.updateItem(editId, {
          classificacao: formCls,
          description: formDesc,
          targetCents: formCents,
          link: formLink,
        });
      } else {
        await services.wishlist.addItem({ classificacao: formCls, description: formDesc, targetCents: formCents, link: formLink, startMonth: month });
      }
      resetForm();
      bump(); // useDataEffect recarrega (load manual dobrava a carga)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  const abrirReserva = (it: WishlistItemView) => {
    setReserving(it);
    setReserveCents(it.faltaCents);
    setDestino(boxId ?? 'BOX');
  };

  const confirmarReserva = async () => {
    if (!reserving || !origem) {
      showToast('Escolha a conta de origem', 'err');
      return;
    }
    setBusy(true);
    try {
      const destination =
        destino === 'BOX' || destino == null
          ? ({ kind: 'BOX' } as const)
          : ({ kind: 'POUPANCA', accountId: destino } as const);
      await services.wishlist.reserve({
        itemId: reserving.id,
        amountCents: reserveCents,
        fromAccountId: origem,
        destination,
        month,
      });
      showToast(`Reserva de ${formatBRL(reserveCents)} feita — o dinheiro saiu do Saldo para a caixinha`);
      setReserving(null);
      bump(); // useDataEffect recarrega (load manual dobrava a carga)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusy(false);
    }
  };

  const excluir = async () => {
    if (!deleting) return;
    try {
      await services.wishlist.removeItem(deleting.id);
      setDeleting(null);
      bump(); // useDataEffect recarrega (load manual dobrava a carga)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  };

  const renderItem = (it: WishlistItemView) => (
    <View
      key={it.id}
      className="rounded-2xl"
      style={{
        borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: closed ? '#F1F5F9' : '#F8FAFC',
        paddingHorizontal: 14, paddingVertical: 11,
      }}
    >
      <View className="flex-row items-center" style={{ gap: 7 }}>
        <Text className={`font-bold flex-1 ${closed ? 'text-slate-600' : 'text-slate-900'}`} style={{ fontSize: 15 }} numberOfLines={1}>
          {it.description}
        </Text>
        {it.pronto ? (
          <View className="rounded-full" style={{ paddingHorizontal: 8, paddingVertical: 2, backgroundColor: closed ? '#E2E8F0' : '#D1FAE5' }}>
            <Text className="font-extrabold" style={{ fontSize: 11, color: closed ? '#475569' : '#065F46' }}>✓ Pronto para comprar</Text>
          </View>
        ) : (
          <Text className="font-extrabold tabular-nums" style={{ fontSize: 15, color: closed ? '#475569' : '#047857' }}>
            {formatBRL(it.target_cents)}
          </Text>
        )}
      </View>
      <View className="flex-row" style={{ marginTop: 7 }}>
        <View className="flex-1">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>RESERVADO</Text>
          <Text className="font-extrabold text-slate-700 tabular-nums" style={{ fontSize: 13.5 }}>
            {formatBRL(it.reserved_cents)}
          </Text>
        </View>
        <View className="flex-1">
          <Text className="font-bold" style={{ fontSize: 9.5, letterSpacing: 0.8, color: '#94A3B8' }}>
            {it.pronto ? 'VALOR' : 'FALTA'}
          </Text>
          <Text className="font-extrabold text-slate-700 tabular-nums" style={{ fontSize: 13.5 }}>
            {formatBRL(it.pronto ? it.target_cents : it.faltaCents)}
          </Text>
        </View>
      </View>
      <ProgressBar pct={it.pct} kind="meta" grey={closed} leftWord="reservado" className="mt-2" />
      {!closed || it.link ? (
      <View className="flex-row items-center" style={{ gap: 8, marginTop: 10 }}>
        {closed ? null : !it.pronto ? (
          <Pressable
            onPress={() => abrirReserva(it)}
            accessibilityRole="button"
            accessibilityLabel={`Reservar dinheiro para ${it.description}`}
            className="rounded-full items-center justify-center"
            style={{ backgroundColor: '#064E3B', paddingHorizontal: 18, paddingVertical: 9 }}
          >
            <Text className="font-extrabold text-white" style={{ fontSize: 13 }}>Reservar</Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={() => router.push({ pathname: '/lancamento', params: { wish: it.id } })}
            accessibilityRole="button"
            accessibilityLabel={`Comprar ${it.description} (virar lançamento)`}
            className="rounded-full items-center justify-center"
            style={{ backgroundColor: '#064E3B', paddingHorizontal: 18, paddingVertical: 9 }}
          >
            <Text className="font-extrabold text-white" style={{ fontSize: 13 }}>Comprar</Text>
          </Pressable>
        )}
        {!closed ? (
        <>
        <Pressable
          onPress={() => alterar(it)}
          accessibilityRole="button"
          accessibilityLabel={`Alterar ${it.description}`}
          className="rounded-full items-center justify-center"
          style={{ backgroundColor: '#D97706', paddingHorizontal: 18, paddingVertical: 9 }}
        >
          <Text className="font-extrabold text-white" style={{ fontSize: 13 }}>Alterar</Text>
        </Pressable>
        <Pressable
          onPress={() => setDeleting(it)}
          accessibilityRole="button"
          accessibilityLabel={`Excluir ${it.description}`}
          className="rounded-full items-center justify-center"
          style={{
            backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#FECDD3',
            paddingHorizontal: 16, paddingVertical: 9,
          }}
        >
          <Text className="font-extrabold" style={{ fontSize: 13, color: '#B91C1C' }}>Excluir</Text>
        </Pressable>
        </>
        ) : null}
        {it.link ? (
          <Pressable
            onPress={() => Linking.openURL(it.link!).catch(() => showToast('Não foi possível abrir o link', 'err'))}
            accessibilityRole="link"
            accessibilityLabel="Abrir link do item"
            className="ml-auto"
            hitSlop={8}
          >
            <Text className="font-extrabold" style={{ fontSize: 12.5, color: closed ? '#64748B' : '#0369A1' }}>🔗 link</Text>
          </Pressable>
        ) : null}
      </View>
      ) : null}
    </View>
  );

  const renderClassGroup = (c: WishlistClassView) => {
    const expanded = expandedCls === c.cls;
    const mc = method?.classes.find((m) => m.cls === c.cls);
    const reservedCents = c.items.reduce((a, it) => a + it.reserved_cents, 0);
    const pct = c.totalCents > 0 ? Math.round((reservedCents / c.totalCents) * 100) : 0;
    const subtitle = c.itemCount === 0
      ? 'Nenhum item nesta classificação'
      : mc && mc.startMonth > 0
        ? `do ${mc.startMonth}º ao ${mc.endMonth}º mês`
        : 'sem sobra, não começa';
    return (
      <Card key={c.cls} muted={closed} className="!py-3.5" style={{ overflow: 'hidden' }}>
        <Pressable
          onPress={() => {
            if (expanded) {
              holdExpandedTimer();
              setExpandedCls(null);
            } else {
              setExpandedCls(c.cls);
              armExpandedTimer(c.cls);
            }
          }}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={`${c.label}, ${c.itemCount} ${c.itemCount === 1 ? 'item' : 'itens'}. ${expanded ? 'Recolher' : 'Expandir'}`}
          style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
        >
          <View className="flex-row items-center" style={{ gap: 11 }}>
            <View
              className="items-center justify-center rounded-2xl"
              style={{ width: 48, height: 48, backgroundColor: closed ? '#E2E8F0' : '#FEF3C7' }}
            >
              <Text style={{ fontSize: 24, opacity: closed ? 0.55 : 1 }}>{CLASS_ICONS[c.cls]}</Text>
              <CountBadge count={c.itemCount} variant="tile" grey={closed} />
            </View>
            <View className="flex-1">
              <Text className={`font-extrabold ${closed ? 'text-slate-600' : 'text-slate-900'}`} style={{ fontSize: 17 }} numberOfLines={1}>
                {c.label}
              </Text>
              <Text className="text-xs text-slate-500" style={{ marginTop: 3 }} numberOfLines={1}>
                {c.itemCount > 0 ? (
                  <>
                    Total{' '}
                    <Text className="font-extrabold text-slate-700 tabular-nums">{formatBRL(c.totalCents)}</Text>
                    {' · '}{subtitle}
                  </>
                ) : subtitle}
              </Text>
            </View>
          </View>
          {c.itemCount > 0 ? (
            <ProgressBar pct={pct} kind="meta" grey={closed} leftWord="reservado" className="mt-2" />
          ) : null}
        </Pressable>
        {/* Recolhe tipo cartão: itens entram atrás um do outro
            e a pilha atrás do cabeçalho do grupo. */}
        <CardStackCollapse
          open={expanded}
          fallbackHeights={c.items.map(() => 160)}
          onTouchStart={holdExpandedTimer}
          onTouchEnd={() => armExpandedTimer(c.cls)}
          items={c.items.map(renderItem)}
        />
      </Card>
    );
  };

  const poupacas = accounts.filter((a) => a.type === 'SAVINGS');

  // Hero verde-escuro do esboço aprovado (mesmo padrão das outras telas).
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
        <Text className="text-xl font-bold text-white" numberOfLines={1}>Programação de Compra</Text>
        <Text className="text-sm text-white/85 mt-0.5" numberOfLines={1}>{monthLabel(month)}</Text>
      </View>
      {!closed ? (
      <Pressable
        onPress={novoItem}
        accessibilityRole="button"
        accessibilityLabel="Novo item da Programação de Compra"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">＋</Text>
      </Pressable>
      ) : null}
    </View>
  );

  const totalItens = classes.reduce((a, c) => a + c.itemCount, 0);
  const totalCents = classes.reduce((a, c) => a + c.totalCents, 0);

  return (
    <Screen
      hero={hero}
      onScroll={(e) => {
        const y = e.nativeEvent.contentOffset.y;
        setScrolled((cur) => (cur ? y > 8 : y > 40));
      }}
      headerArea={totalItens > 0 ? (
        <CardMesMovimento
          bg={closed ? '#475569' : '#92400E'}
          title="Como conseguir comprar"
          briefTitle="Programação"
          icon={<CalendarioIcon />}
          seal={(
            <View className="rounded-full" style={{ paddingHorizontal: 8, paddingVertical: 2, backgroundColor: closed ? '#E2E8F0' : '#FEF3C7' }}>
              <Text className="font-extrabold" style={{ fontSize: 11, color: closed ? '#475569' : '#92400E' }}>
                {totalItens} {totalItens === 1 ? 'item' : 'itens'}
              </Text>
            </View>
          )}
          sub={(
            <>
              <Text className="font-extrabold">Empenho do mês</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(empenhoMes.empenhoCents)}</Text>
              {' · '}
              <Text className="font-extrabold">total</Text>{' '}
              <Text className="font-extrabold text-white tabular-nums">{formatBRL(totalCents)}</Text>
            </>
          )}
          pct={empenhoMes.pctSeparado}
          leftText={`${empenhoMes.pctSeparado}% separado`}
          rightText={`${Math.max(0, 100 - empenhoMes.pctSeparado)}% faltando`}
          footLabel={empenhoMes.empenhoCents > 0 ? 'Falta separar' : 'Não cabe neste mês'}
          footLabelExitsBrief
          footValueCents={empenhoMes.faltaCents}
          brief={expandedCls != null || scrolled}
        />
      ) : undefined}
    >
      {/* Mês + selo Aberto/Fechado, uma vez só (padrão Orçamento). */}
      <View className="flex-row items-center" style={{ gap: 8, marginTop: 2 }}>
        <Text className="font-extrabold" style={{ fontSize: 13, letterSpacing: 0.6, color: '#475569' }}>
          {(MONTHS_LONG[parseInt(month.slice(5, 7), 10) - 1] ?? '').toUpperCase()} DE {month.slice(0, 4)}
        </Text>
        <View
          className="rounded-full"
          style={{
            paddingHorizontal: 8, paddingVertical: 2,
            backgroundColor: closed ? '#E2E8F0' : '#FDE68A',
          }}
        >
          <Text className="font-extrabold" style={{ fontSize: 11, color: closed ? '#64748B' : '#92400E' }}>
            {closed ? '● Fechado' : '● Aberto'}
          </Text>
        </View>
      </View>

      {totalItens === 0 ? (
        <EmptyState
          icon={ICONS.listaDesejos}
          title="Nenhum item na Programação de Compra"
          hint={closed ? undefined : 'Cadastre o primeiro item pelo ＋ no topo: Prioridade, Descrição e Valor (link é opcional).'}
        />
      ) : (
        classes.map(renderClassGroup)
      )}

      {/* Cadastro / alteração (Bottom Sheet do Gorhom — a MESMA tela serve
          pela Ações rápidas; arrastar para baixo fecha, soltar no meio
          volta com snap para a altura do conteúdo) */}
      <BottomSheetModal
        ref={formSheetRef}
        enablePanDownToClose
        enableDynamicSizing
        maxDynamicContentSize={Math.round(windowHeight * 0.85)}
        // v147: termina acima do menu de baixo (Footer ~64-72px + folga)
        detached
        bottomInset={88}
        backdropComponent={renderFormBackdrop}
        backgroundStyle={{ backgroundColor: '#FFFFFF', borderRadius: 24 }}
        handleIndicatorStyle={{ backgroundColor: '#CBD5E1' }}
        keyboardBehavior="interactive"
        keyboardBlurBehavior="restore"
        android_keyboardInputMode="adjustPan"
        onDismiss={resetForm}
      >
          {/* paddingTop menor compensa a alça de arrastar (24px) no topo;
              style puro porque className não atravessa componente da lib */}
          <BottomSheetView style={{ padding: 16, paddingTop: 4, gap: 8 }}>
            <Text className="text-lg font-bold text-slate-900">
              {editId ? 'Alterar item' : 'Novo item da Programação de Compra'}
            </Text>
            <View className="gap-1">
              <Text className="text-sm font-medium text-slate-500">Prioridade *</Text>
              <View className="flex-row gap-1.5 flex-wrap">
                {CLASSES.map((c) => {
                  const active = formCls === c.id;
                  return (
                    <Pressable
                      key={c.id}
                      onPress={() => setFormCls(c.id)}
                      accessibilityRole="button"
                      accessibilityLabel={`Classificação ${c.label}`}
                      className={`px-3 py-2 rounded-full border ${active ? 'bg-[#92400E] border-transparent' : 'bg-[#FEF3C7] border border-[#FDE68A]'}`}
                    >
                      <Text className={`text-xs font-extrabold ${active ? 'text-white' : 'text-[#92400E]'}`}>{c.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <TextField label="Descrição *" value={formDesc} onChangeText={setFormDesc} placeholder="Ex.: Notebook novo" />
            <MoneyInput label="Valor *" cents={formCents} onChangeCents={setFormCents} />
            <TextField
              label="Link (opcional)"
              value={formLink}
              onChangeText={setFormLink}
              placeholder="https://…"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <Button
              label={editId ? 'Salvar alterações' : 'Cadastrar item'}
              onPress={salvarForm}
              loading={busy}
              bg="bg-[#064E3B]"
              disabled={!formDesc.trim() || formCents <= 0}
            />
            <Button label="Cancelar" variant="ghost" onPress={resetForm} />
          </BottomSheetView>
      </BottomSheetModal>

      {/* Reserva — destino BOX (fora do saldo) ou POUPANÇA (fatia separada) */}
      <Modal visible={reserving != null} transparent animationType="fade" onRequestClose={() => setReserving(null)}>
        <Pressable className="flex-1 bg-black/40 justify-end" onPress={() => setReserving(null)}>
          {/* v147: termina acima do menu de baixo (Footer ~64-72px + folga) */}
          <Pressable className="bg-white rounded-3xl max-h-[85%] p-4 gap-2 mb-[88px]" onPress={() => {}}>
            <Text className="text-lg font-bold text-slate-900">Reservar</Text>
            {reserving ? (
              <Text className="text-sm text-slate-600">
                {reserving.description} — valor {formatBRL(reserving.target_cents)} · reservado {formatBRL(reserving.reserved_cents)} · falta {formatBRL(reserving.faltaCents)}
              </Text>
            ) : null}
            <MoneyInput label="Quanto reservar" cents={reserveCents} onChangeCents={setReserveCents} />
            <Select
              label="Destino do dinheiro"
              items={[
                { id: 'BOX', label: `${ICONS.reserva} Reserva · Programação de Compra (fora do Saldo)` },
                ...poupacas.map((a) => ({ id: a.id, label: `${ICONS.poupanca} Poupança: ${a.label} (fatia separada)` })),
              ]}
              selectedId={destino}
              onSelect={setDestino}
              emptyLabel="Escolha o destino"
            />
            <Select
              label="Conta de origem (o dinheiro sai daqui)"
              items={accounts.filter((a) => a.include === 1).map((a) => ({ id: a.id, label: a.label }))}
              selectedId={origem}
              onSelect={setOrigem}
              emptyLabel="Escolha a origem"
            />
            <Button label="Reservar" onPress={confirmarReserva} loading={busy} bg="bg-[#064E3B]" />
            <Button label="Cancelar" variant="ghost" onPress={() => setReserving(null)} />
          </Pressable>
        </Pressable>
      </Modal>

      <ConfirmDialog
        visible={deleting != null}
        title="Excluir item da Programação de Compra?"
        message={deleting ? `"${deleting.description}" sai da lista. Reservas já feitas permanecem no Fluxo como transferências (dinheiro real que saiu).` : undefined}
        buttons={[
          { label: 'Excluir', color: 'red', onPress: excluir },
          { label: 'Cancelar', color: 'gray', onPress: () => setDeleting(null) },
        ]}
        onClose={() => setDeleting(null)}
      />
    </Screen>
  );
}
