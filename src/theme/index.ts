/** Tokens de tema — paleta financeira verde/esmeralda sobre neutros frios. */

export const theme = {
  bg: 'bg-slate-100',
  surface: 'bg-white',
  surfaceAlt: 'bg-slate-50',
  border: 'border-slate-200',
  text: 'text-slate-900',
  /** v138 (item 63): texto secundário legível — slate-600 (antes slate-500),
   *  mínimo 12 px nos textos de leitura; no sol o cinza claro sumia. */
  textMuted: 'text-slate-600',
  primary: 'bg-emerald-600',
  primarySoft: 'bg-emerald-50',
  primaryText: 'text-emerald-700',
  danger: 'bg-rose-600',
  dangerSoft: 'bg-rose-50',
  dangerText: 'text-rose-700',
  warnSoft: 'bg-amber-50',
  warnText: 'text-amber-700',
};

/** v195 — tokens do redesign como hex (para componentes que não usam
 *  Tailwind: ActivityIndicator, QR, StatusBar). Mesmos valores do
 *  tailwind.config.js — se mudar lá, mudar aqui. */
export const colors = {
  hero: '#064E3B',
  /** v196 — segunda parada do gradiente do hero (esboço). */
  heroDeep: '#04382B',
  brand900: '#064E3B',
  brand800: '#065F46',
  brand700: '#047857',
  brand600: '#059669',
  brand500: '#10B981',
  brand200: '#A7F3D0',
  brand100: '#D1FAE5',
  brand50: '#ECFDF5',
  canvas: '#F3F5F8',
  surface: '#FFFFFF',
  surfaceAlt: '#F8FAFC',
  line: '#E6EAF0',
  ink: '#0F172A',
  muted: '#475569',
  subtle: '#64748B',
  placeholder: '#94A3B8',
  income: '#059669',
  incomeSoft: '#ECFDF5',
  expense: '#E11D48',
  expenseSoft: '#FFF1F2',
  onHeroNegative: '#FDA4AF',
} as const;

/**
 * Semântica de cores por tipo de lançamento (v7.0.3, revisada na v138 — item 71):
 *   Despesa        → VERMELHO (rose)
 *   Receita        → VERDE (emerald)
 *   Transferência  → CIANO ESCURO (cyan-700) — antes PRETO, igual a conta fixa e parcela
 *   Consolidado    → VIOLETA (violet) — v7.1: grupo com créditos + débitos
 * Regra (v138): PRETO não é mais significado — cada uso tem a sua cor:
 *   transferência = cyan-700 · conta fixa = orange-600 (fixedStyle) ·
 *   parcela = slate-700 (installmentStyle). Azul (sky) só em chip de status
 *   "novo/aberto" e violeta só em "revisão"/consolidado (ver statusStyles).
 * Usado no Novo Lançamento (segmentado + botão + barra de acento da tela)
 * e em toda lista que exibe valores por tipo.
 */
export type TxKind = 'EXPENSE' | 'INCOME' | 'TRANSFER' | 'CONSOLIDATED';

export interface KindStyle {
  label: string;
  /** Classe de fundo sólida (botão primário / segmento ativo). */
  solid: string;
  /** Cor de texto sobre fundo sólido. */
  onSolid: string;
  /** Fundo suave (chips, destaques). */
  soft: string;
  /** Texto forte sobre fundo claro. */
  softText: string;
  /** Hex para componentes que não usam Tailwind (QR, ActivityIndicator). */
  hex: string;
}

export const kindTheme: Record<TxKind, KindStyle> = {
  EXPENSE: {
    label: 'Despesa',
    solid: 'bg-rose-600',
    onSolid: 'text-white',
    soft: 'bg-rose-50',
    softText: 'text-rose-700',
    hex: '#e11d48',
  },
  INCOME: {
    label: 'Receita',
    solid: 'bg-emerald-600',
    onSolid: 'text-white',
    soft: 'bg-emerald-50',
    softText: 'text-emerald-700',
    hex: '#059669',
  },
  TRANSFER: {
    label: 'Transferência',
    solid: 'bg-cyan-700',
    onSolid: 'text-white',
    soft: 'bg-cyan-50',
    softText: 'text-cyan-700',
    hex: '#0e7490',
  },
  CONSOLIDATED: {
    label: 'Consolidado',
    solid: 'bg-violet-600',
    onSolid: 'text-white',
    soft: 'bg-violet-50',
    softText: 'text-violet-700',
    hex: '#7c3aed',
  },
};

/**
 * v138 (item 71) — cores próprias para os usos que antes eram todos PRETO:
 *   conta fixa → LARANJA (FixedDot) · parcela → CINZA-ESCURO (InstallmentPill).
 * Transferência usa kindTheme.TRANSFER (ciano escuro). Preto não significa
 * mais nada sozinho: cada cor aparece num só significado.
 */
export const fixedStyle: KindStyle = {
  label: 'Conta fixa',
  solid: 'bg-orange-600',
  onSolid: 'text-white',
  soft: 'bg-orange-50',
  softText: 'text-orange-700',
  hex: '#ea580c',
};

export const installmentStyle: KindStyle = {
  label: 'Parcela',
  solid: 'bg-slate-700',
  onSolid: 'text-white',
  soft: 'bg-slate-100',
  softText: 'text-slate-700',
  hex: '#334155',
};

export const statusStyles: Record<string, string> = {
  OPEN: 'bg-sky-50 text-sky-700',
  CLOSED: 'bg-slate-100 text-slate-600',
  PARTIALLY_PAID: 'bg-amber-50 text-amber-700',
  PAID: 'bg-emerald-50 text-emerald-700',
  OVERDUE: 'bg-rose-50 text-rose-700',
  PENDING: 'bg-amber-50 text-amber-700',
  VOIDED: 'bg-slate-100 text-slate-600 line-through',
  MATCHED_AUTO: 'bg-emerald-50 text-emerald-700',
  AMBIGUOUS: 'bg-amber-50 text-amber-700',
  NEW_TX: 'bg-sky-50 text-sky-700',
  UNPROCESSED: 'bg-slate-100 text-slate-500',
  COMPLETE: 'bg-emerald-50 text-emerald-700',
  PARTIAL: 'bg-amber-50 text-amber-700',
  FAILED: 'bg-rose-50 text-rose-700',
  HEADER_ONLY: 'bg-sky-50 text-sky-700',
  REVIEW: 'bg-violet-50 text-violet-700',
};

export const STATUS_LABELS: Record<string, string> = {
  OPEN: 'Aberta',
  CLOSED: 'Fechada',
  PARTIALLY_PAID: 'Parcialmente paga',
  PAID: 'Paga',
  OVERDUE: 'Vencida',
  PENDING: 'Pendente',
  VOIDED: 'Cancelada',
  MATCHED_AUTO: 'Conciliado',
  AMBIGUOUS: 'Ambíguo',
  NEW_TX: 'Novo lançamento',
  UNPROCESSED: 'Não processado',
  COMPLETE: 'Completa',
  PARTIAL: 'Parcial',
  FAILED: 'Falhou',
  HEADER_ONLY: 'Só cabeçalho',
  REVIEW: 'Revisar',
};
