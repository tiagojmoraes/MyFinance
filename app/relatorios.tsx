/** Relatórios — visão gerencial (Tiago, 2026-12-13): período, entrou/saiu/
 *  sobrou, saldo previsto × efetivado, pizza por categoria com drill-down
 *  para subcategoria. */
import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Screen, Card, Segmented } from '../src/components/ui';
import { useDataEffect } from '../src/components/useDataEffect';
import { formatBRL } from '../src/lib/money';
import { todaySP, monthAdd } from '../src/lib/dates';
import { buildGroupMonths, groupMonthTotals, type FlowTx } from '../src/lib/flowModel';

type Period = 'MES' | 'ANO' | '12M';
interface Slice { name: string; cents: number; color: string }
const COLORS = ['#f0a818', '#1c7a4d', '#9fb0a5', '#1c463c', '#c3cbc3'];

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
          let a = 0; let color = '#dde3dc';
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

export default function RelatoriosScreen() {
  const services = useDataEffect();
  const [period, setPeriod] = React.useState<Period>('MES');
  const [drill, setDrill] = React.useState<string | null>(null);
  const [selMonth, setSelMonth] = React.useState(todaySP().slice(0, 7));
  const [previstoOpen, setPrevistoOpen] = React.useState(true);
  const [kind, setKind] = React.useState<'DESPESA' | 'RECEITA' | null>(null);
  const [kpi, setKpi] = React.useState({ entrou: 0, saiu: 0 });
  const [slices, setSlices] = React.useState<Slice[]>([]);
  const [series, setSeries] = React.useState<Array<{ previsto: number; efetivado: number }>>([]);

  const today = todaySP();
  const from = period === 'MES' ? `${selMonth}-01`
    : period === 'ANO' ? `${selMonth.slice(0, 4)}-01-01`
    : `${monthAdd(selMonth, -11)}-01`;
  const to = period === 'MES' ? `${monthAdd(selMonth, 1)}-01`
    : period === 'ANO' ? `${Number(selMonth.slice(0, 4)) + 1}-01-01`
    : `${monthAdd(selMonth, 1)}-01`;

  useDataEffect(async (svc) => {
    // Futuro: projeta fixas e ciclos anuais até o mês olhado, igual ao
    // Fluxo — sem isso a receita futura some e o sobrou fica negativo.
    await svc.recurrences.ensureForecastThrough(to.slice(0, 7)).catch(() => undefined);
    await svc.installments.ensureYearlyCycles(to.slice(0, 7)).then(() => svc.installments.ensureThrough(monthAdd(to.slice(0, 7), -1))).catch(() => undefined);
    const catJoin = `
      LEFT JOIN transactions t ON t.id = m.transaction_id
      LEFT JOIN recurrence_rules r ON r.id = t.recurrence_rule_id
      LEFT JOIN installments i ON i.id = m.installment_id
      LEFT JOIN installment_plans p ON p.id = i.plan_id
      LEFT JOIN transactions a ON a.id = p.original_transaction_id
      LEFT JOIN categories c ON c.id = COALESCE(t.category_id, r.category_id, a.category_id)
      LEFT JOIN categories cp ON cp.id = c.parent_id`;
    const [totals, cats, daily] = await Promise.all([
      svc.db.getAllAsync<{ direction: string; cents: number }>(
        `SELECT direction, SUM(amount_cents) AS cents FROM financial_moves
          WHERE status = 'CONFIRMED' AND effective_date >= ? AND effective_date < ?
          GROUP BY direction`, [from, to]),
      svc.db.getAllAsync<{ name: string; cents: number }>(
        drill
          ? `SELECT COALESCE(c.name, 'Sem subcategoria') AS name, SUM(m.amount_cents) AS cents
               FROM financial_moves m ${catJoin}
              WHERE m.direction = 'DEBIT' AND m.status = 'CONFIRMED'
                AND m.effective_date >= ? AND m.effective_date < ?
                AND COALESCE(cp.name, c.name, 'Sem categoria') = ?
              GROUP BY 1 ORDER BY cents DESC`
          : `SELECT name, SUM(cents) AS cents FROM (
               SELECT COALESCE(cp.name, c.name, 'Sem categoria') AS name, m.amount_cents AS cents
                 FROM financial_moves m ${catJoin}
                WHERE m.direction = 'DEBIT' AND m.status = 'CONFIRMED'
                  AND m.effective_date >= ? AND m.effective_date < ?
               UNION ALL
               SELECT COALESCE(cp2.name, c2.name, 'Sem categoria'), t.amount_cents
                 FROM transactions t
                 LEFT JOIN recurrence_rules r2 ON r2.id = t.recurrence_rule_id
                 LEFT JOIN categories c2 ON c2.id = COALESCE(t.category_id, r2.category_id)
                 LEFT JOIN categories cp2 ON cp2.id = c2.parent_id
                WHERE t.status = 'PENDING' AND t.type = 'EXPENSE'
                  AND t.occurred_on >= ? AND t.occurred_on < ?
                  AND t.id NOT IN (SELECT transaction_id FROM financial_moves
                                    WHERE transaction_id IS NOT NULL AND status = 'CONFIRMED')
               UNION ALL
               SELECT COALESCE(cp3.name, c3.name, 'Sem categoria'), i.amount_cents
                 FROM installments i
                 JOIN installment_plans p ON p.id = i.plan_id
                 LEFT JOIN transactions a ON a.id = p.original_transaction_id
                 LEFT JOIN categories c3 ON c3.id = a.category_id
                 LEFT JOIN categories cp3 ON cp3.id = c3.parent_id
                WHERE i.status = 'PENDING' AND COALESCE(a.type, 'EXPENSE') = 'EXPENSE'
                  AND i.due_date >= ? AND i.due_date < ?
                  AND i.id NOT IN (SELECT installment_id FROM financial_moves
                                    WHERE installment_id IS NOT NULL AND status = 'CONFIRMED')
             ) GROUP BY name ORDER BY cents DESC`,
        drill ? [from, to, drill] : [from, to, from, to, from, to]),
      svc.db.getAllAsync<{ d: string; cents: number }>(
        `SELECT effective_date AS d,
                SUM(CASE WHEN direction = 'CREDIT' THEN amount_cents ELSE -amount_cents END) AS cents
           FROM financial_moves
          WHERE status = 'CONFIRMED' AND effective_date >= ? AND effective_date < ?
          GROUP BY effective_date ORDER BY effective_date`, [from, to]),
    ]);
    // KPI na MESMA conta do Fluxo: cada card do mês entra pelo saldo
    // líquido do grupo (salário líquido, não bruto+descontos separados).
    let entrou = 0; let saiu = 0;
    const catRowsDb = await svc.db.getAllAsync<{ name: string; parent: string | null }>(
      `SELECT c.name AS name, cp.name AS parent FROM categories c
         LEFT JOIN categories cp ON cp.id = c.parent_id`);
    const parentOf = new Map(catRowsDb.map((c) => [c.name, c.parent]));
    const planCats = await svc.db.getAllAsync<{ planId: string; name: string | null }>(
      `SELECT p.id AS planId, c.name AS name FROM installment_plans p
         LEFT JOIN transactions a ON a.id = p.original_transaction_id
         LEFT JOIN categories c ON c.id = a.category_id`);
    const planCat = new Map(planCats.map((r) => [r.planId, r.name]));
    const saldoCats = new Map<string, number>();
    const receitaCats = new Map<string, number>();
    const receitaParts = new Map<string, Map<string, number>>();
    const saldoParts = new Map<string, Map<string, number>>();
    const monthNets: number[] = [];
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
      const mEntrou0 = entrou; const mSaiu0 = saiu;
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
        const invCats = await svc.db.getAllAsync<{ name: string | null; cents: number }>(
          `SELECT c.name AS name, SUM(ii.amount_cents) AS cents
             FROM invoice_items ii
             JOIN invoices inv ON inv.id = ii.invoice_id
             LEFT JOIN transactions t ON t.id = ii.transaction_id
             LEFT JOIN installments i ON i.id = ii.installment_id
             LEFT JOIN installment_plans p ON p.id = i.plan_id
             LEFT JOIN transactions a ON a.id = p.original_transaction_id
             LEFT JOIN categories c ON c.id = COALESCE(t.category_id, a.category_id)
            WHERE substr(inv.due_date, 1, 7) = ?
            GROUP BY c.name`, [month]);
        for (const r of invCats) if (r.cents > 0) addSaldo(r.name ?? 'Sem categoria', r.cents);
      }
      for (const inst of instRows) {
        if (grouped.has(inst.installmentId)) continue;
        if (inst.type === 'INCOME') { entrou += inst.amountCents; addReceita(planCat.get(inst.planId) ?? 'Sem categoria', inst.amountCents, inst.description); }
        else { saiu += inst.amountCents; addSaldo(planCat.get(inst.planId) ?? 'Sem categoria', inst.amountCents, inst.description); }
      }
      monthNets.push((entrou - mEntrou0) - (saiu - mSaiu0));
    }
    setKpi({ entrou, saiu });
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
    if (drill === 'Compra Mensal') {
      // Subcategorias da Compra Mensal moram no produto (FVL, Proteína…),
      // não no lançamento: o drill lê os itens das notas do período.
      const sub = await svc.db.getAllAsync<{ name: string; cents: number }>(
        `SELECT c.name AS name, SUM(i.total_cents) AS cents
           FROM nfce_items i
           JOIN nfce_documents d ON d.access_key = i.access_key
           JOIN products_catalog p ON p.id = i.product_id
           JOIN categories c ON c.id = p.category_id
          WHERE substr(d.issued_at, 1, 10) >= ? AND substr(d.issued_at, 1, 10) < ?
          GROUP BY c.name ORDER BY cents DESC`, [from, to]);
      if (sub.length > 0) {
        const fatia = saldoCats.get('Compra Mensal') ?? 0;
        const somaSub = sub.reduce((a, b) => a + b.cents, 0);
        catRows = fatia > somaSub
          ? [...sub, { name: 'Não classificado', cents: fatia - somaSub }]
          : sub;
      }
    }
    const top = catRows.slice(0, 4);
    const rest = catRows.slice(4).reduce((s, c) => s + c.cents, 0);
    const all = rest > 0 ? [...top, { name: 'Outros', cents: rest }] : top;
    setSlices(all.map((c, idx) => ({
      ...c,
      color: !kind ? (c.name === 'Receita' ? '#1C7A4D' : '#B3261E') : COLORS[idx],
    })));
    if (period === 'MES') {
      const dual = await svc.balance.getDailyBalancesDual(selMonth);
      const days = Object.keys(dual.previsto).sort();
      setSeries(days.map((d) => ({
        previsto: dual.previsto[d] - dual.openingPrevisto,
        efetivado: d <= today ? dual.efetivado[d] - dual.openingEfetivado : Number.NaN,
      })));
    } else {
      let acc = 0;
      setSeries(monthNets.map((n) => { acc += n; return { previsto: acc, efetivado: Number.NaN }; }));
    }
  }, [period, drill, selMonth, kind]);

  const totalSlices = slices.reduce((s, x) => s + x.cents, 0);
  const maxAbs = Math.max(1, ...series.map((s) => Math.abs(s.previsto)));
  const bars = series.filter((_, idx) => idx % Math.max(1, Math.floor(series.length / 24)) === 0).slice(-24);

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
          <Donut
            slices={slices}
            total={totalSlices}
            centerLabel={drill ?? (kind === 'RECEITA' ? 'Receita' : kind === 'DESPESA' ? 'Despesa' : 'Total')}
            onSlice={(s) => {
              if (!kind) setKind(s.name === 'Receita' ? 'RECEITA' : 'DESPESA');
              else if (!drill && s.name !== 'Outros') setDrill(s.name);
            }}
          />
        </View>
      </Card>

    </Screen>
  );
}
