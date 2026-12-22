/** Relatórios — visão gerencial (Tiago, 2026-12-13): período, entrou/saiu/
 *  sobrou, saldo previsto × efetivado, pizza por categoria com drill-down
 *  para subcategoria. */
import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Screen, Card, Segmented } from '../src/components/ui';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { todaySP, monthAdd } from '../src/lib/dates';
import { buildGroupMonths, groupMonthTotals, type FlowTx } from '../src/lib/flowModel';

type Period = 'MES' | 'ANO' | '12M';
interface Slice { name: string; cents: number; color: string }
const COLORS = ['#e11d48', '#f59e0b', '#0ea5e9', '#8b5cf6', '#94a3b8'];

function Donut({ slices, total, centerLabel, onSlice }: {
  slices: Slice[]; total: number; centerLabel: string; onSlice: (s: Slice) => void;
}) {
  // Fatias como semicírculos girados dentro de um círculo recortado.
  let acc = 0;
  const wedges = slices.map((s) => {
    const start = total > 0 ? (acc / total) * 360 : 0;
    acc += s.cents;
    const sweep = total > 0 ? (s.cents / total) * 360 : 0;
    return { ...s, start, sweep };
  });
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
        {wedges.map((w) => (
          <Pressable key={w.name} onPress={() => onSlice(w)} className="flex-row items-center gap-2 py-0.5">
            <View className="w-[11px] h-[11px] rounded-[3px]" style={{ backgroundColor: w.color }} />
            <Text className="text-sm text-slate-700 flex-1">{w.name}</Text>
            <Text className="text-sm font-bold text-slate-900">
              {total > 0 ? Math.round((w.cents / total) * 100) : 0}%
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

// Memo: as 72 fatias só remontam quando fatias/total/rótulo mudam —
// render da tela por outro motivo não redesenha a pizza.
const DonutMemo = React.memo(Donut);

type DadosPeriodo = {
  entrou: number; saiu: number;
  saldoCats: Map<string, number>; receitaCats: Map<string, number>;
  saldoParts: Map<string, Map<string, number>>; receitaParts: Map<string, Map<string, number>>;
};
// Cache por período+mês+versão dos dados: ir e voltar (Mês→Ano→Mês,
// sair e reentrar) não refaz a carga inteira; qualquer gravação
// (bump → dataVersion nova) invalida pela chave. Poucas entradas.
const dadosCache = new Map<string, DadosPeriodo>();

export default function RelatoriosScreen() {
  const services = useServices();
  const [period, setPeriod] = React.useState<Period>('MES');
  const [drill, setDrill] = React.useState<string | null>(null);
  const [selMonth, setSelMonth] = React.useState(todaySP().slice(0, 7));
  const [kind, setKind] = React.useState<'DESPESA' | 'RECEITA' | null>(null);
  const [kpi, setKpi] = React.useState({ entrou: 0, saiu: 0 });
  // Dados do período guardados: clicar na pizza (kind/drill) deriva as
  // fatias em memória, sem refazer a carga inteira do período.
  const [dados, setDados] = React.useState<DadosPeriodo | null>(null);
  const [compraSub, setCompraSub] = React.useState<Array<{ name: string; cents: number }> | null>(null);

  const today = todaySP();
  const from = period === 'MES' ? `${selMonth}-01`
    : period === 'ANO' ? `${selMonth.slice(0, 4)}-01-01`
    : `${monthAdd(selMonth, -11)}-01`;
  const to = period === 'MES' ? `${monthAdd(selMonth, 1)}-01`
    : period === 'ANO' ? `${Number(selMonth.slice(0, 4)) + 1}-01-01`
    : `${monthAdd(selMonth, 1)}-01`;

  useDataEffect(async (svc, _isCurrent, dataVersion) => {
    const cacheKey = `${period}|${selMonth}|${dataVersion}`;
    const cached = dadosCache.get(cacheKey);
    if (cached) {
      setDados(cached);
      setKpi({ entrou: cached.entrou, saiu: cached.saiu });
      return;
    }
    // Futuro: projeta fixas e ciclos anuais até o mês olhado, igual ao
    // Fluxo — sem isso a receita futura some e o sobrou fica negativo.
    await svc.recurrences.ensureForecastThrough(to.slice(0, 7)).catch(() => undefined);
    await svc.installments.ensureYearlyCycles(to.slice(0, 7)).then(() => svc.installments.ensureThrough(monthAdd(to.slice(0, 7), -1))).catch(() => undefined);
    // KPI na MESMA conta do Fluxo: cada card do mês entra pelo saldo
    // líquido do grupo (salário líquido, não bruto+descontos separados).
    let entrou = 0; let saiu = 0;
    // Categorias, categoria dos planos e categorias das faturas da
    // FAIXA inteira em paralelo — a fatura era 1 consulta por mês
    // (12 no Ano/12M) e o total por categoria é o mesmo somando a
    // faixa de uma vez (a pizza acumula o período todo).
    const [catRowsDb, planCats, invCats] = await Promise.all([
      svc.db.getAllAsync<{ name: string; parent: string | null }>(
        `SELECT c.name AS name, cp.name AS parent FROM categories c
           LEFT JOIN categories cp ON cp.id = c.parent_id`),
      svc.db.getAllAsync<{ planId: string; name: string | null }>(
        `SELECT p.id AS planId, c.name AS name FROM installment_plans p
           LEFT JOIN transactions a ON a.id = p.original_transaction_id
           LEFT JOIN categories c ON c.id = a.category_id`),
      svc.db.getAllAsync<{ month: string; name: string | null; cents: number }>(
        `SELECT substr(inv.due_date, 1, 7) AS month, c.name AS name, SUM(ii.amount_cents) AS cents
           FROM invoice_items ii
           JOIN invoices inv ON inv.id = ii.invoice_id
           LEFT JOIN transactions t ON t.id = ii.transaction_id
           LEFT JOIN installments i ON i.id = ii.installment_id
           LEFT JOIN installment_plans p ON p.id = i.plan_id
           LEFT JOIN transactions a ON a.id = p.original_transaction_id
           LEFT JOIN categories c ON c.id = COALESCE(t.category_id, a.category_id)
          WHERE substr(inv.due_date, 1, 7) >= ? AND substr(inv.due_date, 1, 7) < ?
          GROUP BY month, c.name`, [from.slice(0, 7), to.slice(0, 7)]),
    ]);
    const invCatsByMonth = new Map<string, typeof invCats>();
    for (const r of invCats) {
      const list = invCatsByMonth.get(r.month) ?? [];
      list.push(r);
      invCatsByMonth.set(r.month, list);
    }
    const parentOf = new Map(catRowsDb.map((c) => [c.name, c.parent]));
    const planCat = new Map(planCats.map((r) => [r.planId, r.name]));
    const saldoCats = new Map<string, number>();
    const receitaCats = new Map<string, number>();
    const receitaParts = new Map<string, Map<string, number>>();
    const saldoParts = new Map<string, Map<string, number>>();
    // Pizza por categoria, clique expande subcategoria — sempre saldo
    // do consolidado, nunca despesa aberta.
    const addTo = (cats: Map<string, number>, parts: Map<string, Map<string, number>>, catName: string, cents: number, part?: string) => {
      const parent = parentOf.get(catName);
      const name = parent ?? catName;
      const sub = parent ? catName : (part ?? catName);
      cats.set(name, (cats.get(name) ?? 0) + cents);
      const m = parts.get(name) ?? new Map<string, number>();
      m.set(sub, (m.get(sub) ?? 0) + cents);
      parts.set(name, m);
    };
    const addSaldo = (catName: string, cents: number, part?: string) => addTo(saldoCats, saldoParts, catName, cents, part);
    const addReceita = (catName: string, cents: number, part?: string) => addTo(receitaCats, receitaParts, catName, cents, part);
    const months: string[] = [];
    for (let m = from.slice(0, 7); m < to.slice(0, 7); m = monthAdd(m, 1)) months.push(m);
    for (const month of months) {
      const [rows, invRows, instRows] = await Promise.all([
        svc.transactions.listFlow(month),
        svc.invoices.listInvoicesDueInMonth(month),
        svc.installments.listAccountInstallmentsDueInMonth(month),
      ]);
      const allRows = rows as unknown as FlowTx[];
      const built = await buildGroupMonths(svc.db, month, allRows);
      const grouped = new Set<string>([...built.occIds, ...built.instIds]);
      for (const grp of Object.values(built.gm)) {
        const t = groupMonthTotals(grp);
        const net = t.credits - t.debits;
        if (net >= 0) {
          entrou += net;
          const byCat = new Map<string, number>();
          const addPart = (cat: string | null, signed: number) =>
            byCat.set(cat ?? 'Sem categoria', (byCat.get(cat ?? 'Sem categoria') ?? 0) + signed);
          for (const o of grp.occurrences) addPart(o.category_name, o.type === 'INCOME' ? o.amount_cents : -o.amount_cents);
          for (const i of grp.installments) addPart(planCat.get(i.planId) ?? null, i.type === 'INCOME' ? i.amountCents : -i.amountCents);
          let distributed = 0;
          for (const [cat, cents] of byCat) if (cents > 0) { addReceita(cat, cents); distributed += cents; }
          if (distributed !== net) addReceita(grp.header.category_name ?? 'Sem categoria', net - distributed, grp.header.description);
        }
        else {
          saiu += -net;
          // Saldo do grupo distribuído pelas categorias dos componentes.
          const byCat = new Map<string, number>();
          const addPart = (cat: string | null, signed: number) =>
            byCat.set(cat ?? 'Sem categoria', (byCat.get(cat ?? 'Sem categoria') ?? 0) + signed);
          for (const o of grp.occurrences) addPart(o.category_name, o.type === 'INCOME' ? -o.amount_cents : o.amount_cents);
          for (const i of grp.installments) addPart(planCat.get(i.planId) ?? null, i.type === 'INCOME' ? -i.amountCents : i.amountCents);
          if (grp.isHeaderMonth) {
            const hd = (grp.header.group_debits_cents ?? 0) - (grp.header.group_credits_cents ?? 0);
            if (hd !== 0) addPart(grp.header.category_name, hd);
          }
          let distributed = 0;
          for (const [cat, cents] of byCat) if (cents > 0) { addSaldo(cat, cents); distributed += cents; }
          if (distributed !== -net) addSaldo(grp.header.category_name ?? 'Sem categoria', -net - distributed, grp.header.description);
        }
      }
      for (const r of allRows) {
        if (r.kind === 'CONSOLIDATED' || grouped.has(r.id) || r.card_id) continue; // cartão entra pela fatura
        if (r.type === 'INCOME') { entrou += r.amount_cents; addReceita(r.category_name ?? 'Sem categoria', r.amount_cents, r.description); }
        else if (r.type === 'EXPENSE') { saiu += r.amount_cents; addSaldo(r.category_name ?? 'Sem categoria', r.amount_cents, r.description); }
      }
      for (const inv of invRows) saiu += inv.dueCents;
      if (invRows.length > 0) {
        for (const r of invCatsByMonth.get(month) ?? []) if (r.cents > 0) addSaldo(r.name ?? 'Sem categoria', r.cents);
      }
      for (const inst of instRows) {
        if (grouped.has(inst.installmentId)) continue;
        if (inst.type === 'INCOME') { entrou += inst.amountCents; addReceita(planCat.get(inst.planId) ?? 'Sem categoria', inst.amountCents, inst.description); }
        else { saiu += inst.amountCents; addSaldo(planCat.get(inst.planId) ?? 'Sem categoria', inst.amountCents, inst.description); }
      }
    }
    const resultado: DadosPeriodo = { entrou, saiu, saldoCats, receitaCats, saldoParts, receitaParts };
    dadosCache.set(cacheKey, resultado);
    if (dadosCache.size > 8) dadosCache.delete(dadosCache.keys().next().value as string);
    setDados(resultado);
    setKpi({ entrou, saiu });
  }, [period, selMonth]);

  // Drill Compra Mensal: subcategorias moram no produto (itens das notas).
  React.useEffect(() => {
    if (drill !== 'Compra Mensal') { setCompraSub(null); return; }
    let alive = true;
    void services.db.getAllAsync<{ name: string; cents: number }>(
      `SELECT c.name AS name, SUM(i.total_cents) AS cents
         FROM nfce_items i
         JOIN nfce_documents d ON d.access_key = i.access_key
         JOIN products_catalog p ON p.id = i.product_id
         JOIN categories c ON c.id = p.category_id
        WHERE substr(d.issued_at, 1, 10) >= ? AND substr(d.issued_at, 1, 10) < ?
        GROUP BY c.name ORDER BY cents DESC`, [from, to])
      .then((sub) => { if (alive) setCompraSub(sub); })
      .catch(() => { if (alive) setCompraSub(null); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drill, period, selMonth, services]);

  const slices = React.useMemo<Slice[]>(() => {
    if (!dados) return [];
    const { entrou, saiu, saldoCats, receitaCats, saldoParts, receitaParts } = dados;
    const activeCats = kind === 'RECEITA' ? receitaCats : saldoCats;
    const activeParts = kind === 'RECEITA' ? receitaParts : saldoParts;
    let catRows = !kind
      ? [
          { name: 'Receita', cents: entrou },
          { name: 'Despesa', cents: saiu },
        ]
      : drill && activeParts.has(drill)
        ? Array.from(activeParts.get(drill)!, ([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents)
        : Array.from(activeCats, ([name, cents]) => ({ name, cents })).sort((a, b) => b.cents - a.cents);
    if (drill === 'Compra Mensal' && compraSub && compraSub.length > 0) {
      const fatia = saldoCats.get('Compra Mensal') ?? 0;
      const somaSub = compraSub.reduce((a, b) => a + b.cents, 0);
      catRows = fatia > somaSub
        ? [...compraSub, { name: 'Não classificado', cents: fatia - somaSub }]
        : compraSub;
    }
    const top = catRows.slice(0, 4);
    const rest = catRows.slice(4).reduce((sum, c) => sum + c.cents, 0);
    const all = rest > 0 ? [...top, { name: 'Outros', cents: rest }] : top;
    return all.map((c, idx) => ({
      ...c,
      color: !kind ? (c.name === 'Receita' ? '#059669' : '#e11d48') : COLORS[idx],
    }));
  }, [dados, kind, drill, compraSub]);

  const totalSlices = slices.reduce((s, x) => s + x.cents, 0);
  // Estável entre renders: sem isso o memo do Donut nunca acertava.
  const onSlice = React.useCallback((s: Slice) => {
    if (!kind) setKind(s.name === 'Receita' ? 'RECEITA' : 'DESPESA');
    else if (!drill && s.name !== 'Outros') setDrill(s.name);
  }, [kind, drill]);

  const hero = (
    <View>
      <Text className="text-2xl font-bold text-white">Relatórios</Text>
      <Text className="text-sm text-white/70 mt-0.5">Visão gerencial · {period === 'MES' ? 'este mês' : period === 'ANO' ? 'este ano' : 'últimos 12 meses'}</Text>
    </View>
  );
  return (
    <Screen hero={hero}>
      <Segmented<Period>
        value={period}
        onChange={(v) => { setPeriod(v); setDrill(null); }}
        options={[
          { value: 'MES', label: 'Mês' },
          { value: 'ANO', label: 'Ano' },
          { value: '12M', label: '12 meses' },
        ]}
        activeBg="bg-emerald-800"
      />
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
              {drill ? <Text className="text-slate-400"> › {drill}</Text> : null}
            </Text>
          </Pressable>
        ) : (
          <Text className="text-[11px] font-bold uppercase text-slate-500">Receita × Despesa</Text>
        )}
        <View className="mt-3">
          <DonutMemo
            slices={slices}
            total={totalSlices}
            centerLabel={drill ?? (kind === 'RECEITA' ? 'Receita' : kind === 'DESPESA' ? 'Despesa' : 'Total')}
            onSlice={onSlice}
          />
        </View>
      </Card>

    </Screen>
  );
}
