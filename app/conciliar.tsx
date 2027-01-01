/**
 * Tela Revisão da sincronização (Open Finance) — v106.
 *
 * Busca as transações dos últimos 30 dias nas contas vinculadas e classifica
 * cada uma no mesmo padrão de conciliação do extrato bancário (DATA+VALOR): já existe,
 * ambígua ou nova. Parcela de cartão que já existe no plano aparece como
 * "parcela encontrada" e não cria nada. O usuário escolhe a categoria de
 * cada item novo e importa — a importação é idempotente (source PLUGGY +
 * id externo), reimportar não duplica.
 *
 * v111: swipe igual ao Fluxo em cada item novo — para a direita importa,
 * para a esquerda ignora (não volta mais na revisão nem no sincronizar);
 * ignorados ficam na seção "Ignorados", de onde podem ser restaurados.
 *
 * v136: card compacto sem o botão "Importar este" (categoria vira um
 * textinho "tocar para trocar"); dica de swipe fixa no topo + demonstração
 * no 1º item; loading só no item tocado; "Buscando…" com spinner; seções
 * zeradas escondidas; "Já existe" recolhido e ambíguo mostra o parecido;
 * "Faturas do cartão" recolhível.
 *
 * v140: "Ignorados" recolhido igual ao "Já existe"; fim do cartão
 * "Tudo em dia — nada para revisar".
 *
 * v159: tela caprichada — cabeçalho de cada seção com cor (pílula de
 * contagem + total em R$); "Já existe" e "Ignorados" numa lista contínua
 * agrupada só por mês/ano (a conta fica na linha de cada item); dica de
 * swipe vira pílula com cor. Só visual, nada de lógica.
 *
 * v163: revisão mais limpa — sem os totais em R$ dos cabeçalhos (só a
 * contagem), sem a seção "Faturas do cartão", cada mês de "Já existe" e
 * "Ignorados" com sua própria setinha e começando recolhido, linha
 * "Nada pendente" quando não há Novos nem Ambíguos, e layout compacto
 * (seção seguida direto pelos meses, meses direto pelos itens).
 *
 * v170: a busca passa pela rotina unificada (syncAll) — abrir a Revisão
 * atualiza também o saldo guardado dos investimentos vinculados; a
 * classificação e a importação não mudam.
 *
 * v176: linha que casa com um lançamento PREVISTO (ou parcela em aberto)
 * aparece em "A efetivar" mostrando qual é — swipe à direita dá baixa
 * no previsto/parcela em vez de criar um lançamento novo; à esquerda
 * não efetiva nada e a linha volta a ser "Novo" para importar por fora.
 *
 * 2026-12-21: importar um a um recarregava a tela inteira ("Buscando…"
 * apagando a lista a cada swipe): o bump() da importação disparava o
 * useDataEffect da própria Revisão, que refazia o syncAll. Agora a ação
 * é otimista (o item muda de seção na hora do swipe, com rollback se
 * falhar), o bump próprio não recarrega esta tela (as outras recarregam
 * ao ganhar foco) e recarga externa mantém a lista visível.
 *
 * 2026-12-31 (Tiago, print aprovado) — HISTÓRICO no fim da aba
 * Lançamentos: "Já existe" + "Ignorados" reorganizados mês > conta
 * vinculada, tudo recolhido com bolinha vermelha da quantidade em
 * cada nível, um aberto por vez; ignorado continua restaurável.
 * Aba Contas ganha "Já vinculadas" recolhido, só leitura. Espaço em
 * tela é vital: pendente protagonista, histórico nunca empurra.
 *
 * 2026-12-31 (vídeo do Tiago, correção do histórico): sem flechinha em
 * nenhum nível — só nome + bolinha vermelha da quantidade, clicou
 * abre, clicou recolhe; aberto parado recolhe sozinho em ~3,5s (dedo
 * pousado segura). "Já vinculadas" agrupa por conta do app com nome
 * completo (os CDBs da mesma poupança viram uma linha com a
 * quantidade). Histórico de Lançamentos vem também do aparelho
 * (importados gravados + última lista guardada), não só da busca.
 *
 * 2026-12-21 (depois): abrir a Revisão ficava eternamente em "Buscando…"
 * — a busca era sequencial (banco a banco, conta a conta, teto de 30s
 * por pedido) e a tela só pintava no fim. Agora a última lista buscada
 * pinta na hora e atualiza por trás; sem lista guardada, a espera tem
 * prazo (20s) e vira erro com "Tentar de novo", nunca infinito.
 */

import React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { router } from 'expo-router';
import { Screen, Card, Button, Select, CountBadge } from '../src/components/ui';
import { ICONS } from '../src/theme/icons';
import { FlowSwipeRow } from '../src/components/FlowSwipeRow';
import { CategorySelect, type CategoryOption } from '../src/components/CategorySelect';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { showToast } from '../src/lib/toast';
import { formatBRL } from '../src/lib/money';
import { ymdToBr, todaySP, addDays } from '../src/lib/dates';
import { mapPluggyAccountType, type PluggyAccount, type PluggyAccountLink, type PluggyInvestment, type PluggyReviewItem } from '../src/services/PluggyService';

/** v126 — agrupa os itens por conta/cartão vinculado, na ordem em que aparecem. */
function groupByLocalLabel(items: PluggyReviewItem[]): Array<{ label: string; items: PluggyReviewItem[] }> {
  const byLabel = new Map<string, PluggyReviewItem[]>();
  for (const item of items) {
    const arr = byLabel.get(item.localLabel) ?? [];
    arr.push(item);
    byLabel.set(item.localLabel, arr);
  }
  return [...byLabel.entries()].map(([label, groupItems]) => ({ label, items: groupItems }));
}

/** 2026-12-31 — histórico em dois níveis recolhidos: mês (recente
 *  primeiro) > conta vinculada, cada nível com a sua quantidade. */
const monthLongFmt = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
function monthLongLabel(ym: string): string {
  const label = monthLongFmt.format(new Date(`${ym}-01T00:00:00Z`));
  return label.charAt(0).toUpperCase() + label.slice(1);
}
function groupHistory(items: PluggyReviewItem[]) {
  const byYm = new Map<string, Map<string, PluggyReviewItem[]>>();
  for (const item of items) {
    const ym = item.date.slice(0, 7);
    const byLabel = byYm.get(ym) ?? new Map<string, PluggyReviewItem[]>();
    const arr = byLabel.get(item.localLabel) ?? [];
    arr.push(item);
    byLabel.set(item.localLabel, arr);
    byYm.set(ym, byLabel);
  }
  return [...byYm.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0))
    .map(([ym, byLabel]) => {
      const accounts = [...byLabel.entries()].map(([label, groupItems]) => ({ label, items: groupItems }));
      return { ym, label: monthLongLabel(ym), accounts, count: accounts.reduce((n, a) => n + a.items.length, 0) };
    });
}

/** Marca do que já foi feito, na linha cinza do histórico. */
function historyMark(status: PluggyReviewItem['status']): string {
  if (status === 'DISMISSED') return 'ignorado';
  if (status === 'ALREADY_IMPORTED') return 'importado';
  return 'efetivado';
}

