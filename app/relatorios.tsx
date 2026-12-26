/** Relatórios — duas bases rotuladas, nunca misturadas (correção
 *  2026-12-26): Competência = previsto do período, cartão pelo mês
 *  da COMPRA (parcela pelo mês do ciclo) — mês de competência e mês
 *  de pagamento são coisas diferentes e a fatura não joga a despesa
 *  pra frente nem conta de novo ao pagar; Caixa = efetivado (fatura
 *  pelo pagamento no mês pago). A fatura na Competência é só linha
 *  de síntese (total/pago/falta no selo, pelo vencimento). KPI, pizza
 *  e lista saem da MESMA agregação assinada por
 *  categoria (identidade, não nome). Regra estrutural do Tiago
 *  (2026-12-26): consolidado fica tudo dentro da mesma categoria,
 *  quebrado em subcategorias pelo VALOR CHEIO de cada linha, igual
 *  ao Fluxo — nada de rateio descaracterizando. Crédito dentro do
 *  grupo (ex.: Antecipação FGTS, água do inquilino) é linha própria
 *  visível abatendo dentro da categoria, sem virar receita solta;
 *  a categoria entra pelo líquido e o % da subcategoria é sobre o
 *  líquido (crédito com % negativo, soma fecha 100%). Exceção
 *  matemática: fatura no Caixa com pagamento parcial rateia o pago
 *  pelas categorias dos itens. Reconciliação fecha com o saldo do
 *  Fluxo (abertura + entrou − saiu + orçamento/poupança/programação
 *  e demais movimentos = fechamento). */
import React from 'react';
import { View, Text, Pressable, useWindowDimensions } from 'react-native';
import { Screen, Card, Segmented, CountBadge } from '../src/components/ui';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { todaySP, monthAdd } from '../src/lib/dates';
import { groupMonthTotals, type FlowTx } from '../src/lib/flowModel';

type Period = 'MES' | 'ANO' | '12M';
type Basis = 'COMPETENCIA' | 'CAIXA';
interface Slice { id: string; name: string; cents: number; color: string; count: number }
/** Paleta do modelo v2 aprovado (2026-12-26). */
const COLORS_DESPESA = ['#c2185b', '#f2b705', '#087a55', '#7c3aed', '#0ea5e9'];
const COLORS_RECEITA = ['#087a55', '#38bdf8', '#f2b705', '#7c3aed', '#c2185b'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Percentuais inteiros fechando 100% (maior resto). Aceita fatia
 *  negativa (crédito abatendo dentro da categoria): % sobre o
 *  líquido, crédito negativo, soma continua 100%. */
function percents(slices: Array<{ cents: number }>, total: number): number[] {
  if (total === 0) return slices.map(() => 0);
  const raw = slices.map((s) => (s.cents / total) * 100);
  const out = raw.map(Math.floor);
  let rest = 100 - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac);
  for (const o of order) { if (rest <= 0) break; out[o.i] += 1; rest -= 1; }
  return out;
}

/** Rosca do modelo compacto aprovado (2026-12-26): 300dp, anel 42dp,
 *  travando no espaço disponível; toque na fatia desce de nível. */
function Donut({ slices, total, centerLabel, onSlice, size }: {
  slices: Slice[]; total: number; centerLabel: string; onSlice: (s: Slice) => void; size: number;
}) {
  const radius = size / 2;
  const ring = Math.round((size * 42) / 300);
  const wedges: Array<Slice & { start: number; sweep: number }> = [];
  let acc = 0;
  for (const s of slices) {
    const start = total > 0 ? (acc / total) * 360 : 0;
    acc += s.cents;
    wedges.push({ ...s, start, sweep: total > 0 ? (s.cents / total) * 360 : 0 });
  }
  const onPress = (e: { nativeEvent: { locationX: number; locationY: number } }) => {
    if (total <= 0) return;
    const dx = e.nativeEvent.locationX - radius;
    const dy = e.nativeEvent.locationY - radius;
    if (Math.hypot(dx, dy) < radius - ring) return;
    const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 90 + 360) % 360;
    const hit = wedges.find((w) => angle >= w.start && angle < w.start + w.sweep) ?? wedges[wedges.length - 1];
    if (hit) onSlice(hit);
  };
  return (
    <Pressable onPress={onPress} className="self-center rounded-full overflow-hidden bg-slate-100" style={{ width: size, height: size }}>
      {Array.from({ length: 90 }, (_, k) => {
        const mid = ((k + 0.5) / 90) * total;
        let a = 0; let color = '#e6eeea';
        for (const w of wedges) { if (mid < a + w.cents) { color = w.color; break; } a += w.cents; }
        return (
          <View key={k}
            style={{
              position: 'absolute', left: radius, top: radius, width: radius, height: Math.ceil(size / 23),
              backgroundColor: color,
              transform: [{ translateX: -radius / 2 }, { translateY: -Math.ceil(size / 23) / 2 }, { rotate: `${k * 4 - 90}deg` }, { translateX: radius / 2 }],
            }} />
        );
      })}
      <View className="absolute rounded-full bg-white items-center justify-center px-3" style={{ top: ring, left: ring, right: ring, bottom: ring }}>
        <Text numberOfLines={1} adjustsFontSizeToFit className="text-[28px] leading-[34px] font-black text-slate-900">{centerLabel}</Text>
        <Text className="text-sm text-slate-500 mt-0.5">toque numa fatia</Text>
      </View>
    </Pressable>
  );
}
const DonutMemo = React.memo(Donut);

