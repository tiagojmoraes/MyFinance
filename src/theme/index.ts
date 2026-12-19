/** Tokens de tema — harmonia 60/30/10: Cinza Reciclado, Verde Coleta e Amarelo Triagem. */

export const theme = {
  bg: 'bg-canvas',
  surface: 'bg-surface',
  surfaceAlt: 'bg-surface-alt',
  border: 'border-line',
  text: 'text-ink',
  /** v138 (item 63): texto secundário legível — slate-600 (antes slate-500),
   *  mínimo 12 px nos textos de leitura; no sol o cinza claro sumia. */
  textMuted: 'text-muted',
  primary: 'bg-action-500',
  primarySoft: 'bg-brand-50',
  primaryText: 'text-brand-700',
  danger: 'bg-expense',
  dangerSoft: 'bg-expense-soft',
  dangerText: 'text-rose-700',
  warnSoft: 'bg-action-50',
  warnText: 'text-action-800',
};

/** v195 — tokens do redesign como hex (para componentes que não usam
 *  Tailwind: ActivityIndicator, QR, StatusBar). Mesmos valores do
 *  tailwind.config.js — se mudar lá, mudar aqui. */
export const colors = {
  hero: '#1C463C',
  /** v196 — segunda parada do gradiente do hero (esboço). */
  heroDeep: '#12332B',
  brand900: '#173A32',
  brand800: '#1C463C',
  brand700: '#1D6545',
  brand600: '#1C7A4D',
  brand500: '#27875A',
  brand200: '#BCD0BE',
  brand100: '#DDE5DE',
  brand50: '#EEF4EF',
  canvas: '#ECEEEA',
  surface: '#F7F8F6',
  surfaceAlt: '#F4F7F4',
  line: '#D4DAD4',
  ink: '#17211D',
  muted: '#5B6A63',
  subtle: '#7B8A80',
  placeholder: '#9FB0A5',
  income: '#1C7A4D',
  incomeSoft: '#EEF4EF',
  expense: '#B3261E',
  expenseSoft: '#FDF0EF',
  onHeroNegative: '#EDB8B2',
  action: '#F0A818',
  actionPressed: '#D9940D',
  onAction: '#241A05',
} as const;

/**
 * Semântica de cores por tipo de lançamento (v7.0.3, revisada na v138 — item 71):
 *   Despesa        → VERMELHO-SINAL
 *   Receita        → VERDE COLETA
 *   Transferência  → CINZA RECICLADO escuro
 *   Consolidado    → VERDE COLETA escuro — grupo com créditos + débitos
 * Regra (v138): PRETO não é mais significado — cada uso tem a sua cor:
 *   transferência = cinza escuro · conta fixa = bolinha preta com ✓ branco (fixedStyle) ·
 *   parcela = cinza escuro (installmentStyle). Amarelo só chama ação/atenção;
 *   vermelho só sinaliza saída, erro ou vencimento.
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
    hex: '#b3261e',
  },
  INCOME: {
    label: 'Receita',
    solid: 'bg-emerald-600',
    onSolid: 'text-white',
    soft: 'bg-emerald-50',
    softText: 'text-emerald-700',
    hex: '#1c7a4d',
  },
  TRANSFER: {
    label: 'Transferência',
    solid: 'bg-slate-700',
    onSolid: 'text-white',
    soft: 'bg-slate-100',
    softText: 'text-slate-700',
    hex: '#46554d',
  },
  CONSOLIDATED: {
    label: 'Consolidado',
    solid: 'bg-emerald-800',
    onSolid: 'text-white',
    soft: 'bg-emerald-50',
    softText: 'text-emerald-800',
    hex: '#1c463c',
  },
};

/**
 * v138 (item 71) — cores próprias para os usos que antes eram todos PRETO:
 *   conta fixa → BOLINHA PRETA com ✓ branco (FixedDot) · parcela → CINZA-ESCURO (InstallmentPill).
 * Transferência usa kindTheme.TRANSFER (cinza escuro). Preto não significa
 * mais nada sozinho: cada cor aparece num só significado.
 */
export const fixedStyle: KindStyle = {
  label: 'Conta fixa',
  solid: 'bg-slate-900',
  onSolid: 'text-white',
  soft: 'bg-slate-100',
  softText: 'text-slate-900',
  hex: '#17211d',
};

export const installmentStyle: KindStyle = {
  label: 'Parcela',
  solid: 'bg-slate-700',
  onSolid: 'text-white',
  soft: 'bg-slate-100',
  softText: 'text-slate-700',
  hex: '#46554d',
};

export const statusStyles: Record<string, string> = {
  OPEN: 'bg-slate-100 text-slate-700',
  CLOSED: 'bg-slate-100 text-slate-600',
  PARTIALLY_PAID: 'bg-amber-50 text-amber-700',
  PAID: 'bg-emerald-50 text-emerald-700',
  OVERDUE: 'bg-rose-50 text-rose-700',
  PENDING: 'bg-amber-50 text-amber-700',
  VOIDED: 'bg-slate-100 text-slate-600 line-through',
  MATCHED_AUTO: 'bg-emerald-50 text-emerald-700',
  AMBIGUOUS: 'bg-amber-50 text-amber-700',
  NEW_TX: 'bg-amber-50 text-amber-800',
  UNPROCESSED: 'bg-slate-100 text-slate-500',
  COMPLETE: 'bg-emerald-50 text-emerald-700',
  PARTIAL: 'bg-amber-50 text-amber-700',
  FAILED: 'bg-rose-50 text-rose-700',
  HEADER_ONLY: 'bg-slate-100 text-slate-700',
  REVIEW: 'bg-amber-50 text-amber-800',
};

export const STATUS_LABELS: Record<string, string> = {
  OPEN: 'Aberta',
  CLOSED: 'Fechada',
  PARTIALLY_PAID: 'Pagamento parcial',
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