/** v159 — cores dos cabeçalhos de seção (classes literais, para o NativeWind gerar). */
const TONES = {
  emerald: { dot: 'bg-emerald-600', title: 'text-emerald-700', pillBg: 'bg-emerald-100', pillText: 'text-emerald-700' },
  amber: { dot: 'bg-amber-500', title: 'text-amber-700', pillBg: 'bg-amber-100', pillText: 'text-amber-700' },
  slate: { dot: 'bg-slate-400', title: 'text-slate-700', pillBg: 'bg-slate-100', pillText: 'text-slate-600' },
} as const;

type Tone = keyof typeof TONES;

/** v159 — cabeçalho de seção com cor: bolinha, título, pílula de contagem
 *  e a setinha ▸/▾ quando é recolhível. v163 — sem o total em R$.
 *  Memoizado com props primitivas + onPress estável: repintar a tela
 *  (busy, categoria aberta, refreshing) não repinta os cabeçalhos. */
const SectionHead = React.memo(function SectionHead({ tone, title, count, onPress }: {
  tone: Tone; title: string; count: number; onPress?: () => void;
}) {
  const t = TONES[tone];
  const inner = (
    <View className="flex-row items-center gap-2 py-1">
      <View className={`w-2 h-2 rounded-full ${t.dot}`} />
      <Text className={`text-base font-bold ${t.title}`}>{title}</Text>
      <View className={`rounded-full px-2 py-0.5 ${t.pillBg}`}>
        <Text className={`text-xs font-bold ${t.pillText}`}>{count}</Text>
      </View>
    </View>
  );
  if (!onPress) return inner;
  return <Pressable onPress={onPress}>{inner}</Pressable>;
});

/**
 * Linha da revisão memoizada (desempenho, 2026-12-22): SÓ props
 * primitivas (o item é desmontado em campos) + handlers estáveis da
 * tela, que acham o item atual pela chave num ref. Assim busy,
 * categoria aberta/escolhida ou refreshing repintam só a linha afetada,
 * não a lista inteira. `categories` (array) só vai para a linha em
 * edição — nas outras vai null, senão a identidade do array quebraria
 * o memo de todas. JSX, classes, ordem e gesto idênticos ao renderItem
 * anterior; sem virtualizar (a lista continua montada inteira).
 */
const ReviewRow = React.memo(function ReviewRow({
  itemKey, description, date, localLabel, installmentLabel, reason, status,
  amountCents, txType, hasGroup, hasSimilar, similarDescription, similarDate,
  similarAmountCents, withActions, isBusy, isEditing, categoryLabelText,
  chosenCategoryId, categories, onPrimary, onSecondary, onEditCategory, onCategoryChange,
}: {
  itemKey: string;
  description: string;
  date: string;
  localLabel: string;
  installmentLabel: string | null;
  reason: string;
  status: PluggyReviewItem['status'];
  amountCents: number;
  txType: 'DEBIT' | 'CREDIT';
  hasGroup: boolean;
  hasSimilar: boolean;
  similarDescription: string | null;
  similarDate: string | null;
  similarAmountCents: number | null;
  withActions: boolean;
  isBusy: boolean;
  isEditing: boolean;
  categoryLabelText: string | null;
  chosenCategoryId: string | null;
  categories: CategoryOption[] | null;
  onPrimary: (key: string) => void;
  onSecondary: (key: string) => void;
  onEditCategory: (key: string) => void;
  onCategoryChange: (key: string, id: string | null) => void;
}) {
  const card = (
    <Card className="!py-3 mb-1">
      <View className="flex-row justify-between items-center gap-2">
        <View className="flex-1">
          <Text className="font-semibold text-slate-900" numberOfLines={2}>{description}</Text>
          <Text className="text-xs text-slate-500">
            {ymdToBr(date)} · {localLabel}
            {installmentLabel ? ` · ${installmentLabel}` : ''}
            {reason ? ` · ${reason}` : ''}
          </Text>
          {status === 'AMBIGUOUS' && hasSimilar ? (
            <Text className="text-xs text-amber-700">
              Parece com: {similarDescription} · {ymdToBr(similarDate ?? '').slice(0, 5)} · {formatBRL(similarAmountCents ?? 0)}
            </Text>
          ) : null}
          {status === 'TO_CONFIRM' ? (
            <Text className="text-xs text-amber-700">
              {hasGroup
                ? 'Grupo em aberto — deseja efetivar o total do mês?'
                : hasSimilar
                  ? `Previsto: ${similarDescription} · ${ymdToBr(similarDate ?? '').slice(0, 5)} · ${formatBRL(similarAmountCents ?? 0)} — deseja efetivar?`
                  : installmentLabel
                    ? `Previsto: ${installmentLabel} — deseja efetivar?`
                    : 'Lançamento previsto — deseja efetivar?'}
            </Text>
          ) : null}
        </View>
        <View className="flex-row items-center gap-2">
          {isBusy ? <ActivityIndicator /> : null}
          <Text className={`font-bold ${txType === 'CREDIT' ? 'text-emerald-600' : 'text-rose-600'}`}>
            {formatBRL(amountCents)}
          </Text>
        </View>
      </View>
      {withActions ? (
        isEditing ? (
          <View className="mt-2">
            <CategorySelect
              label="Categoria (opcional)"
              categories={categories ?? []}
              value={chosenCategoryId}
              onChange={(id) => onCategoryChange(itemKey, id)}
              filter={txType === 'CREDIT' ? 'CREDIT' : 'DEBIT'}
              allowEmpty
            />
          </View>
        ) : (
          <Pressable onPress={() => onEditCategory(itemKey)} className="mt-1">
            <Text className="text-xs text-slate-500">
              Categoria: {categoryLabelText ?? 'sem categoria'} — tocar para trocar
            </Text>
          </Pressable>
        )
      ) : null}
    </Card>
  );
  // v176 — "a efetivar": direita dá baixa no previsto/parcela, esquerda
  // deixa como novo para importar por fora (não some sem decisão dele).
  if (status === 'TO_CONFIRM') {
    return (
      <FlowSwipeRow
        primary={{ label: 'Efetivar', bgClass: 'bg-emerald-600', onPress: () => onPrimary(itemKey) }}
        actions={[{ label: 'Não efetivar', bgClass: 'bg-slate-500', onPress: () => onSecondary(itemKey) }]}
      >
        {card}
      </FlowSwipeRow>
    );
  }
  // v111 — swipe igual ao Fluxo: direita importa, esquerda ignora.
  if (status !== 'NEW_TX' && status !== 'AMBIGUOUS') return card;
  return (
    <FlowSwipeRow
      primary={{ label: 'Importar', bgClass: 'bg-emerald-600', onPress: () => onPrimary(itemKey) }}
      actions={[{ label: 'Ignorar', bgClass: 'bg-slate-500', onPress: () => onSecondary(itemKey) }]}
    >
      {card}
    </FlowSwipeRow>
  );
});

/** 2026-12-31 — linha do histórico: cinza porque já foi feito, com a
 *  marca do que foi (importado/efetivado/ignorado). Ignorado mantém o
 *  Restaurar onde já era. Memoizada igual à ReviewRow. */
