/**
 * Utilitários de data — fuso America/Sao_Paulo (regra de corte de fatura).
 * Datas (DATE) são strings 'YYYY-MM-DD'; comparáveis lexicograficamente.
 * Datetimes (DATETIME) são ISO-8601 UTC ('2026-05-01T12:00:00.000Z').
 */

export type Ymd = string; // 'YYYY-MM-DD'
export type Ym = string; // 'YYYY-MM'

const TZ = 'America/Sao_Paulo';

const enCA = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** v26: monta 'YYYY-MM-DD' pelas PARTES — não depende do formato que o motor
 *  (Hermes/Android) devolve para o locale; cai para UTC-3 fixo se o fuso falhar. */
function ymdInSP(d: Date): Ymd {
  try {
    const parts = enCA.formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value;
    const y = get('year'), m = get('month'), day = get('day');
    if (y && m && day) return `${y}-${m.padStart(2, '0')}-${day.padStart(2, '0')}`;
  } catch {
    // segue para o fallback
  }
  const sp = new Date(d.getTime() - 3 * 3600 * 1000);
  return sp.toISOString().slice(0, 10);
}

/** Data de hoje no fuso de São Paulo. */
export function todaySP(): Ymd {
  return ymdInSP(new Date());
}

/** Converte um instante ISO-UTC na data local (São Paulo) 'YYYY-MM-DD'. */
export function spDateOfIso(iso: string): Ymd {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return ymdInSP(d);
}

/** Agora em ISO-UTC. */
export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Carimbo para nome de arquivo na hora de São Paulo:
 * `2026-12-26T22-53-45-03`. O sufixo `-03` marca o fuso no próprio
 * nome — backup antigo, sem sufixo, era UTC e continua legível como
 * UTC por quem exibe/ordena (ajustes.tsx).
 */
