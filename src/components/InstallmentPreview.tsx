/**
 * v82 — prévia "Cada parcela: …" do modo Dividir total (divideCents com o
 * resto na última parcela). Era o mesmo trecho em Lançamento (formulário
 * simples e linha do consolidado) e em Plano — só mudavam a cor e o sufixo.
 * (Em Parcelamentos o card já tinha sumido na v78; não há o que extrair lá.)
 */
import React from 'react';
import { Text } from 'react-native';
import { formatBRL, divideCents } from '../lib/money';

export function InstallmentPreview({ totalCents, count, className, suffix, shortLast }: {
  totalCents: number;
  count: number;
  /** Classes do texto (padrão: o violeta do Lançamento/Plano). */
  className?: string;
  /** Texto extra ao final (ex.: " — as 3 paga(s) ficam intactas."). */
  suffix?: string;
  /** "última" em vez de "última parcela" (o Plano usa a forma curta). */
  shortLast?: boolean;
}) {
  if (!Number.isInteger(count) || count < 1 || totalCents <= 0) return null;
  const parts = divideCents(totalCents, count);
  const resto = parts[count - 1] !== parts[0];
  return (
    <Text className={className ?? 'text-xs text-violet-700 bg-violet-50 rounded-lg px-2.5 py-1.5'}>
      Cada parcela: {formatBRL(parts[0])}
      {resto ? ` · ${shortLast ? 'última' : 'última parcela'} ${formatBRL(parts[count - 1])} (ajuste de centavos)` : ` × ${count}`}
      {suffix ?? ''}
    </Text>
  );
}