const HistoryRow = React.memo(function HistoryRow({
  itemKey, description, date, mark, amountCents, isBusy, onRestore,
}: {
  itemKey: string;
  description: string;
  date: string;
  mark: string;
  amountCents: number;
  isBusy: boolean;
  onRestore: (key: string) => void;
}) {
  return (
    <Card className="!py-3 mb-1">
      <View className="flex-row justify-between items-center gap-2">
        <View className="flex-1">
          <Text className="font-semibold text-slate-500" numberOfLines={2}>{description}</Text>
          <Text className="text-xs text-slate-400">{ymdToBr(date).slice(0, 5)} · {mark}</Text>
        </View>
        <Text className="font-bold text-slate-400">{formatBRL(amountCents)}</Text>
      </View>
      {mark === 'ignorado' ? (
        <View className="mt-2">
          <Button label="Restaurar" variant="outline" onPress={() => onRestore(itemKey)} loading={isBusy} />
        </View>
      ) : null}
    </Card>
  );
});

/** Linha recolhida do histórico (mês, conta, Já vinculadas): toque
 *  generoso na linha inteira, só nome + número em cima, no canto da
 *  linha (CountBadge alert, padrão do app — Tiago, 2026-12-31), sem
 *  flechinha: clicou abre, clicou
 *  recolhe. Sem onToggle, a linha agrupada basta (nada a abrir).
 *  Dedo pousado segura o recolhimento automático. */
