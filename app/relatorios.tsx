/** Relatórios — duas bases rotuladas, nunca misturadas (correção
 *  2026-12-26): Competência = previsto do período (fatura pelo total
 *  no vencimento); Caixa = efetivado (fatura pelo pagamento no mês
 *  pago). KPI, pizza e lista saem da MESMA agregação assinada por
 *  categoria (identidade, não nome): estorno abate a categoria e
 *  categoria com líquido negativo vira receita, nunca fatia negativa.
 *  Reconciliação fecha com o saldo do Fluxo (abertura + entrou −
 *  saiu + orçamento/poupança/programação e demais movimentos =
 *  fechamento). */
import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Screen, Card, Segmented } from '../src/components/ui';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { todaySP, monthAdd } from '../src/lib/dates';
import { groupMonthTotals, type FlowTx } from '../src/lib/flowModel';

type Period = 'MES' | 'ANO' | '12M';
type Basis = 'COMPETENCIA' | 'CAIXA';
interface Slice { id: string; name: string; cents: number; color: string }
const COLORS = ['#e11d48', '#f59e0b', '#0ea5e9', '#8b5cf6', '#94a3b8'];

/** Percentuais inteiros fechando 100% (maior resto). */
function percents(slices: Slice[], total: number): number[] {
  if (total <= 0) return slices.map(() => 0);
  const raw = slices.map((s) => (s.cents / total) * 100);
  const out = raw.map(Math.floor);
  let rest = 100 - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac);
  for (const o of order) { if (rest <= 0) break; out[o.i] += 1; rest -= 1; }
  return out;
}