/** Categoria agregada com sinal: + receita líquida, − despesa líquida. */
interface CatAgg {
  id: string; name: string; signed: number;
  parts: Map<string, { name: string; signed: number }>;
}
interface BasisData {
  entrou: number; saiu: number;
  cats: Map<string, CatAgg>;
  faturaTotal: number; faturaPago: number; faturaFalta: number;
  abertura: number; fechamento: number; ajuste: number;
}
interface DadosPeriodo { competencia: BasisData; caixa: BasisData }
const dadosCache = new Map<string, DadosPeriodo>();

const SEM_CAT = '__sem_categoria__';
const FATURA_SEM_ITEM = '__fatura_sem_item__';

export default function RelatoriosScreen() {
  const services = useServices();
  const [period, setPeriod] = React.useState<Period>('MES');
  const [basis, setBasis] = React.useState<Basis>('COMPETENCIA');
  const [drill, setDrill] = React.useState<{ id: string; name: string } | null>(null);
  const [selMonth, setSelMonth] = React.useState(todaySP().slice(0, 7));
  const [kind, setKind] = React.useState<'DESPESA' | 'RECEITA' | null>(null);
  const [dados, setDados] = React.useState<DadosPeriodo | null>(null);
  // Aglutinado do modelo compacto: conta/fatura atrás de selo, abre
  // dentro do card e recolhe sozinho em 2,5s (padrão aprovado).
  const [openPanel, setOpenPanel] = React.useState<'conta' | 'fatura' | null>(null);
  const panelTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const { width: windowWidth } = useWindowDimensions();
  const donutSize = Math.min(300, windowWidth - 64);
  const togglePanel = (panel: 'conta' | 'fatura') => {
    if (panelTimer.current) clearTimeout(panelTimer.current);
    setOpenPanel((cur) => {
      const next = cur === panel ? null : panel;
      if (next) panelTimer.current = setTimeout(() => setOpenPanel(null), 2500);
      return next;
    });
  };
  const renewPanel = () => {
    if (panelTimer.current) clearTimeout(panelTimer.current);
    panelTimer.current = setTimeout(() => setOpenPanel(null), 2500);
  };
  React.useEffect(() => () => { if (panelTimer.current) clearTimeout(panelTimer.current); }, []);
  const [compraSub, setCompraSub] = React.useState<Array<{ name: string; cents: number }> | null>(null);
  // ? dentro de cada tag da legenda (ajuste dele 2026-12-26): tocar
  // numa tag abre a explicação só daquela base; tocar de novo fecha.
  const [pctHelp, setPctHelp] = React.useState<'DESPESA' | 'RECEITA' | null>(null);

  const from = period === 'MES' ? `${selMonth}-01`
    : period === 'ANO' ? `${selMonth.slice(0, 4)}-01-01`
    : `${monthAdd(selMonth, -11)}-01`;
  const to = period === 'MES' ? `${monthAdd(selMonth, 1)}-01`
    : period === 'ANO' ? `${Number(selMonth.slice(0, 4)) + 1}-01-01`
    : `${monthAdd(selMonth, 1)}-01`;

  useDataEffect(async (svc, _isCurrent, dataVersion) => {
    const cacheKey = `${period}|${selMonth}|${dataVersion}`;
    const cached = dadosCache.get(cacheKey);
    if (cached) { setDados(cached); return; }
    await svc.recurrences.ensureForecastThrough(to.slice(0, 7)).catch(() => undefined);
    await svc.installments.ensureYearlyCycles(to.slice(0, 7)).then(() => svc.installments.ensureThrough(monthAdd(to.slice(0, 7), -1))).catch(() => undefined);

    const aux = await svc.panel.reportAux(from.slice(0, 7), to.slice(0, 7));
    const catById = new Map(aux.catRowsDb.map((c) => [c.id, c]));
    const planCat = new Map(aux.planCats.map((r) => [r.planId, r]));

    // Agregação assinada por categoria-mãe (identidade). Parte =
    // subcategoria ou descrição, também assinada.
    const makeLedger = () => new Map<string, CatAgg>();
    const ledgers: Record<Basis, Map<string, CatAgg>> = { COMPETENCIA: makeLedger(), CAIXA: makeLedger() };
    const rootOf = (categoryId: string | null, categoryName: string | null) => {
      const cat = categoryId ? catById.get(categoryId) : undefined;
      return {
        cat,
        rootId: cat?.parentId ?? categoryId ?? SEM_CAT,
        rootName: cat?.parent ?? categoryName ?? 'Sem categoria',
      };
    };
    // rootOverride: consolidado fica tudo dentro da mesma categoria
    // (a do grupo), mesmo quando a linha nasceu classificada em
    // outra ou sem classificação — a linha vira parte pelo nome.
    const addSigned = (
      b: Basis, categoryId: string | null, categoryName: string | null, signed: number,
      partName?: string, rootOverride?: { rootId: string; rootName: string },
    ) => {
      if (signed === 0) return;
      const { cat, rootId: ownRootId, rootName: ownRootName } = rootOf(categoryId, categoryName);
      const rootId = rootOverride?.rootId ?? ownRootId;
      const rootName = rootOverride?.rootName ?? ownRootName;
      const ledger = ledgers[b];
      const agg = ledger.get(rootId) ?? { id: rootId, name: rootName, signed: 0, parts: new Map() };
      agg.signed += signed;
      const sameRoot = ownRootId === rootId;
      const baseKey = sameRoot ? (categoryId ?? partName ?? rootName) : (partName ?? categoryName ?? rootName);
      const partLabel = sameRoot && cat?.parentId ? cat.name : (partName ?? categoryName ?? rootName);
      // Parte separada por sinal: despesa e crédito da mesma
      // subcategoria (água do condomínio) aparecem em duas linhas,
      // valor cheio, zerando — nunca somem um dentro do outro.
      const partKey = `${baseKey}|${signed > 0 ? '+' : '-'}`;
      const part = agg.parts.get(partKey) ?? { name: partLabel, signed: 0 };
      part.signed += signed;
      agg.parts.set(partKey, part);
      ledger.set(rootId, agg);
    };
    // Lançamento simples/grupo entra nas duas bases conforme o estado:
    // competência sempre; caixa só efetivado/pago.
    const addEntry = (categoryId: string | null, categoryName: string | null, signed: number, done: boolean, partName?: string) => {
      addSigned('COMPETENCIA', categoryId, categoryName, signed, partName);
      if (done) addSigned('CAIXA', categoryId, categoryName, signed, partName);
    };

    // Distribui um líquido (grupo consolidado ou fatura) pelas
    // categorias do mesmo sinal, maior resto: desconto/estorno abate
    // o líquido, nunca infla o outro lado. Soma = líquido exato.
    const addAllocated = (
      b: Basis,
      comps: Array<{ catId: string | null; catName: string | null; signed: number; part?: string }>,
      totalSigned: number,
      fallback: { catId: string | null; catName: string | null; part?: string },
    ) => {
      if (totalSigned === 0) return;
      const same = comps.filter((c) => (totalSigned > 0 ? c.signed > 0 : c.signed < 0));
      const gross = same.reduce((a, c) => a + Math.abs(c.signed), 0);
      if (same.length === 0 || gross === 0) {
        addSigned(b, fallback.catId, fallback.catName, totalSigned, fallback.part);
        return;
      }
      const target = Math.abs(totalSigned);
      const shares = same.map((c) => (target * Math.abs(c.signed)) / gross);
      const alloc = shares.map(Math.floor);
      let rest = target - alloc.reduce((a, x) => a + x, 0);
      const order = shares.map((x, i) => ({ i, frac: x - Math.floor(x) })).sort((a, z) => z.frac - a.frac);
      for (const o of order) { if (rest <= 0) break; alloc[o.i] += 1; rest -= 1; }
      same.forEach((c, i) => addSigned(b, c.catId, c.catName, totalSigned > 0 ? alloc[i] : -alloc[i], c.part));
    };

    const months: string[] = [];
    for (let m = from.slice(0, 7); m < to.slice(0, 7); m = monthAdd(m, 1)) months.push(m);
    for (const month of months) {
      const [rows, instRows] = await Promise.all([
        svc.transactions.listFlow(month),
        svc.installments.listAccountInstallmentsDueInMonth(month),
      ]);
      const allRows = rows as unknown as FlowTx[];
      const built = await svc.flow.buildGroupMonths(month, allRows);
      const grouped = new Set<string>([...built.occIds, ...built.instIds]);
      for (const [gid, grp] of Object.entries(built.gm)) {
        // Componentes assinados por categoria; o líquido do grupo é a
        // verdade (consolidado com consolidado) e o resíduo fecha na
        // categoria do cabeçalho — soma das categorias = líquido.
        const comps: Array<{ catId: string | null; catName: string | null; signed: number; done: boolean; part: string }> = [];
        for (const o of grp.occurrences) {
          comps.push({ catId: o.category_id, catName: o.category_name, signed: o.type === 'INCOME' ? o.amount_cents : -o.amount_cents, done: o.status === 'CONFIRMED', part: o.description });
        }
        for (const i of grp.installments) {
          const pc = planCat.get(i.planId);
          comps.push({ catId: pc?.categoryId ?? null, catName: pc?.name ?? null, signed: i.type === 'INCOME' ? i.amountCents : -i.amountCents, done: i.status === 'PAID', part: i.description });
        }
        if (grp.isHeaderMonth) {
          for (const child of built.childrenByGroup[gid] ?? []) {
            comps.push({ catId: child.category_id, catName: child.category_name, signed: child.type === 'INCOME' ? child.amount_cents : -child.amount_cents, done: child.status === 'CONFIRMED', part: child.description });
          }
        }
        const t = groupMonthTotals(grp);
        const net = t.credits - t.debits;
        // Categoria do grupo: a do cabeçalho; sem ela, a categoria
        // classificada dominante das linhas (salário líquido e
        // aluguel recebido caem em Renda, descontos/crédito dentro).
        let groupRoot: { rootId: string; rootName: string } | null = grp.header.category_id
          ? rootOf(grp.header.category_id, grp.header.category_name)
          : null;
        if (!groupRoot) {
          const byRoot = new Map<string, { rootId: string; rootName: string; gross: number }>();
          for (const c of comps) {
            if (!c.catId) continue;
            const r = rootOf(c.catId, c.catName);
            const cur = byRoot.get(r.rootId) ?? { rootId: r.rootId, rootName: r.rootName, gross: 0 };
            cur.gross += Math.abs(c.signed);
            byRoot.set(r.rootId, cur);
          }
          groupRoot = Array.from(byRoot.values()).sort((a, b) => b.gross - a.gross)[0] ?? null;
        }
        const override = groupRoot ? { rootId: groupRoot.rootId, rootName: groupRoot.rootName } : undefined;
        // Valor cheio de cada linha, igual ao Fluxo; categoria pelo
        // líquido. Resíduo cabeçalho×linhas fecha em linha própria.
        let compsSum = 0;
        for (const c of comps) {
          compsSum += c.signed;
          addSigned('COMPETENCIA', c.catId, c.catName, c.signed, c.part, override);
          if (c.done) addSigned('CAIXA', c.catId, c.catName, c.signed, c.part, override);
        }
        const residual = net - compsSum;
        if (residual !== 0) {
          addSigned('COMPETENCIA', grp.header.category_id, grp.header.category_name, residual, grp.header.description, override);
        }
      }
      for (const r of allRows) {
        if (r.kind === 'CONSOLIDATED' || grouped.has(r.id) || r.card_id) continue;
        if (r.type !== 'INCOME' && r.type !== 'EXPENSE') continue;
        addEntry(r.category_id, r.category_name, r.type === 'INCOME' ? r.amount_cents : -r.amount_cents, r.status === 'CONFIRMED', r.description);
      }
      for (const inst of instRows) {
        if (grouped.has(inst.installmentId)) continue;
        const pc = planCat.get(inst.planId);
        addEntry(pc?.categoryId ?? null, pc?.name ?? null, inst.type === 'INCOME' ? inst.amountCents : -inst.amountCents, inst.status === 'PAID', inst.description);
      }
    }

    // Cartão — Competência pelo mês da compra (parcela pelo ciclo):
    // itens pelo valor cheio assinado, compra é despesa da categoria,
    // estorno é linha de crédito visível abatendo dentro dela. Sem
    // resíduo contra o total da fatura: total é a soma dos itens e o
    // crédito de fatura anterior é pagamento a maior (Caixa), não
    // despesa negativa no mês da compra. A fatura entra só como
    // síntese total/pago/falta pelo vencimento (faturaTotalComp).
    const faturaTotalComp = aux.invDue.totalCents - aux.invDue.creditCents;
    for (const r of aux.invCats) {
      addSigned('COMPETENCIA', r.categoryId, r.name, -r.cents);
    }
    // Fatura — Caixa: pagamento no mês pago, rateado pelas categorias
    // dos itens da fatura com maior resto (soma = pago, centavo a centavo).
    const paidByInvoice = new Map(aux.invPayments.map((p) => [p.invoiceId, p.paidCents]));
    const itemsByInvoice = new Map<string, typeof aux.invPaidItems>();
    for (const r of aux.invPaidItems) {
      const list = itemsByInvoice.get(r.invoiceId) ?? [];
      list.push(r);
      itemsByInvoice.set(r.invoiceId, list);
    }
    let faturaPagoCaixa = 0;
    for (const [invoiceId, paid] of paidByInvoice) {
      faturaPagoCaixa += paid;
      const items = itemsByInvoice.get(invoiceId) ?? [];
      addAllocated(
        'CAIXA',
        items.map((r) => ({ catId: r.categoryId, catName: r.name, signed: -r.cents })),
        -paid,
        { catId: FATURA_SEM_ITEM, catName: 'Fatura sem item classificado', part: 'Fatura sem item classificado' },
      );
    }

    // Reconciliação com o Fluxo: Competência abre/fecha pelo livro
    // (Previsto com orçamento/poupança/programação); Caixa pela base
    // pura Efetivada do extrato.
    const firstMonth = from.slice(0, 7);
    const lastMonth = monthAdd(to.slice(0, 7), -1);
    const [ledgerFirst, ledgerLast, stmtFirst, stmtLast] = await Promise.all([
      svc.monthLedger.getMonthLedgerSummary(firstMonth).catch(() => null),
      svc.monthLedger.getMonthLedgerSummary(lastMonth).catch(() => null),
      svc.statement.getDailyBalancesDual(firstMonth).catch(() => null),
      svc.statement.getDailyBalancesDual(lastMonth).catch(() => null),
    ]);
    const lastOf = (rec?: Record<string, number>) => {
      if (!rec) return 0;
      const keys = Object.keys(rec).sort();
      return keys.length ? rec[keys[keys.length - 1]] : 0;
    };

    const finalize = (b: Basis): BasisData => {
      const cats = ledgers[b];
      let entrou = 0; let saiu = 0;
      for (const agg of cats.values()) {
        if (agg.signed > 0) entrou += agg.signed; else saiu += -agg.signed;
      }
      const abertura = b === 'COMPETENCIA' ? (ledgerFirst?.openingPrevCents ?? stmtFirst?.openingPrevisto ?? 0) : (stmtFirst?.openingEfetivado ?? 0);
      const fechamento = b === 'COMPETENCIA' ? (ledgerLast?.closingPrevCents ?? lastOf(stmtLast?.previsto)) : lastOf(stmtLast?.efetivado);
      return {
        entrou, saiu, cats,
        faturaTotal: faturaTotalComp,
        faturaPago: b === 'COMPETENCIA' ? aux.invDue.paidCents : faturaPagoCaixa,
        faturaFalta: Math.max(0, faturaTotalComp - aux.invDue.paidCents),
        abertura, fechamento,
        ajuste: fechamento - abertura - (entrou - saiu),
      };
    };
    const resultado: DadosPeriodo = { competencia: finalize('COMPETENCIA'), caixa: finalize('CAIXA') };
    dadosCache.set(cacheKey, resultado);
    if (dadosCache.size > 8) dadosCache.delete(dadosCache.keys().next().value as string);
    setDados(resultado);
  }, [period, selMonth]);

  React.useEffect(() => {
    if (drill?.name !== 'Compra Mensal') { setCompraSub(null); return; }
    let alive = true;
    void services.panel.compraMensalDrill(from, to)
      .then((sub) => { if (alive) setCompraSub(sub); })
      .catch(() => { if (alive) setCompraSub(null); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drill, period, selMonth, services]);

  const active = dados ? (basis === 'COMPETENCIA' ? dados.competencia : dados.caixa) : null;

  // Categorias do nível atual (Receita×Despesa ou categorias do lado
  // escolhido), ordenadas. A descida pra subcategoria é expansão
  // inline na lista (modelo v2): a rosca continua nas categorias.
  const catRowsFull = React.useMemo<Array<{ id: string; name: string; cents: number; count: number }>>(() => {
    if (!active) return [];
    if (!kind) {
      const cats = Array.from(active.cats.values());
      return [
        { id: '__receita__', name: 'Receita', cents: active.entrou, count: cats.filter((a) => a.signed > 0).length },
        { id: '__despesa__', name: 'Despesa', cents: active.saiu, count: cats.filter((a) => a.signed < 0).length },
      ].filter((c) => c.cents > 0);
    }
    return Array.from(active.cats.values())
      .filter((agg) => (kind === 'RECEITA' ? agg.signed > 0 : agg.signed < 0))
      .map((agg) => ({
        id: agg.id, name: agg.name, cents: Math.abs(agg.signed),
        count: Math.max(1, Array.from(agg.parts.values()).filter((p) => p.signed !== 0).length),
      }))
      .sort((a, b) => b.cents - a.cents);
  }, [active, kind]);

  const slices = React.useMemo<Slice[]>(() => {
    const top = catRowsFull.slice(0, 5);
    const rest = catRowsFull.slice(5).reduce((sum, c) => sum + c.cents, 0);
    const all = rest > 0 ? [...top, { id: '__outros__', name: 'Outras categorias', cents: rest, count: catRowsFull.length - 5 }] : top;
    const palette = kind === 'RECEITA' ? COLORS_RECEITA : COLORS_DESPESA;
    let colored = 0;
    return all.map((c) => {
      let color: string;
      if (!kind) color = c.name === 'Receita' ? '#087a55' : '#c2185b';
      else if (c.id === SEM_CAT) color = '#94a3b8';
      else if (c.id === '__outros__') color = '#38bdf8';
      else { color = palette[colored % palette.length]; colored += 1; }
      return { ...c, color };
    });
  }, [catRowsFull, kind]);

  // Subcategorias da categoria expandida: valor CHEIO de cada linha,
  // igual ao Fluxo. Crédito dentro da categoria aparece negativo
  // abatendo; a soma das linhas é o líquido da categoria.
  const subRows = React.useMemo<Array<{ id: string; name: string; cents: number }>>(() => {
    if (!active || !kind || !drill) return [];
    if (drill.id === '__outros__') return catRowsFull.slice(5);
    const agg = active.cats.get(drill.id);
    if (!agg) return [];
    const target = Math.abs(agg.signed);
    if (drill.name === 'Compra Mensal' && compraSub && compraSub.length > 0 && kind === 'DESPESA') {
      const somaSub = compraSub.reduce((a, b) => a + b.cents, 0);
      if (somaSub <= 0) return [{ id: drill.id, name: drill.name, cents: target }];
      const rows = compraSub.map((x) => ({ id: x.name, name: x.name, cents: Math.round((target * x.cents) / somaSub) }));
      rows[0].cents += target - rows.reduce((a, c) => a + c.cents, 0);
      return rows.filter((c) => c.cents > 0);
    }
    const rows = Array.from(agg.parts, ([id, part]) => ({
      id, name: part.name,
      cents: kind === 'DESPESA' ? -part.signed : part.signed,
    }))
      .filter((c) => c.cents !== 0)
      .sort((a, b) => b.cents - a.cents);
    return rows.length > 0 ? rows : [{ id: drill.id, name: drill.name, cents: target }];
  }, [active, kind, drill, compraSub, catRowsFull]);

  const totalSlices = slices.reduce((sum, x) => sum + x.cents, 0);
  const pctSlices = percents(slices, totalSlices);
  // Tag verde (modelo dois percentuais): quanto a categoria de
  // despesa consome da receita do período, uma casa decimal.
  const pctReceita = (cents: number) => {
    const v = active && active.entrou > 0 ? (cents / active.entrou) * 100 : 0;
    return `${v.toFixed(1).replace('.', ',')}%`;
  };
  // % de cada subcategoria sobre o LÍQUIDO da categoria expandida
  // (modelo aprovado 2026-12-26, conta honesta do valor cheio):
  // maior resto, crédito com % negativo, soma fecha 100%.
  const pctSubRows = percents(subRows, subRows.reduce((sum, x) => sum + x.cents, 0));
  const onSlice = React.useCallback((s: Slice) => {
    if (!kind) { setKind(s.name === 'Receita' ? 'RECEITA' : 'DESPESA'); setDrill(null); setPctHelp(null); }
    else setDrill((cur) => (cur?.id === s.id ? null : { id: s.id, name: s.name }));
  }, [kind]);

  const hero = (
    <View>
      <Text className="text-2xl font-bold text-white">Relatórios</Text>
      <Text className="text-sm text-white/70 mt-0.5">Visão gerencial · {period === 'MES' ? 'este mês' : period === 'ANO' ? 'este ano' : 'últimos 12 meses'}</Text>
    </View>
  );
  const kpi = active ?? { entrou: 0, saiu: 0, faturaTotal: 0, faturaPago: 0, faturaFalta: 0, abertura: 0, fechamento: 0, ajuste: 0 };
  const sobrou = kpi.entrou - kpi.saiu;
  const periodoNome = period === 'MES' ? 'mês' : period === 'ANO' ? 'ano' : 'período';
  const fechNeg = kpi.fechamento < 0;
  const fraseFechamento = fechNeg
    ? (sobrou > 0 ? `O ${periodoNome} fecha faltando, mesmo sobrando no movimento.` : `O ${periodoNome} fecha faltando.`)
    : (sobrou < 0 ? `O ${periodoNome} fecha no positivo, mesmo faltando no movimento.` : `O ${periodoNome} fecha sobrando.`);
  const faturaTitulo = period === 'MES'
    ? `Fatura de ${MESES[Number(selMonth.slice(5, 7)) - 1]}`
    : 'Faturas do período';
  const eqRows: Array<{ label: string; cents: number; signed?: boolean; total?: boolean }> = [
    { label: `Começou o ${periodoNome} com`, cents: kpi.abertura },
    { label: sobrou >= 0 ? 'Sobrou do movimento' : 'Faltou no movimento', cents: sobrou, signed: true },
    ...(kpi.ajuste !== 0
      ? [{
          label: basis === 'COMPETENCIA'
            ? (kpi.ajuste < 0 ? 'Reservado · orçamento e demais' : 'Liberado · orçamento e demais')
            : 'Demais movimentos',
          cents: kpi.ajuste, signed: true,
        }]
      : []),
    { label: `Fecha o ${periodoNome} com`, cents: kpi.fechamento, total: true },
  ];
  const signedBRL = (cents: number) => (cents > 0 ? `+${formatBRL(cents)}` : formatBRL(cents));
  return (
    <Screen hero={hero}>
      <Segmented<Period>
        value={period}
        onChange={(v) => { setPeriod(v); setDrill(null); setKind(null); setOpenPanel(null); }}
        options={[
          { value: 'MES', label: 'Mês' },
          { value: 'ANO', label: 'Ano' },
          { value: '12M', label: '12 meses' },
        ]}
        activeBg="bg-emerald-800"
      />
      <View className="mt-2">
        <Segmented<Basis>
          value={basis}
          onChange={(v) => { setBasis(v); setDrill(null); setKind(null); setOpenPanel(null); }}
          options={[
            { value: 'COMPETENCIA', label: 'Competência · previsto' },
            { value: 'CAIXA', label: 'Caixa · efetivado' },
          ]}
          activeBg="bg-emerald-800"
        />
      </View>
      <View className="flex-row items-center justify-between mt-3 px-1">
        <Pressable onPress={() => { setSelMonth(monthAdd(selMonth, period === 'ANO' ? -12 : -1)); setDrill(null); setOpenPanel(null); }} hitSlop={10}>
          <Text className="text-xl font-bold text-emerald-800">‹</Text>
        </Pressable>
        <Text className="text-sm font-bold text-slate-700">
          {period === 'ANO' ? selMonth.slice(0, 4) : `${selMonth.slice(5, 7)}/${selMonth.slice(0, 4)}`}
        </Text>
        <Pressable onPress={() => { setSelMonth(monthAdd(selMonth, period === 'ANO' ? 12 : 1)); setDrill(null); setOpenPanel(null); }} hitSlop={10}>
          <Text className="text-xl font-bold text-emerald-800">›</Text>
        </Pressable>
      </View>

      {/* Fechamento enxuto protagonista + aglutinado (modelo compacto). */}
      <View
        className="mt-3 bg-white rounded-3xl p-5 border border-slate-200"
        style={{ borderLeftWidth: 8, borderLeftColor: fechNeg ? '#d81b60' : '#087a55', elevation: 2 }}
      >
        <Text className="text-xs font-extrabold uppercase tracking-widest text-slate-500">
          Fechamento {basis === 'COMPETENCIA' ? 'previsto' : 'efetivado'} do {periodoNome}
        </Text>
        <Text
          numberOfLines={1} adjustsFontSizeToFit
          className="text-[40px] leading-[46px] font-black mt-1"
          style={{ color: fechNeg ? '#c2185b' : '#087a55' }}
        >
          {formatBRL(kpi.fechamento)}
        </Text>
        <Text className="text-base text-slate-700">{fraseFechamento}</Text>
        {/* Aglutinado sem flechinha (modelo compacto): selo com número
            abre dentro do card; recolhe sozinho em 2,5s. */}
        <View className="flex-row flex-wrap gap-2.5 mt-4">
          <Pressable
            onPress={() => togglePanel('conta')}
            className="flex-row items-center gap-2 bg-[#eef6f1] border border-[#cfe3d7] rounded-full pl-4 pr-2 py-2"
          >
            <Text className="text-[15px] font-bold text-slate-800">Como fecha</Text>
            <View className="bg-[#087a55] rounded-full min-w-[26px] h-[26px] px-1.5 items-center justify-center">
              <Text className="text-sm font-extrabold text-white">{eqRows.length - 1}</Text>
            </View>
          </Pressable>
          <Pressable
            onPress={() => togglePanel('fatura')}
            className="flex-row items-center gap-2 bg-[#eef6f1] border border-[#cfe3d7] rounded-full pl-4 pr-2 py-2"
          >
            <Text className="text-[15px] font-bold text-slate-800">Fatura</Text>
            {kpi.faturaTotal > 0 && kpi.faturaFalta > 0 ? (
              <View className="bg-[#d97706] rounded-full px-2.5 h-[26px] items-center justify-center">
                <Text className="text-sm font-extrabold text-white">falta {formatBRL(kpi.faturaFalta)}</Text>
              </View>
            ) : (
              <View className={`rounded-full min-w-[26px] h-[26px] px-1.5 items-center justify-center ${kpi.faturaTotal > 0 ? 'bg-[#087a55]' : 'bg-slate-400'}`}>
                <Text className="text-sm font-extrabold text-white">{kpi.faturaTotal > 0 ? '✓' : '—'}</Text>
              </View>
            )}
          </Pressable>
        </View>
        {openPanel === 'conta' ? (
          <Pressable onPress={renewPanel} className="mt-4 pt-3 border-t border-slate-200 gap-2">
            {eqRows.map((r) => (
              <View key={r.label} className={`flex-row justify-between items-center ${r.total ? 'border-t border-slate-200 pt-2.5' : ''}`}>
                <Text className={`text-[15px] flex-1 pr-2 ${r.total ? 'font-extrabold text-slate-900' : 'text-slate-600'}`}>{r.label}</Text>
                <Text
                  className={`text-[15px] font-bold ${r.total ? 'font-extrabold' : ''}`}
                  style={{ color: r.cents < 0 ? '#c2185b' : r.signed && r.cents > 0 ? '#087a55' : '#0f172a' }}
                >
                  {r.signed ? signedBRL(r.cents) : formatBRL(r.cents)}
                </Text>
              </View>
            ))}
          </Pressable>
        ) : null}
        {openPanel === 'fatura' ? (
          <Pressable onPress={renewPanel} className="mt-4 pt-3 border-t border-slate-200">
            {kpi.faturaTotal <= 0 ? (
              <>
                <Text className="text-base font-bold text-slate-900">{faturaTitulo}</Text>
                <Text className="text-sm text-slate-500 mt-0.5">Sem fatura no período</Text>
              </>
            ) : kpi.faturaFalta <= 0 ? (
              <View className="flex-row items-center justify-between gap-3">
                <View className="flex-1">
                  <Text className="text-base font-bold text-slate-900">{faturaTitulo}</Text>
                  <Text className="text-sm text-slate-500 mt-0.5">{formatBRL(kpi.faturaTotal)} · falta {formatBRL(0)}</Text>
                </View>
                <View className="bg-[#087a55] rounded-full px-3.5 py-1.5">
                  <Text className="text-sm font-extrabold text-white">✓ Paga</Text>
                </View>
              </View>
            ) : (
              <>
                <Text className="text-base font-bold text-slate-900">{faturaTitulo}</Text>
                {[
                  { label: 'Total', cents: kpi.faturaTotal, color: '#0f172a' },
                  { label: basis === 'COMPETENCIA' ? 'Já pago' : 'Pago no período', cents: kpi.faturaPago, color: '#0f172a' },
                  { label: 'Falta pagar', cents: kpi.faturaFalta, color: '#c2185b' },
                ].map((r) => (
                  <View key={r.label} className="flex-row justify-between mt-1.5">
                    <Text className="text-sm text-slate-600">{r.label}</Text>
                    <Text className="text-sm font-bold" style={{ color: r.color }}>{formatBRL(r.cents)}</Text>
                  </View>
                ))}
              </>
            )}
          </Pressable>
        ) : null}
      </View>

      <View className="flex-row gap-3 mt-3">
        {[
          { label: 'Entrou', cents: kpi.entrou, color: '#087a55' },
          { label: 'Saiu', cents: kpi.saiu, color: '#c2185b' },
        ].map((k) => (
          <Card key={k.label} className="flex-1">
            <Text className="text-[11px] font-extrabold uppercase tracking-widest text-slate-500">{k.label}</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit className="text-[22px] font-black mt-1" style={{ color: k.color }}>
              {formatBRL(k.cents)}
            </Text>
          </Card>
        ))}
      </View>

      {/* Gráfico navegável: Receita×Despesa → categoria → subcategoria. */}
      <Card className="mt-3">
        <Text className="text-xs font-extrabold uppercase tracking-widest text-slate-500">
          Receita × Despesa · {basis === 'COMPETENCIA' ? 'Competência' : 'Caixa'}
        </Text>
        {kind ? (
          <View className="flex-row items-center gap-2 mt-3">
            <Pressable
              onPress={() => { setKind(null); setDrill(null); setPctHelp(null); }}
              className="border border-[#cfe3d7] rounded-full px-3.5 py-1.5 bg-white"
            >
              <Text className="text-sm font-bold text-slate-600">Receita × Despesa</Text>
            </Pressable>
            <Text className="text-slate-400 font-bold">›</Text>
            <Pressable
              onPress={() => setDrill(null)}
              className="rounded-full px-3.5 py-1.5"
              style={{ backgroundColor: kind === 'DESPESA' ? '#c2185b' : '#087a55' }}
            >
              <Text className="text-sm font-extrabold text-white">{kind === 'DESPESA' ? 'Despesa' : 'Receita'}</Text>
            </Pressable>
          </View>
        ) : null}
        <View className="mt-3">
          <DonutMemo
            size={donutSize}
            slices={slices}
            total={totalSlices}
            centerLabel={kind === 'RECEITA' ? 'Receita' : kind === 'DESPESA' ? 'Despesa' : 'Total'}
            onSlice={onSlice}
          />
        </View>
        {kind ? (
          <>
            {/* Legenda das duas bases, ? dentro de cada tag (ajuste dele
                2026-12-26): rosa = % da despesa, verde = % da receita.
                Tocar numa tag explica só aquela base. No lado Receita,
                uma tag só: % da receita da própria categoria. */}
            <View className="flex-row items-center gap-2 mt-3.5 mb-1">
              {kind === 'DESPESA' ? (
                <Pressable
                  onPress={() => setPctHelp((cur) => (cur === 'DESPESA' ? null : 'DESPESA'))}
                  hitSlop={6}
                  className="flex-row items-center gap-1.5 rounded-full pl-3 pr-1.5 py-1.5"
                  style={{ backgroundColor: '#fde7f0' }}
                >
                  <Text className="text-sm font-extrabold" style={{ color: '#c2185b' }}>% da despesa</Text>
                  <View className="w-[20px] h-[20px] rounded-full bg-white items-center justify-center">
                    <Text className="text-[13px] font-extrabold" style={{ color: '#c2185b' }}>?</Text>
                  </View>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => setPctHelp((cur) => (cur === 'RECEITA' ? null : 'RECEITA'))}
                hitSlop={6}
                className="flex-row items-center gap-1.5 rounded-full pl-3 pr-1.5 py-1.5"
                style={{ backgroundColor: '#e2f2e9' }}
              >
                <Text className="text-sm font-extrabold" style={{ color: '#087a55' }}>% da receita</Text>
                <View className="w-[20px] h-[20px] rounded-full bg-white items-center justify-center">
                  <Text className="text-[13px] font-extrabold" style={{ color: '#087a55' }}>?</Text>
                </View>
              </Pressable>
            </View>
            {pctHelp ? (
              <View
                className="rounded-2xl px-3.5 py-3 mt-2"
                style={{
                  borderWidth: 1.5,
                  borderStyle: 'dashed',
                  borderColor: pctHelp === 'DESPESA' ? '#e5a9c4' : '#9db3a8',
                  backgroundColor: pctHelp === 'DESPESA' ? '#fdf5f8' : '#f7faf8',
                }}
              >
                {pctHelp === 'DESPESA' ? (
                  <Text className="text-[15px] leading-[21px] text-slate-700">
                    <Text className="font-extrabold" style={{ color: '#c2185b' }}>Rosa, % da despesa:</Text>
                    {' de cada R$ 100 que saíram, quantos foram pra essa categoria.'}
                  </Text>
                ) : (
                  <Text className="text-[15px] leading-[21px] text-slate-700">
                    <Text className="font-extrabold" style={{ color: '#087a55' }}>Verde, % da receita:</Text>
                    {kind === 'DESPESA'
                      ? ' de cada R$ 100 que entraram, quantos essa categoria consumiu.'
                      : ' de cada R$ 100 que entraram, quantos vieram dessa categoria.'}
                  </Text>
                )}
              </View>
            ) : null}
          </>
        ) : null}
        <View className="mt-2">
          {slices.map((s, idx) => {
            const expanded = kind !== null && drill?.id === s.id;
            return (
              <View key={s.id}>
                {kind ? (
                  /* Linha em dois andares (modelo dois percentuais):
                     nome inteiro + selo em cima; valor + tags embaixo. */
                  <Pressable onPress={() => onSlice(s)} className="py-2.5 border-t border-slate-100">
                    <View className="flex-row items-center gap-2.5">
                      <View className="w-3.5 h-3.5 rounded" style={{ backgroundColor: s.color }} />
                      <Text numberOfLines={1} className={`text-[15px] flex-1 ${expanded ? 'font-extrabold text-slate-900' : 'text-slate-700'}`}>
                        {s.name}
                      </Text>
                      <CountBadge count={s.count} open={expanded} />
                    </View>
                    <View className="flex-row items-center gap-2 mt-1" style={{ paddingLeft: 24 }}>
                      <Text className="text-[15px] font-bold text-slate-900">{formatBRL(s.cents)}</Text>
                      <View className="flex-row items-center gap-2 ml-auto">
                        {kind === 'DESPESA' ? (
                          <View className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: '#fde7f0' }}>
                            <Text className="text-sm font-extrabold" style={{ color: '#c2185b' }}>{pctSlices[idx]}%</Text>
                          </View>
                        ) : null}
                        <View className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: '#e2f2e9' }}>
                          <Text className="text-sm font-extrabold" style={{ color: '#087a55' }}>
                            {kind === 'DESPESA' ? pctReceita(s.cents) : `${pctSlices[idx]}%`}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={() => onSlice(s)}
                    className="flex-row items-center gap-2.5 py-2.5 border-t border-slate-100"
                  >
                    <View className="w-3.5 h-3.5 rounded" style={{ backgroundColor: s.color }} />
                    <Text numberOfLines={1} className="text-[15px] flex-1 text-slate-700">
                      {s.name}
                    </Text>
                    <Text className="text-[15px] font-bold text-slate-900">{formatBRL(s.cents)}</Text>
                    <Text className="text-sm font-bold text-slate-500 w-11 text-right">{pctSlices[idx]}%</Text>
                    <CountBadge count={s.count} open={false} />
                  </Pressable>
                )}
                {expanded ? (
                  <View className="ml-6 mb-2 bg-slate-50 border border-slate-200 rounded-2xl px-3.5 py-1.5">
                    {subRows.map((sub, idx) => (
                      <View key={sub.id} className="flex-row items-center gap-3 py-1.5">
                        <Text numberOfLines={1} className="text-[15px] text-slate-600 flex-1">{sub.name}</Text>
                        <Text
                          className="text-[15px] font-bold"
                          style={{ color: sub.cents < 0 ? '#087a55' : '#0f172a' }}
                        >
                          {sub.cents < 0 ? `−${formatBRL(-sub.cents)}` : formatBRL(sub.cents)}
                        </Text>
                        <Text
                          className="text-sm font-bold w-[52px] text-right"
                          style={{ color: pctSubRows[idx] < 0 ? '#087a55' : '#64748b' }}
                        >
                          {pctSubRows[idx]}%
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
        {kind ? (
          <View className="mt-3 bg-[#eef6f1] rounded-2xl py-3 px-4">
            <Text className="text-center text-[15px] font-bold text-emerald-900">
              {kind === 'DESPESA' ? 'Despesa' : 'Receita'} › categoria › subcategoria
            </Text>
          </View>
        ) : null}
      </Card>
    </Screen>
  );
}