const HistoryHead = React.memo(function HistoryHead({ label, count, open, headKey, indent, amber, onToggle, onHold, onRelease }: {
  label: string; count: number; open: boolean; headKey: string; indent?: boolean; amber?: boolean;
  onToggle?: (key: string) => void;
  onHold: () => void;
  onRelease: () => void;
}) {
  const inner = (
    <>
      <Text className={`${indent ? 'text-sm' : 'text-base'} font-bold ${amber ? 'text-[#92600A]' : 'text-slate-900'}`}>{label}</Text>
      {count > 0 ? <CountBadge count={count} variant="alert" /> : null}
    </>
  );
  const className = `relative bg-white border border-[#E7E2D5] rounded-2xl ${indent ? 'ml-[18px] px-4 py-3' : 'px-[18px] py-[15px]'} mt-2`;
  if (!onToggle) return <View className={className}>{inner}</View>;
  return (
    <Pressable
      onPress={() => onToggle(headKey)}
      onPressIn={onHold}
      onPressOut={onRelease}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${count} ${count === 1 ? 'item' : 'itens'}`}
      accessibilityState={{ expanded: open }}
      hitSlop={6}
      className={`${className} active:opacity-70`}
    >
      {inner}
    </Pressable>
  );
});

export default function PluggyRevisaoScreen() {
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  /** Maior dataVersion gerada por ação DESTA tela (importar/efetivar/
   *  ignorar/restaurar): a lista já foi atualizada otimisticamente, então
   *  o useDataEffect não pode recarregar a Revisão por causa dela — era
   *  isso que apagava a lista com "Buscando…" a cada swipe. As outras
   *  telas continuam recarregando ao ganhar foco. */
  const selfVersionRef = React.useRef(0);
  const bumpSelf = React.useCallback(() => {
    // Sem assinar dataVersion: lê o valor corrente só na hora do bump
    // (assinar fazia a tela inteira repintar a cada bump de qualquer tela).
    selfVersionRef.current = Math.max(selfVersionRef.current, useAppStore.getState().dataVersion) + 1;
    bump();
  }, [bump]);
  /** Já pintou a lista uma vez: recarga não apaga a tela com "Buscando…". */
  const hasLoadedRef = React.useRef(false);
  const [items, setItems] = React.useState<PluggyReviewItem[]>([]);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [chosen, setChosen] = React.useState<Record<string, string | null>>({});
  /** Atualizando por trás com a lista guardada já na tela. */
  const [refreshing, setRefreshing] = React.useState(false);
  /** Sem lista guardada e a busca estourou o prazo/falhou: erro com retry. */
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const loadSeqRef = React.useRef(0);
  /** Carga já aplicada: o caminho do prazo e o da chegada não aplicam 2×. */
  const appliedSeqRef = React.useRef(0);
  // 2026-12-31 (Tiago, print aprovado) — tela Conciliar: pílulas Contas
  // e Lançamentos, uma aba por vez. Abertura: as duas com pendente =
  // recolhido (ele escolhe); só uma = abre direto nela; nenhuma = só as
  // pílulas. Conta nova decide AQUI (o aviso mandando pra Bancos morreu).
  const [tab, setTab] = React.useState<'contas' | 'lancamentos' | null>(null);
  const tabChosenRef = React.useRef(false);
  const tabRef = React.useRef<'contas' | 'lancamentos' | null>(null);
  const chooseTab = React.useCallback((next: 'contas' | 'lancamentos' | null) => {
    tabRef.current = next;
    setTab(next);
  }, []);
  const [undecided, setUndecided] = React.useState(0);
  const [contasNovas, setContasNovas] = React.useState<Array<
    | { kind: 'account'; acc: PluggyAccount }
    | { kind: 'investment'; inv: PluggyInvestment }
  > | null>(null);
  const [links, setLinks] = React.useState<Record<string, PluggyAccountLink>>({});
  const [localAccounts, setLocalAccounts] = React.useState<Array<{ id: string; label: string }>>([]);
  const [localSavings, setLocalSavings] = React.useState<Array<{ id: string; label: string }>>([]);
  const [localCards, setLocalCards] = React.useState<Array<{ id: string; label: string }>>([]);
  /** Destino escolhido na linha "Ligar à conta <nome> ›" por conta nova. */
  const [destino, setDestino] = React.useState<Record<string, string>>({});
  const [editingDestinoId, setEditingDestinoId] = React.useState<string | null>(null);
  const [busyContaId, setBusyContaId] = React.useState<string | null>(null);
  /** v136 — loading só no item tocado ('ALL' = o botão "Importar todos"). */
  const [busyKey, setBusyKey] = React.useState<string | null>(null);
  /** v136 — categoria sendo trocada (só um item por vez mostra o seletor). */
  const [editingCategoryKey, setEditingCategoryKey] = React.useState<string | null>(null);
  /** 2026-12-31 — histórico tudo recolhido: um mês aberto por vez, uma
   *  conta aberta por vez dentro dele; tocar de novo recolhe. */
  const [openHistMonth, setOpenHistMonth] = React.useState<string | null>(null);
  const [openHistAccount, setOpenHistAccount] = React.useState<string | null>(null);
  const [vinculadasOpen, setVinculadasOpen] = React.useState(false);
  const [openVinculadaGroup, setOpenVinculadaGroup] = React.useState<string | null>(null);
  /** Histórico guardado no aparelho (importados gravados + feitos da
   *  última lista): continua lá mesmo se a busca voltar vazia. */
  const [localHistory, setLocalHistory] = React.useState<PluggyReviewItem[]>([]);
  /** Dedo pousado no histórico segura o recolhimento automático. */
  const [histHolding, setHistHolding] = React.useState(false);
  const holdHistory = React.useCallback(() => setHistHolding(true), []);
  const releaseHistory = React.useCallback(() => setHistHolding(false), []);
  // Rolando, o relógio pausa e só rearma 0,7s depois de parar (igual
  // Bancos): recolher no meio da rolagem colapsava a altura sob o dedo
  // e duplicava o texto na tela (vídeo 2026-12-31).
  const [histScrolling, setHistScrolling] = React.useState(false);
  const scrollEndRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const onConciliarScroll = React.useCallback(() => {
    setHistScrolling(true);
    if (scrollEndRef.current) clearTimeout(scrollEndRef.current);
    scrollEndRef.current = setTimeout(() => setHistScrolling(false), 700);
  }, []);
  // Aberto parado recolhe sozinho em ~3,5s (pedido dele neste vídeo;
  // resto do app usa 2,5s). Qualquer abertura/troca rearma o relógio.
  React.useEffect(() => {
    if (histHolding || histScrolling) return;
    if (!openHistMonth && !openHistAccount && !vinculadasOpen && !openVinculadaGroup) return;
    const timer = setTimeout(() => {
      setOpenHistMonth(null);
      setOpenHistAccount(null);
      setVinculadasOpen(false);
      setOpenVinculadaGroup(null);
    }, 3500);
    return () => clearTimeout(timer);
  }, [histHolding, histScrolling, openHistMonth, openHistAccount, vinculadasOpen, openVinculadaGroup]);
  /** Espelho do estado para os handlers estáveis das linhas memoizadas:
   *  eles recebem só a chave e acham o item/categoria ATUAIS aqui, sem
   *  fechar sobre a lista do render em que a linha foi criada (categoria
   *  trocada na mão e rollback otimista dependem disso). Layout effect:
   *  atualiza logo após o commit, antes de qualquer toque/gesto. */
  const contasNovasRef = React.useRef<typeof contasNovas>(null);
  const itemsRef = React.useRef<PluggyReviewItem[]>([]);
  const chosenRef = React.useRef<Record<string, string | null>>({});
  React.useLayoutEffect(() => {
    itemsRef.current = items;
    chosenRef.current = chosen;
    contasNovasRef.current = contasNovas;
  }, [items, chosen, contasNovas]);

  const applyReview = React.useCallback((reviewItems: PluggyReviewItem[]) => {
    setItems(reviewItems);
    hasLoadedRef.current = true;
    setLoadError(null);
    // Categoria já escolhida na mão não se perde numa recarga.
    setChosen((prev) => {
      const next: Record<string, string | null> = {};
      for (const item of reviewItems) next[item.key] = item.key in prev ? prev[item.key] : item.suggestedCategoryId;
      return next;
    });
  }, []);

  const load = React.useCallback(async (force = false) => {
    const seq = ++loadSeqRef.current;
    // Lista local primeiro: a última revisão guardada no aparelho pinta
    // na hora (nem a abertura a frio espera a rede); a rede atualiza por
    // trás sem apagar a tela.
    const cached = services.pluggy.getLastReview() ?? (await services.pluggy.getPersistedReview());
    if (seq !== loadSeqRef.current) return;
    if (cached && !hasLoadedRef.current) {
      applyReview(cached.items);
    }
    // 2026-12-31 (vídeo do Tiago): "Buscando…" não segura mais a tela
    // inteira — pílulas e abas pintam do dado local e a sincronização
    // é só o sinal discreto "Atualizando…" ao lado das pílulas.
    setRefreshing(true);
    try {
      const dateTo = todaySP();
      const dateFrom = addDays(dateTo, -30);
      // Prazo cobre a carga INTEIRA (categorias + sincronização +
      // contagem), não só a rede: qualquer etapa travada vira erro com
      // "Tentar de novo", nunca "Buscando…" eterno.
      const work = (async () => {
        const cats = await services.form.loadCategories();
        if (seq === loadSeqRef.current) setCategories(cats);
        // A tela espera SÓ a revisão (lançamentos). Contas/investimentos
        // do syncAll rodam por trás: esperar o syncAll inteiro somava a
        // rodada mais lenta (contas/investimentos) no "Buscando…" mesmo
        // com os lançamentos já prontos (vídeo 2026-12-21: 9s + erro).
        // Se a Início já sincroniza, fetchReview junta no mesmo voo.
        const reviewPromise = services.pluggy.fetchReview(dateFrom, dateTo, cats, { force });
        // Contas/investimentos por trás alimentam a aba Contas (decidir
        // aqui); a revisão não espera por eles.
        void services.pluggy.syncAll(dateFrom, dateTo, cats, { force })
          .then(async (res) => {
            if (seq !== loadSeqRef.current) return;
            const [savedLinks, accs, cards] = await Promise.all([
              services.pluggy.getAccountLinks(),
              services.form.loadAllAndSavingsAccounts(),
              services.form.loadCards(),
            ]);
            if (seq !== loadSeqRef.current) return;
            setLinks(savedLinks);
            setLocalAccounts(accs.all);
            setLocalSavings(accs.savings);
            setLocalCards(cards);
            const novas: typeof contasNovas = [
              ...res.accounts
                .filter((a) => mapPluggyAccountType(a.type) && !savedLinks[a.id])
                .map((acc) => ({ kind: 'account' as const, acc })),
              ...res.investments
                .filter((i) => !savedLinks[i.id])
                .map((inv) => ({ kind: 'investment' as const, inv })),
            ];
            setContasNovas(novas);
            setUndecided(novas.length);
          })
          .catch(() => {});
        const review = await reviewPromise;
        const undecidedCount = await services.pluggy.countUndecided().catch(() => 0);
        return { synced: { review }, undecidedCount };
      })();
      // Se estourar o prazo, a busca continua por trás e a lista entra
      // quando chegar — a tela é que não fica presa no "Buscando…".
      const applyOnce = (synced: { review: { items: PluggyReviewItem[] } }, undecidedCount: number) => {
        if (seq !== loadSeqRef.current || appliedSeqRef.current === seq) return;
        appliedSeqRef.current = seq;
        setUndecided((prev) => (contasNovasRef.current ? prev : undecidedCount));
        applyReview(synced.review.items);
        if (!tabChosenRef.current && tabRef.current === null) {
          const lanc = synced.review.items.filter(
            (i) => i.status === 'NEW_TX' || i.status === 'AMBIGUOUS' || i.status === 'TO_CONFIRM'
          ).length;
          if (undecidedCount > 0 && lanc === 0) chooseTab('contas');
          else if (lanc > 0 && undecidedCount === 0) chooseTab('lancamentos');
        }
      };
      void work.then(({ synced, undecidedCount }) => applyOnce(synced, undecidedCount)).catch(() => {});
      const { synced, undecidedCount } = await Promise.race([
        work,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('A sincronização demorou demais — confira a internet e tente de novo')), 15000)
        ),
      ]);
      applyOnce(synced, undecidedCount);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      const message = err instanceof Error ? err.message : String(err);
      // Com lista na tela, erro vira aviso; sem lista, vira tela de erro
      // com "Tentar de novo" — nunca "Buscando…" eterno.
      if (hasLoadedRef.current) showToast(message, 'err');
      else setLoadError(message);
    } finally {
      if (seq === loadSeqRef.current) {
        setRefreshing(false);
      }
    }
  }, [services, applyReview, chooseTab]);

  // Dado local pinta na montagem, fora da fila global e sem rede
  // (2026-12-31, vídeo do Tiago): quantidades das pílulas, contas sem
  // decisão guardadas, última lista de lançamentos e a decisão de
  // abertura (recolhido/direto na aba) vêm do aparelho na hora; a
  // sincronização atualiza por trás.
  React.useEffect(() => {
    let alive = true;
    void (async () => {
      const [cached, novas, undecidedCount, savedLinks, accs, cards, importedLocal] = await Promise.all([
        services.pluggy.getPersistedReview().catch(() => null),
        services.pluggy.getUndecidedAccounts().catch(() => []),
        services.pluggy.countUndecided().catch(() => 0),
        services.pluggy.getAccountLinks().catch(() => ({})),
        services.form.loadAllAndSavingsAccounts().catch(() => ({ all: [], savings: [] })),
        services.form.loadCards().catch(() => []),
        services.pluggy.getLocalHistoryItems().catch(() => []),
      ]);
      if (!alive) return;
      if (cached && !hasLoadedRef.current) applyReview(cached.items);
      // Histórico do aparelho: importados gravados + feitos (efetivado/
      // ignorado) da última lista guardada, sem duplicar chave.
      const localByKey = new Map<string, PluggyReviewItem>();
      for (const item of importedLocal) localByKey.set(item.key, item);
      for (const item of cached?.items ?? []) {
        if (item.status !== 'NEW_TX' && item.status !== 'AMBIGUOUS' && item.status !== 'TO_CONFIRM') {
          localByKey.set(item.key, item);
        }
      }
      setLocalHistory([...localByKey.values()]);
      setContasNovas((prev) => prev ?? novas);
      setUndecided((prev) => (contasNovasRef.current ? prev : Math.max(undecidedCount, novas.length)));
      setLinks(savedLinks);
      setLocalAccounts(accs.all);
      setLocalSavings(accs.savings);
      setLocalCards(cards);
      if (!tabChosenRef.current && tabRef.current === null) {
        const lanc = (cached?.items ?? []).filter(
          (i) => i.status === 'NEW_TX' || i.status === 'AMBIGUOUS' || i.status === 'TO_CONFIRM'
        ).length;
        const contas = Math.max(undecidedCount, novas.length);
        if (contas > 0 && lanc === 0) chooseTab('contas');
        else if (lanc > 0 && contas === 0) chooseTab('lancamentos');
      }
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useDataEffect((_services, _isCurrent, version) => {
    // Bump gerado por ação desta tela: lista já está certa (otimista).
    if (version <= selfVersionRef.current) return;
    return load();
  }, []);

  // Vigia do "Buscando…": só para carga que nem começou (fila global
  // ocupada). 25s > prazo de 15s do load: nunca vira erro com a busca
  // ainda viva chegando logo depois (vídeo 2026-12-21: erro aos 8s,
  // lista aos 9s).
  React.useEffect(() => {
    if (!refreshing || items.length > 0) return;
    const timer = setTimeout(() => {
      setRefreshing(false);
      setLoadError('A sincronização demorou demais — confira a internet e tente de novo');
    }, 25000);
    return () => clearTimeout(timer);
  }, [refreshing, items.length]);

  /** Otimista: muda o status na hora (o item sai da seção no swipe) e
   *  devolve o rollback para o caso de a gravação falhar. O retrato do
   *  rollback sai do itemsRef (lista atual), não de um fechamento de
   *  render antigo — handler estável de linha memoizada não pode
   *  restaurar status velho. */
  const optimisticStatus = React.useCallback((keys: Set<string>, status: PluggyReviewItem['status'], reason: string) => {
    const previous = new Map<string, { status: PluggyReviewItem['status']; reason: string }>();
    for (const i of itemsRef.current) if (keys.has(i.key)) previous.set(i.key, { status: i.status, reason: i.reason });
    setItems((prev) => prev.map((i) => (keys.has(i.key) ? { ...i, status, reason } : i)));
    services.pluggy.updateLastReviewStatus(
      new Map([...keys].map((key) => [key, { status, reason }]))
    );
    return () => {
      setItems((prev) => prev.map((i) => {
        const back = previous.get(i.key);
        return back ? { ...i, status: back.status, reason: back.reason } : i;
      }));
      services.pluggy.updateLastReviewStatus(previous);
    };
  }, [services]);

  const importItems = React.useCallback(async (selected: PluggyReviewItem[]) => {
    if (!selected.length) return;
    // v136 — loading só no item tocado (ou no botão, quando importa todos).
    setBusyKey(selected.length > 1 ? 'ALL' : selected[0].key);
    // Otimista: sai dos novos na hora do swipe, sem esperar a gravação.
    const rollback = optimisticStatus(new Set(selected.map((i) => i.key)), 'ALREADY_IMPORTED', 'Importado agora');
    try {
      const res = await services.pluggy.importReviewed(
        // Categoria do chosenRef: a escolhida na mão vale mesmo com o
        // handler estável (sem fechar sobre o chosen de um render só).
        selected.map((item) => ({ item, categoryId: chosenRef.current[item.key] ?? null }))
      );
      showToast(
        res.errors.length
          ? `${res.created} importado(s) · ${res.errors.length} erro(s): ${res.errors[0]}`
          : `${res.created} lançamento(s) importado(s)${res.skipped ? ` · ${res.skipped} já existiam` : ''}`
      );
      bumpSelf();
      // Com erro parcial não dá para saber qual item falhou: recarrega
      // em silêncio (a lista continua visível) para mostrar o real.
      if (res.errors.length > 0) await load();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusyKey(null);
    }
  }, [services, bumpSelf, load, optimisticStatus]);

  /** v176 — efetiva o previsto/parcela: dá baixa em vez de criar um
   *  lançamento novo. Na tela, o efetivado vira "já existe" na hora. */
  const confirmItem = React.useCallback(async (item: PluggyReviewItem) => {
    setBusyKey(item.key);
    const rollback = optimisticStatus(
      new Set([item.key]),
      item.installmentId ? 'INSTALLMENT_MATCHED' : 'MATCHED_AUTO',
      'Efetivado agora'
    );
    try {
      await services.pluggy.confirmPending(item);
      showToast('Efetivado');
      bumpSelf();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusyKey(null);
    }
  }, [services, bumpSelf, optimisticStatus]);

  /** v176 — não efetiva nada: a linha volta a ser "Novo" para importar
   *  por fora (a linha do banco tem que ser integrada de um jeito ou de outro). */
  const declineConfirm = React.useCallback((item: PluggyReviewItem) => {
    setItems((prev) => prev.map((i) => (i.key === item.key ? { ...i, status: 'NEW_TX', reason: 'Sem lançamento com esse valor e data' } : i)));
    showToast('Não efetivado — ficou como novo para importar');
  }, []);

  /** v136 — nome da categoria para o textinho ("Categoria: Mercado"),
   *  pré-calculado por id (antes: 2 finds por item a cada render). */
  const categoryLabels = React.useMemo(() => {
    const byId = new Map(categories.map((c) => [c.id, c]));
    const labels = new Map<string, string>();
    for (const cat of categories) {
      const parent = cat.parent_id ? byId.get(cat.parent_id) : null;
      labels.set(cat.id, parent ? `${parent.name} › ${cat.name}` : cat.name);
    }
    return labels;
  }, [categories]);
  const categoryLabel = (id: string | null): string | null =>
    id ? categoryLabels.get(id) ?? null : null;

  /** v111 — ignora o lançamento: não volta mais na revisão nem no sincronizar. */
  const dismissItem = React.useCallback(async (item: PluggyReviewItem) => {
    setBusyKey(item.key);
    const rollback = optimisticStatus(new Set([item.key]), 'DISMISSED', 'Ignorado na revisão');
    try {
      await services.pluggy.dismissPluggyTx(item.key);
      showToast('Ignorado — não volta mais na revisão');
      bumpSelf();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusyKey(null);
    }
  }, [services, bumpSelf, optimisticStatus]);

  const restoreItem = React.useCallback(async (item: PluggyReviewItem) => {
    setBusyKey(item.key);
    const rollback = optimisticStatus(new Set([item.key]), 'NEW_TX', '');
    try {
      await services.pluggy.restorePluggyTx(item.key);
      showToast('De volta aos novos');
      bumpSelf();
    } catch (err) {
      rollback();
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusyKey(null);
    }
  }, [services, bumpSelf, optimisticStatus]);

  // Handlers estáveis das linhas/cabeçalhos memoizados: recebem só a
  // chave e resolvem o item ATUAL no itemsRef (status pode ter mudado
  // desde que a linha pintou — ex.: swipe repetido depois do otimista
  // não importa/efetiva de novo, cai no status novo e não faz nada).
  const onRowPrimary = React.useCallback((key: string) => {
    const item = itemsRef.current.find((i) => i.key === key);
    if (!item) return;
    if (item.status === 'TO_CONFIRM') void confirmItem(item);
    else if (item.status === 'NEW_TX' || item.status === 'AMBIGUOUS') void importItems([item]);
  }, [confirmItem, importItems]);
  const onRowSecondary = React.useCallback((key: string) => {
    const item = itemsRef.current.find((i) => i.key === key);
    if (!item) return;
    if (item.status === 'TO_CONFIRM') declineConfirm(item);
    else if (item.status === 'NEW_TX' || item.status === 'AMBIGUOUS') void dismissItem(item);
  }, [declineConfirm, dismissItem]);
  const onRestoreRow = React.useCallback((key: string) => {
    const item = itemsRef.current.find((i) => i.key === key);
    if (item) void restoreItem(item);
  }, [restoreItem]);
  const onEditCategory = React.useCallback((key: string) => setEditingCategoryKey(key), []);
  const onCategoryChange = React.useCallback((key: string, id: string | null) => {
    setChosen((prev) => ({ ...prev, [key]: id }));
    setEditingCategoryKey(null);
  }, []);
  const toggleHistMonth = React.useCallback((ym: string) => {
    setOpenHistMonth((cur) => (cur === ym ? null : ym));
    setOpenHistAccount(null);
  }, []);
  const toggleHistAccount = React.useCallback((key: string) => {
    setOpenHistAccount((cur) => (cur === key ? null : key));
  }, []);
  const toggleVinculadas = React.useCallback(() => {
    setVinculadasOpen((v) => !v);
    setOpenVinculadaGroup(null);
  }, []);
  const toggleVinculadaGroup = React.useCallback((key: string) => {
    setOpenVinculadaGroup((cur) => (cur === key ? null : key));
  }, []);

  // Seções e agrupamentos memoizados: repintar (busy, categoria aberta)
  // não refaz filter/group da lista inteira.
  const { novos, ambiguos, aEfetivar, existentes, ignorados } = React.useMemo(() => {
    const out = {
      novos: [] as PluggyReviewItem[], ambiguos: [] as PluggyReviewItem[],
      aEfetivar: [] as PluggyReviewItem[], existentes: [] as PluggyReviewItem[],
      ignorados: [] as PluggyReviewItem[],
    };
    for (const i of items) {
      if (i.status === 'NEW_TX') out.novos.push(i);
      else if (i.status === 'AMBIGUOUS') out.ambiguos.push(i);
      else if (i.status === 'TO_CONFIRM') out.aEfetivar.push(i);
      else if (i.status === 'DISMISSED') out.ignorados.push(i);
      else out.existentes.push(i);
    }
    return out;
  }, [items]);
  const novosGrouped = React.useMemo(() => groupByLocalLabel(novos), [novos]);
  const aEfetivarGrouped = React.useMemo(() => groupByLocalLabel(aEfetivar), [aEfetivar]);
  const ambiguosGrouped = React.useMemo(() => groupByLocalLabel(ambiguos), [ambiguos]);
  // Histórico = feitos da busca atual + feitos guardados no aparelho,
  // sem duplicar chave; a busca atual vence (status mais novo) e item
  // que voltou a pendente (restaurado) sai do histórico.
  const historicoItems = React.useMemo(() => {
    const pendingKeys = new Set([...novos, ...ambiguos, ...aEfetivar].map((i) => i.key));
    const byKey = new Map<string, PluggyReviewItem>();
    for (const item of localHistory) if (!pendingKeys.has(item.key)) byKey.set(item.key, item);
    for (const item of [...existentes, ...ignorados]) byKey.set(item.key, item);
    return [...byKey.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }, [localHistory, existentes, ignorados, novos, ambiguos, aEfetivar]);
  const historico = React.useMemo(() => groupHistory(historicoItems), [historicoItems]);
  const historicoCount = historicoItems.length;
  /** Já vinculadas (aba Contas, só leitura): vínculo salvo, sem as
   *  recusadas, AGRUPADO por conta do app com nome completo — os CDBs
   *  vinculados à mesma poupança são uma linha só com a quantidade
   *  (vídeo 2026-12-31: 23 linhas "Caução · poupança" repetidas).
   *  Saldo zero sai desta tela (continua vinculado, só não aparece —
   *  vídeo 2026-12-31 21:21); bolinhas contam o que aparece. Conta/
   *  cartão sem saldo guardado (null) continua aparecendo. */
  const vinculadas = React.useMemo(
    () => Object.values(links).filter((l) => l.kind !== 'declined' && l.balanceCents !== 0),
    [links]
  );
  const vinculadasGrouped = React.useMemo(() => {
    const fullLabel = (l: PluggyAccountLink): string => {
      const pool = l.kind === 'card' ? localCards : l.kind === 'investment' ? localSavings : localAccounts;
      return pool.find((o) => o.id === l.localId)?.label
        ?? localAccounts.find((o) => o.id === l.localId)?.label
        ?? l.label;
    };
    const byGroup = new Map<string, { key: string; label: string; links: PluggyAccountLink[] }>();
    for (const l of vinculadas) {
      const key = `${l.kind}:${l.localId}`;
      const group = byGroup.get(key) ?? { key, label: fullLabel(l), links: [] };
      group.links.push(l);
      byGroup.set(key, group);
    }
    return [...byGroup.values()].sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
  }, [vinculadas, localAccounts, localSavings, localCards]);

  // Monta o elemento da linha memoizada desmontando o item em props
  // primitivas. busy/editing são booleanos por linha (só a afetada
  // muda), o rótulo da categoria só vai onde ele aparece (com ações e
  // fora de edição) e o array de categorias + id escolhido só vão para
  // a linha em edição — o resto recebe null constante e o memo segura.
  const renderReviewRow = (item: PluggyReviewItem, withActions: boolean) => {
    const isEditing = editingCategoryKey === item.key;
    return (
      <ReviewRow
        key={item.key}
        itemKey={item.key}
        description={item.description}
        date={item.date}
        localLabel={item.localLabel}
        installmentLabel={item.installmentLabel}
        reason={item.reason}
        status={item.status}
        amountCents={item.amountCents}
        txType={item.pluggyTx.type}
        hasGroup={!!item.groupId}
        hasSimilar={!!item.similarTx}
        similarDescription={item.similarTx?.description ?? null}
        similarDate={item.similarTx?.date ?? null}
        similarAmountCents={item.similarTx?.amountCents ?? null}
        withActions={withActions}
        isBusy={busyKey === item.key}
        isEditing={isEditing}
        categoryLabelText={withActions && !isEditing ? categoryLabel(chosen[item.key] ?? null) : null}
        chosenCategoryId={isEditing ? chosen[item.key] ?? null : null}
        categories={isEditing ? categories : null}
        onPrimary={onRowPrimary}
        onSecondary={onRowSecondary}
        onEditCategory={onEditCategory}
        onCategoryChange={onCategoryChange}
      />
    );
  };

  const renderHistoryRow = (item: PluggyReviewItem) => (
    <HistoryRow
      key={item.key}
      itemKey={item.key}
      description={item.description}
      date={item.date}
      mark={historyMark(item.status)}
      amountCents={item.amountCents}
      isBusy={busyKey === item.key}
      onRestore={onRestoreRow}
    />
  );

  /** v126 — cada seção sai agrupada por conta/cartão vinculado. */
  const renderGrouped = (grouped: Array<{ label: string; items: PluggyReviewItem[] }>, withActions: boolean) => (
    <>
      {grouped.map((g) => (
        <View key={g.label} className="mb-2">
          <Text className="text-sm font-semibold text-slate-900 mb-1">{g.label} ({g.items.length})</Text>
          {g.items.map((item) => renderReviewRow(item, withActions))}
        </View>
      ))}
    </>
  );


  // --- Aba Contas: decidir o vínculo aqui (lógica reaproveitada de Bancos) ---
  const destinoOptions = (item: NonNullable<typeof contasNovas>[number]) =>
    item.kind === 'investment'
      ? localSavings
      : mapPluggyAccountType(item.acc.type) === 'CREDIT'
        ? localCards
        : localAccounts;
  const destinoAtual = (item: NonNullable<typeof contasNovas>[number]) => {
    const options = destinoOptions(item);
    const chosenId = destino[item.kind === 'account' ? item.acc.id : item.inv.id];
    if (chosenId) return options.find((o) => o.id === chosenId) ?? null;
    // Sugestão: conta do app com o nome do banco (ex.: "Inter · Corrente").
    const name = item.kind === 'account' ? item.acc.name : item.inv.name;
    const bank = name.split(/[\s·-]/)[0]?.toLowerCase();
    return options.find((o) => bank && o.label.toLowerCase().includes(bank)) ?? options[0] ?? null;
  };
  const resolveConta = async (id: string, link: PluggyAccountLink | null, inv?: PluggyInvestment) => {
    setBusyContaId(id);
    try {
      if (inv && link) {
        await services.pluggy.linkInvestment(inv, link.localId, link.label);
        setLinks((prev) => ({ ...prev, [id]: link }));
      }
      else if (link) {
        const next = { ...links, [id]: link };
        setLinks(next);
        await services.pluggy.saveAccountLinks(next);
      }
      setContasNovas((prev) => (prev ? prev.filter((c) => (c.kind === 'account' ? c.acc.id : c.inv.id) !== id) : prev));
      setUndecided((n) => Math.max(0, n - 1));
      setEditingDestinoId(null);
      bumpSelf();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setBusyContaId(null);
    }
  };

  const lancPendentes = novos.length + ambiguos.length + aEfetivar.length;
  const pill = (key: 'contas' | 'lancamentos', label: string, count: number) => {
    const on = tab === key;
    return (
      <Pressable
        key={key}
        onPress={() => { tabChosenRef.current = true; chooseTab(key); }}
        accessibilityRole="button"
        accessibilityLabel={count > 0 ? `${label}, ${count} pendente${count === 1 ? '' : 's'}` : label}
        accessibilityState={{ selected: on }}
        className={`relative flex-row items-center rounded-full px-4 py-2 border ${on ? 'bg-[#064E3B] border-[#064E3B]' : 'bg-white border-slate-200'}`}
      >
        <Text className={`text-sm font-bold ${on ? 'text-white' : 'text-slate-700'}`}>{label}</Text>
        {count > 0 ? <CountBadge count={count} variant="alert" /> : null}
      </Pressable>
    );
  };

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
      <Text className="text-2xl font-bold text-white flex-1">Conciliar</Text>
    </View>
  );

  return (
    <Screen
      hero={hero}
      onScroll={onConciliarScroll}
      headerArea={
        <View className="flex-row items-center gap-2">
          {pill('contas', 'Contas', undecided)}
          {pill('lancamentos', 'Lançamentos', lancPendentes)}
          {refreshing ? (
            <View className="flex-row items-center gap-1.5">
              <ActivityIndicator size="small" />
              <Text className="text-xs text-slate-500">Atualizando…</Text>
            </View>
          ) : null}
        </View>
      }
    >
      {loadError && items.length === 0 && (contasNovas?.length ?? 0) === 0 ? (
        <Card>
          <Text className="font-semibold text-slate-900">Não consegui buscar agora</Text>
          <Text className="text-sm text-slate-500 mt-1">{loadError}</Text>
          <View className="mt-3">
            <Button label="Tentar de novo" onPress={() => void load(true)} bg="bg-[#064E3B]" />
          </View>
        </Card>
      ) : tab === 'contas' ? (
        <>
        {contasNovas === null || (contasNovas.length === 0 && refreshing) ? (
          <View className="flex-row items-center gap-2 px-1 py-2">
            <ActivityIndicator size="small" />
            <Text className="text-slate-500 text-sm">Buscando…</Text>
          </View>
        ) : contasNovas.length === 0 ? (
          <Text className="text-slate-500 text-sm px-1 py-2">Nada pendente</Text>
        ) : (
          contasNovas.map((item) => {
            const id = item.kind === 'account' ? item.acc.id : item.inv.id;
            const name = item.kind === 'account' ? item.acc.name : item.inv.name;
            const dest = destinoAtual(item);
            const options = destinoOptions(item);
            const isCard = item.kind === 'account' && mapPluggyAccountType(item.acc.type) === 'CREDIT';
            const destLabel = item.kind === 'investment' ? 'poupança' : isCard ? 'cartão' : 'conta';
            return (
              <Card key={id} className="gap-1">
                <Text className="font-bold text-slate-900">{name}</Text>
                <Text className="text-xs text-slate-500">Conta nova encontrada na sincronização</Text>
                <Pressable
                  onPress={() => setEditingDestinoId((cur) => (cur === id ? null : id))}
                  accessibilityRole="button"
                  accessibilityLabel={`Ligar à ${destLabel} ${dest?.label ?? 'nenhuma'} — tocar para trocar`}
                  className="flex-row items-center gap-1.5 mt-2 active:opacity-70"
                >
                  <Text className="text-sm text-slate-500">Ligar à {destLabel}</Text>
                  <Text className="text-sm font-bold text-emerald-700">{dest ? `${dest.label} ›` : 'nenhuma cadastrada'}</Text>
                </Pressable>
                {editingDestinoId === id ? (
                  <View className="mt-2">
                    <Select
                      label={item.kind === 'investment' ? 'Poupança no MyFinance' : isCard ? 'Cartão no MyFinance' : 'Conta no MyFinance'}
                      items={options}
                      selectedId={dest?.id ?? null}
                      onSelect={(sel) => {
                        if (sel) setDestino((prev) => ({ ...prev, [id]: sel }));
                        setEditingDestinoId(null);
                      }}
                    />
                  </View>
                ) : null}
                <View className="flex-row gap-[9px] mt-3">
                  <View className="flex-1">
                    <Button
                      label="Vincular"
                      disabled={!dest}
                      loading={busyContaId === id}
                      onPress={() => {
                        if (!dest) return;
                        const kind = item.kind === 'investment' ? 'investment' : isCard ? 'card' : 'account';
                        void resolveConta(id, {
                          kind, localId: dest.id, label: dest.label,
                          // Conta/cartão já nasce com o saldo da sincronização
                          // (2026-12-31): detalhe nunca pelado sem valor.
                          ...(item.kind === 'account' && item.acc.balance != null
                            ? { balanceCents: Math.round(item.acc.balance * 100) }
                            : {}),
                        }, item.kind === 'investment' ? item.inv : undefined);
                      }}
                    />
                  </View>
                  <View className="flex-1">
                    <Button
                      label="Não quero vincular"
                      variant="outline"
                      outlineClass="bg-[#FEF3C7] border border-[#F59E0B]"
                      outlineTextClass="text-[#92600A]"
                      loading={busyContaId === id}
                      onPress={() => void resolveConta(id, { kind: 'declined', localId: '', label: 'Não quero vincular' })}
                    />
                  </View>
                </View>
              </Card>
            );
          })
        )}
        {vinculadas.length > 0 ? (
          <View className="mt-4">
            <Text className="text-xs font-extrabold tracking-wider text-slate-500">HISTÓRICO</Text>
            <HistoryHead
              label="Já vinculadas"
              count={vinculadas.length}
              open={vinculadasOpen}
              headKey="vinculadas"
              onToggle={toggleVinculadas}
              onHold={holdHistory}
              onRelease={releaseHistory}
            />
            {vinculadasOpen ? (
              <View onTouchStart={holdHistory} onTouchEnd={releaseHistory} onTouchCancel={releaseHistory}>
                {vinculadasGrouped.map((g) => {
                  const groupOpen = openVinculadaGroup === g.key;
                  // Todo grupo expande (vídeo 2026-12-31 21:21: Inter e
                  // Inter ••6830 não abriam porque só investimento tem
                  // saldo guardado e o toque dependia disso).
                  return (
                    <View key={g.key}>
                      <HistoryHead
                        label={g.label}
                        count={g.links.length}
                        open={groupOpen}
                        headKey={g.key}
                        indent
                        amber
                        onToggle={toggleVinculadaGroup}
                        onHold={holdHistory}
                        onRelease={releaseHistory}
                      />
                      {groupOpen
                        ? g.links.map((l, idx) => (
                            <Card key={`${g.key}-${idx}`} className="!py-3 mb-1 mt-2 ml-[18px]">
                              <View className="flex-row items-center gap-2">
                                <Text className="font-semibold text-slate-500 flex-1">
                                  {l.kind === 'card' ? 'Cartão' : l.kind === 'investment' ? 'Investimento' : 'Conta'}
                                </Text>
                                {l.balanceCents != null ? (
                                  <Text className="font-bold text-slate-400">{formatBRL(l.balanceCents)}</Text>
                                ) : null}
                              </View>
                            </Card>
                          ))
                        : null}
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        ) : null}
        </>
      ) : tab === 'lancamentos' ? (
        <>
          {items.length === 0 && refreshing ? (
            <View className="flex-row items-center gap-2 px-1 py-2">
              <ActivityIndicator size="small" />
              <Text className="text-slate-500 text-sm">Buscando…</Text>
            </View>
          ) : items.length === 0 ? (
            <Text className="text-slate-500 text-sm px-1 py-2">Nada pendente</Text>
          ) : null}
          {novos.length > 0 ? (
            <View className="gap-1">
              <SectionHead tone="emerald" title="Novos lançamentos" count={novos.length} />
              <View className="self-start rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1.5">
                <Text className="text-xs font-semibold text-emerald-700">Arraste para a direita: importa · para a esquerda: ignora</Text>
              </View>
              <Button label={`Importar todos os ${novos.length} novos`} onPress={() => importItems(novos)} loading={busyKey === 'ALL'} bg="bg-[#064E3B]" />
              {renderGrouped(novosGrouped, true)}
            </View>
          ) : null}

          {aEfetivar.length > 0 ? (
            <View className="gap-1">
              <SectionHead tone="amber" title="A efetivar" count={aEfetivar.length} />
              <View className="self-start rounded-full bg-amber-50 border border-amber-200 px-3 py-1.5">
                <Text className="text-xs font-semibold text-amber-700">Arraste para a direita: efetiva · para a esquerda: deixa como novo</Text>
              </View>
              {renderGrouped(aEfetivarGrouped, false)}
            </View>
          ) : null}

          {ambiguos.length > 0 ? (
            <View className="gap-1">
              <SectionHead tone="amber" title="Ambíguos" count={ambiguos.length} />
              <View className="self-start rounded-full bg-amber-50 border border-amber-200 px-3 py-1.5">
                <Text className="text-xs font-semibold text-amber-700">Arraste para a direita: importa · para a esquerda: ignora</Text>
              </View>
              {renderGrouped(ambiguosGrouped, true)}
            </View>
          ) : null}

          {historicoCount > 0 ? (
            <View className="mt-2">
              <Text className="text-xs font-extrabold tracking-wider text-slate-500">HISTÓRICO</Text>
              {historico.map((m) => (
                <View key={m.ym}>
                  <HistoryHead
                    label={m.label}
                    count={m.count}
                    open={openHistMonth === m.ym}
                    headKey={m.ym}
                    onToggle={toggleHistMonth}
                    onHold={holdHistory}
                    onRelease={releaseHistory}
                  />
                  {openHistMonth === m.ym
                    ? m.accounts.map((a) => {
                        const accountKey = `${m.ym}:${a.label}`;
                        const accountOpen = openHistAccount === accountKey;
                        return (
                          <View key={accountKey}>
                            <HistoryHead
                              label={a.label}
                              count={a.items.length}
                              open={accountOpen}
                              headKey={accountKey}
                              indent
                              amber
                              onToggle={toggleHistAccount}
                              onHold={holdHistory}
                              onRelease={releaseHistory}
                            />
                            {accountOpen ? (
                              <View
                                className="ml-[18px] mt-2"
                                onTouchStart={holdHistory}
                                onTouchEnd={releaseHistory}
                                onTouchCancel={releaseHistory}
                              >
                                {a.items.map((item) => renderHistoryRow(item))}
                              </View>
                            ) : null}
                          </View>
                        );
                      })
                    : null}
                </View>
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