function Donut({ slices, total, centerLabel, onSlice }: {
  slices: Slice[]; total: number; centerLabel: string; onSlice: (s: Slice) => void;
}) {
  let acc = 0;
  const wedges = slices.map((s) => {
    const start = total > 0 ? (acc / total) * 360 : 0;
    acc += s.cents;
    const sweep = total > 0 ? (s.cents / total) * 360 : 0;
    return { ...s, start, sweep };
  });
  const pct = percents(slices, total);
  return (
    <View className="flex-row items-center gap-4">
      <View className="w-[128px] h-[128px] rounded-full overflow-hidden bg-slate-100">
        {Array.from({ length: 72 }, (_, k) => {
          const mid = ((k + 0.5) / 72) * total;
          let a = 0; let color = '#e2e8f0';
          for (const w of wedges) { if (mid < a + w.cents) { color = w.color; break; } a += w.cents; }
          return (
            <View key={k} className="absolute left-1/2 top-1/2 w-[64px] h-[6px]"
              style={{ backgroundColor: color, transform: [{ translateX: -32 }, { translateY: -3 }, { rotate: `${k * 5}deg` }, { translateX: 32 }] }} />
          );
        })}
        <View className="absolute inset-[22px] rounded-full bg-white items-center justify-center">
          <Text className="text-[11px] text-slate-500">{centerLabel}</Text>
          <Text className="text-sm font-black text-slate-900">{formatBRL(total)}</Text>
        </View>
      </View>
      <View className="flex-1 gap-1.5">
        {wedges.map((w, idx) => (
          <Pressable key={w.id} onPress={() => onSlice(w)} className="flex-row items-center gap-2 py-0.5">
            <View className="w-[11px] h-[11px] rounded-[3px]" style={{ backgroundColor: w.color }} />
            <Text className="text-sm text-slate-700 flex-1">{w.name}</Text>
            <Text className="text-sm font-bold text-slate-900">{pct[idx]}%</Text>
          </Pressable>
        ))}
      </View>
    </View>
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
  const [compraSub, setCompraSub] = React.useState<Array<{ name: string; cents: number }> | null>(null);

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
    const addSigned = (b: Basis, categoryId: string | null, categoryName: string | null, signed: number, partName?: string) => {
      if (signed === 0) return;
      const cat = categoryId ? catById.get(categoryId) : undefined;
      const rootId = cat?.parentId ?? categoryId ?? SEM_CAT;
      const rootName = cat?.parent ?? categoryName ?? 'Sem categoria';
      const ledger = ledgers[b];
      const agg = ledger.get(rootId) ?? { id: rootId, name: rootName, signed: 0, parts: new Map() };
      agg.signed += signed;
      const partKey = categoryId ?? partName ?? rootName;
      const partLabel = cat?.parentId ? cat.name : (partName ?? categoryName ?? rootName);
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
        const fallback = { catId: grp.header.category_id, catName: grp.header.category_name, part: grp.header.description };
        addAllocated('COMPETENCIA', comps, net, fallback);
        const doneComps = comps.filter((c) => c.done);
        addAllocated('CAIXA', doneComps, doneComps.reduce((a, c) => a + c.signed, 0), fallback);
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

    // Fatura — Competência: total líquido de crédito no vencimento,
    // itens assinados por categoria; diferença item×total fecha em
    // linha própria, nunca some.
    const faturaTotalComp = aux.invDue.totalCents - aux.invDue.creditCents;
    addAllocated(
      'COMPETENCIA',
      aux.invCats.map((r) => ({ catId: r.categoryId, catName: r.name, signed: -r.cents })),
      -faturaTotalComp,
      { catId: FATURA_SEM_ITEM, catName: 'Fatura sem item classificado', part: 'Fatura sem item classificado' },
    );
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

  const slices = React.useMemo<Slice[]>(() => {
    if (!active) return [];
    let catRows: Array<{ id: string; name: string; cents: number }>;
    if (!kind) {
      catRows = [
        { id: '__receita__', name: 'Receita', cents: active.entrou },
        { id: '__despesa__', name: 'Despesa', cents: active.saiu },
      ].filter((c) => c.cents > 0);
    } else if (drill && active.cats.has(drill.id)) {
      const agg = active.cats.get(drill.id)!;
      const target = Math.abs(agg.signed);
      // Partes assinadas rateadas até o líquido da categoria: estorno
      // abate, nenhuma fatia negativa, soma = categoria.
      const signedParts = Array.from(agg.parts, ([id, p]) => ({ id, name: p.name, signed: p.signed }));
      const gross = signedParts.reduce((a, p) => a + Math.abs(p.signed), 0);
      if (drill.name === 'Compra Mensal' && compraSub && compraSub.length > 0 && kind === 'DESPESA') {
        const somaSub = compraSub.reduce((a, b) => a + b.cents, 0);
        catRows = somaSub > 0
          ? compraSub.map((s) => ({ id: s.name, name: s.name, cents: Math.round((target * s.cents) / somaSub) }))
          : [{ id: drill.id, name: drill.name, cents: target }];
        const diff = target - catRows.reduce((a, c) => a + c.cents, 0);
        if (catRows.length > 0) catRows[0].cents += diff;
      } else if (gross > 0 && target > 0) {
        catRows = signedParts
          .map((p) => ({ id: p.id, name: p.name, cents: Math.round((target * Math.abs(p.signed)) / gross) }))
          .filter((c) => c.cents > 0)
          .sort((a, b) => b.cents - a.cents);
        const diff = target - catRows.reduce((a, c) => a + c.cents, 0);
        if (catRows.length > 0) catRows[0].cents += diff;
      } else {
        catRows = [{ id: drill.id, name: drill.name, cents: target }];
      }
    } else {
      catRows = Array.from(active.cats.values())
        .filter((agg) => (kind === 'RECEITA' ? agg.signed > 0 : agg.signed < 0))
        .map((agg) => ({ id: agg.id, name: agg.name, cents: Math.abs(agg.signed) }))
        .sort((a, b) => b.cents - a.cents);
    }
    const top = catRows.slice(0, 4);
    const rest = catRows.slice(4).reduce((sum, c) => sum + c.cents, 0);
    const all = rest > 0 ? [...top, { id: '__outros__', name: 'Outros', cents: rest }] : top;
    return all.map((c, idx) => ({
      ...c,
      color: !kind ? (c.name === 'Receita' ? '#059669' : '#e11d48') : COLORS[idx],
    }));
  }, [active, kind, drill, compraSub]);

  const totalSlices = slices.reduce((s, x) => s + x.cents, 0);
  const onSlice = React.useCallback((s: Slice) => {
    if (!kind) setKind(s.name === 'Receita' ? 'RECEITA' : 'DESPESA');
    else if (!drill && s.id !== '__outros__') setDrill({ id: s.id, name: s.name });
  }, [kind, drill]);

  const hero = (
    <View>
      <Text className="text-2xl font-bold text-white">Relatórios</Text>
      <Text className="text-sm text-white/70 mt-0.5">Visão gerencial · {period === 'MES' ? 'este mês' : period === 'ANO' ? 'este ano' : 'últimos 12 meses'}</Text>
    </View>
  );
  const kpi = active ?? { entrou: 0, saiu: 0, faturaTotal: 0, faturaPago: 0, faturaFalta: 0, abertura: 0, fechamento: 0, ajuste: 0 };
  return (
    <Screen hero={hero}>
      <Segmented<Period>
        value={period}
        onChange={(v) => { setPeriod(v); setDrill(null); setKind(null); }}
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
          onChange={(v) => { setBasis(v); setDrill(null); setKind(null); }}
          options={[
            { value: 'COMPETENCIA', label: 'Competência (previsto)' },
            { value: 'CAIXA', label: 'Caixa (efetivado)' },
          ]}
          activeBg="bg-emerald-800"
        />
      </View>
      <View className="flex-row items-center justify-between mt-3 px-1">
        <Pressable onPress={() => { setSelMonth(monthAdd(selMonth, period === 'ANO' ? -12 : -1)); setDrill(null); }} hitSlop={10}>
          <Text className="text-xl font-bold text-emerald-800">‹</Text>
        </Pressable>
        <Text className="text-sm font-bold text-slate-700">
          {period === 'ANO' ? selMonth.slice(0, 4) : `${selMonth.slice(5, 7)}/${selMonth.slice(0, 4)}`}
        </Text>
        <Pressable onPress={() => { setSelMonth(monthAdd(selMonth, period === 'ANO' ? 12 : 1)); setDrill(null); }} hitSlop={10}>
          <Text className="text-xl font-bold text-emerald-800">›</Text>
        </Pressable>
      </View>
      <View className="flex-row gap-2 mt-3">
        {[
          { label: 'Entrou', cents: kpi.entrou, cls: 'text-emerald-600' },
          { label: 'Saiu', cents: kpi.saiu, cls: 'text-rose-600' },
          { label: 'Sobrou', cents: kpi.entrou - kpi.saiu, cls: 'text-slate-900' },
        ].map((k) => (
          <Card key={k.label} className="flex-1 !p-3">
            <Text className="text-[11px] font-bold uppercase text-slate-500">{k.label}</Text>
            <Text numberOfLines={1} adjustsFontSizeToFit className={`text-base font-black mt-0.5 ${k.cls}`}>{formatBRL(k.cents)}</Text>
          </Card>
        ))}
      </View>

      <Card className="mt-3">
        {kind ? (
          <Pressable onPress={() => { if (drill) setDrill(null); else setKind(null); }}>
            <Text className="text-sm font-bold text-emerald-800">
              ‹ {kind === 'RECEITA' ? 'Receita' : 'Despesa'}
              {drill ? <Text className="text-slate-400"> › {drill.name}</Text> : null}
            </Text>
          </Pressable>
        ) : (
          <Text className="text-[11px] font-bold uppercase text-slate-500">Receita × Despesa · {basis === 'COMPETENCIA' ? 'Competência' : 'Caixa'}</Text>
        )}
        <View className="mt-3">
          <DonutMemo
            slices={slices}
            total={totalSlices}
            centerLabel={drill?.name ?? (kind === 'RECEITA' ? 'Receita' : kind === 'DESPESA' ? 'Despesa' : 'Total')}
            onSlice={onSlice}
          />
        </View>
      </Card>

      <Card className="mt-3">
        <Text className="text-[11px] font-bold uppercase text-slate-500">Fatura do período</Text>
        {[
          { label: 'Total', cents: kpi.faturaTotal },
          { label: basis === 'COMPETENCIA' ? 'Já pago' : 'Pago no período', cents: kpi.faturaPago },
          { label: 'Falta pagar', cents: kpi.faturaFalta },
        ].map((r) => (
          <View key={r.label} className="flex-row justify-between mt-1.5">
            <Text className="text-sm text-slate-600">{r.label}</Text>
            <Text className="text-sm font-bold text-slate-900">{formatBRL(r.cents)}</Text>
          </View>
        ))}
      </Card>

      <Card className="mt-3">
        <Text className="text-[11px] font-bold uppercase text-slate-500">
          Reconciliação com o Fluxo · {basis === 'COMPETENCIA' ? 'Previsto' : 'Efetivado'}
        </Text>
        {[
          { label: 'Abertura', cents: kpi.abertura },
          { label: 'Entrou', cents: kpi.entrou },
          { label: 'Saiu', cents: -kpi.saiu },
          ...(kpi.ajuste !== 0
            ? [{ label: 'Orçamento, poupança, programação e demais movimentos', cents: kpi.ajuste }]
            : []),
          { label: 'Fechamento', cents: kpi.fechamento },
        ].map((r) => (
          <View key={r.label} className="flex-row justify-between mt-1.5">
            <Text className="text-sm text-slate-600 flex-1 pr-2">{r.label}</Text>
            <Text className="text-sm font-bold text-slate-900">{formatBRL(r.cents)}</Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}