export function spFileStamp(agora: Date = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    }).formatToParts(agora);
    const get = (t: string) => parts.find((p) => p.type === t)?.value;
    const y = get('year'), mo = get('month'), d = get('day');
    const h = get('hour'), mi = get('minute'), s = get('second');
    if (y && mo && d && h && mi && s) {
      // Hermes pode devolver hora '24' à meia-noite com hour12:false.
      const hh = h === '24' ? '00' : h.padStart(2, '0');
      return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${hh}-${mi.padStart(2, '0')}-${s.padStart(2, '0')}-03`;
    }
  } catch {
    // segue para o fallback
  }
  const sp = new Date(agora.getTime() - 3 * 3600 * 1000);
  return `${sp.toISOString().replace(/[:.]/g, '-').slice(0, 19)}-03`;
}

/** Extrai (ano, mês, dia) de 'YYYY-MM-DD'. */
export function partsOf(ymd: Ymd): { y: number; m: number; d: number } {
  const [y, m, d] = ymd.split('-').map((x) => parseInt(x, 10));
  return { y, m, d };
}

/** Último dia do mês (1-based month). */
export function lastDayOfMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** 'YYYY-MM-DD' de ano/mês/dia com clamp de dia. */
export function makeYmd(y: number, m: number, d: number): Ymd {
  const last = lastDayOfMonth(y, m);
  const dd = Math.min(Math.max(d, 1), last);
  const mm = String(m).padStart(2, '0');
  const ddd = String(dd).padStart(2, '0');
  return `${y}-${mm}-${ddd}`;
}

/** Soma n meses a 'YYYY-MM-DD', com clamp do dia (ex.: 31/01 + 1M => 28/02). */
export function addMonths(ymd: Ymd, n: number): Ymd {
  const { y, m, d } = partsOf(ymd);
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return makeYmd(ny, nm, d);
}

/** 'YYYY-MM' de uma data. */
export function monthOf(ymd: Ymd): Ym {
  return ymd.slice(0, 7);
}

/** Soma n meses a 'YYYY-MM' (mantém 'YYYY-MM'). */
export function monthAdd(ym: Ym, n: number): Ym {
  const [y, m] = ym.split('-').map((x) => parseInt(x, 10));
  const total = (y * 12 + (m - 1)) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

/** Primeiro dia de um 'YYYY-MM'. */
export function firstDayOf(ym: Ym): Ymd {
  return `${ym}-01`;
}

/** Último dia de um 'YYYY-MM' como dia (número). */
export function lastDayNumberOf(ym: Ym): number {
  const [y, m] = ym.split('-').map((x) => parseInt(x, 10));
  return lastDayOfMonth(y, m);
}

/**
 * v86 (DESEMPENHO): faixa de um 'YYYY-MM' para consultas por data.
 * `start` é inclusivo e `end` é EXCLUSIVO (primeiro dia do mês seguinte).
 * Substitui `substr(coluna, 1, 7) = ?` e `coluna LIKE 'YYYY-MM%'`, que
 * impedem o SQLite de usar índice e forçam full scan na tabela inteira.
 */
export function monthRange(ym: Ym): { start: Ymd; end: Ymd } {
  return { start: `${ym}-01`, end: `${monthAdd(ym, 1)}-01` };
}

/** Dia efetivo de fechamento: min(closing_day, último dia do mês). */
export function effectiveClosingDay(ym: Ym, closingDay: number): number {
  return Math.min(closingDay, lastDayNumberOf(ym));
}

/** 'YYYY-MM-DD' do dia d no mês ym (com clamp). */
export function dayInMonth(ym: Ym, day: number): Ymd {
  const [y, m] = ym.split('-').map((x) => parseInt(x, 10));
  return makeYmd(y, m, day);
}

/** Rótulo pt-BR de um 'YYYY-MM' (ex.: 'mai 2026'). Formatador e
 *  resultado em cache: criar Intl.DateTimeFormat a cada chamada
 *  (hero, resumo e linha da Fatura a cada desenho) era desperdício. */
const monthLabelFmt = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthLabelCache = new Map<string, string>();
export function monthLabel(ym: Ym): string {
  const hit = monthLabelCache.get(ym);
  if (hit != null) return hit;
  const [y, m] = ym.split('-').map((x) => parseInt(x, 10));
  const label = monthLabelFmt.format(new Date(Date.UTC(y, m - 1, 1)));
  monthLabelCache.set(ym, label);
  return label;
}

/** Formata 'YYYY-MM-DD' como dd/mm/aaaa. */
export function ymdToBr(ymd: Ymd): string {
  const { y, m, d } = partsOf(ymd);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

const MONTH_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const WEEK_SHORT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

/** Cabeçalho do card do dia (Fluxo e Fatura, aprovado 2026-12-23):
 *  "23 de dez • qua" — tabelas fixas, sem Intl por linha. Normaliza
 *  data vinda de fora (ex.: com hora) e nunca devolve undefined. */
export function dayLabelExtenso(ymd: Ymd): string {
  const { y, m, d } = partsOf(normalizeYmd(ymd));
  const week = WEEK_SHORT[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? '—';
  return `${d} de ${MONTH_SHORT[m - 1] ?? '—'} • ${week}`;
}

/**
 * Converte texto digitado em 'YYYY-MM-DD' (padrão do sistema: dd/mm/aaaa).
 * Aceita: 'dd/mm/aaaa', 'ddmmyyyy' (máscara) e 'aaaa-mm-dd' (colar de fora).
 * Retorna null se incompleto ou data inválida (ex.: 31/02/2026).
 */
export function brToYmd(text: string): Ymd | null {
  const t = text.trim();
  if (!t) return null;
  let d: number, m: number, y: number;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  const digits = /^(\d{2})(\d{2})(\d{4})$/.exec(t.replace(/\D/g, ''));
  if (iso) {
    y = +iso[1]; m = +iso[2]; d = +iso[3];
  } else if (br) {
    d = +br[1]; m = +br[2]; y = +br[3];
  } else if (digits && t.replace(/\D/g, '').length === 8) {
    d = +digits[1]; m = +digits[2]; y = +digits[3];
  } else {
    return null;
  }
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  if (d > lastDayOfMonth(y, m)) return null;
  return makeYmd(y, m, d);
}

/** Aplica máscara dd/mm/aaaa enquanto o usuário digita (só dígitos). */
export function maskBrDate(text: string): string {
  const digits = text.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/**
 * v162: normaliza uma data vinda de fora (banco/importação) para 'YYYY-MM-DD'.
 * Aceita 'YYYY-MM-DD', ISO com hora ('2026-12-18T03:00:00.000Z' — o dia são
 * os 10 primeiros caracteres) e 'dd/mm/aaaa'. Sem formato reconhecível,
 * devolve os 10 primeiros caracteres aparados; o chamador não deve confiar
 * no valor — `dayLabelExtenso` trata o resto como desconhecido.
 */
export function normalizeYmd(value: string): Ymd {
  const t = (value ?? '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (br) return makeYmd(+br[3], +br[2], +br[1]);
  return t.slice(0, 10);
}

/** Data de hoje como instante ISO ao meio-dia UTC (neutro para eventos sem hora). */
export function noonUtcIsoOf(ymd: Ymd): string {
  const { y, m, d } = partsOf(ymd);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).toISOString();
}

/** Intervalo de N dias atrás/adiante em 'YYYY-MM-DD'. */
export function addDays(ymd: Ymd, n: number): Ymd {
  const { y, m, d } = partsOf(ymd);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/**
 * Próximo dia útil: sábado soma 2 dias, domingo soma 1, dia útil não muda.
 * A conta é sempre a partir da data original — não acumula o empurrão.
 */
export function nextBusinessDay(ymd: Ymd): Ymd {
  const { y, m, d } = partsOf(ymd);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  if (weekday === 6) return addDays(ymd, 2);
  if (weekday === 0) return addDays(ymd, 1);
  return ymd;
}

/** A data real é exatamente o empurrão da data nominal para o dia útil? */
export function wasShiftedToBusinessDay(nominal: Ymd, actual: Ymd): boolean {
  return nominal !== actual && nextBusinessDay(nominal) === actual;
}

/**
 * v87: quantos dias vai de uma data até outra (positivo = depois).
 * Usa UTC no meio-dia (sem fuso) — as datas do app são strings de dia.
 */
export function daysBetween(from: Ymd, to: Ymd): number {
  const a = partsOf(from);
  const b = partsOf(to);
  const msA = Date.UTC(a.y, a.m - 1, a.d);
  const msB = Date.UTC(b.y, b.m - 1, b.d);
  return Math.round((msB - msA) / 86_400_000);
}
