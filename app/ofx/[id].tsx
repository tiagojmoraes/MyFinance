/** Revisão de conciliação — linhas ambíguas, novos lançamentos e matches automáticos.
 *  v42 — SUGESTÃO DE NFC-e (pedido do usuário): nas seções Ambíguas e Novos
 *  lançamentos, linhas que batem com uma NFC-e JÁ LANÇADA (mesmo valor,
 *  data ±5 dias) mostram o selo "parece NFC-e …" e a vinculação em 1 TOQUE —
 *  evita duplicidade quando o casamento automático falha. Se a nota estava em
 *  outra conta, o lançamento move para a conta do extrato (foi lá que saiu).
 */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { showToast } from '../../lib/toast';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, Badge, SectionTitle, EmptyState, Button } from '../../src/components/ui';
import { ICONS } from '../../src/theme/icons';
import { useDataEffect, useServices } from '../../src/components/useDataEffect';
import { useAppStore } from '../../src/store/appStore';
import { formatBRL } from '../../src/lib/money';
import { ymdToBr } from '../../src/lib/dates';

type Candidate = { id: string; description: string; occurred_on: string; amount_cents: number };
type Suggestion = {
  id: string; description: string; occurred_on: string; amount_cents: number;
  account_name: string | null; store_name: string | null;
};
const EMPTY_CANDIDATES: Candidate[] = [];
const EMPTY_SUGGESTIONS: Suggestion[] = [];

interface LineRow {
  id: string;
  fitid: string;
  posted_on: string | null;
  amount_cents: number | null;
  memo: string | null;
  matched_transaction_id: string | null;
  match_status: string;
}

export default function OfxReviewScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const services = useServices();
  const bump = useAppStore((s) => s.bump);
  const [lines, setLines] = React.useState<LineRow[]>([]);
  const [candidatesByLine, setCandidatesByLine] = React.useState<Record<string, Candidate[]>>({});
  const [suggestionsByLine, setSuggestionsByLine] = React.useState<Record<string, Suggestion[]>>({});

  const load = React.useCallback(async () => {
    // Detalhe + candidatos/sugestões em lote, em paralelo (antes cada
    // cartão buscava os seus ao montar: N+1 consultas na abertura).
    const [detail, extras] = await Promise.all([
      services.ofx.getImportDetail(id),
      services.ofx.getReviewExtras(id).catch(() => ({ candidatesByLine: {}, suggestionsByLine: {} })),
    ]);
    if (!detail) return;
    setLines(detail.lines as unknown as LineRow[]);
    setCandidatesByLine(extras.candidatesByLine);
    setSuggestionsByLine(extras.suggestionsByLine);
  }, [services, id]);

  useDataEffect(load, [id]);

  // Agrupamento 1× por carga (antes: filter a cada uso, várias vezes/render).
  const groups = React.useMemo(() => {
    const out: Record<string, LineRow[]> = { AMBIGUOUS: [], NEW_TX: [], MATCHED_AUTO: [] };
    for (const l of lines) (out[l.match_status] ??= []).push(l);
    return out;
  }, [lines]);
  const ambiguous = groups.AMBIGUOUS;
  const newTx = groups.NEW_TX;
  const matched = groups.MATCHED_AUTO;

  const createForLine = React.useCallback(async (lineId: string) => {
    try {
      await services.ofx.createTransactionForLine(lineId);
      bump(); // useDataEffect recarrega (load manual dobrava a carga)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  }, [services, bump]);

  const linkCandidate = React.useCallback(async (lineId: string, txId: string) => {
    try {
      await services.ofx.linkLine(lineId, txId);
      bump();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  }, [services, bump]);

  const linkNfce = React.useCallback(async (lineId: string, txId: string) => {
    try {
      const res = await services.ofx.linkNfceSuggestion(lineId, txId);
      showToast(
        res.movedAccount
          ? 'Vinculado à NFC-e — o lançamento foi movido para a conta do extrato'
          : 'Vinculado à NFC-e — sem lançamento duplicado'
      );
      bump(); // useDataEffect recarrega (load manual dobrava a carga)
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    }
  }, [services, bump]);

  // Hero verde-escuro do esboço aprovado (mesmo do Catálogo).
  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.replace('/'); }}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">{ICONS.voltar}</Text>
      </Pressable>
      <View className="flex-1">
        <Text className="text-2xl font-bold text-white">Conciliação</Text>
        <Text className="text-sm text-white/70 mt-0.5">Revisão de linhas do extrato</Text>
      </View>
    </View>
  );

  return (
    <Screen hero={hero}>
      <SectionTitle>Ambíguas ({ambiguous.length})</SectionTitle>
      {ambiguous.length === 0 ? (
        <Card><Text className="text-slate-500 text-sm">Nada a revisar.</Text></Card>
      ) : (
        ambiguous.map((line) => (
          <AmbiguousCard
            key={line.id}
            line={line}
            candidates={candidatesByLine[line.id] ?? EMPTY_CANDIDATES}
            suggestions={suggestionsByLine[line.id] ?? EMPTY_SUGGESTIONS}
            onLinkNfce={linkNfce}
            onLinkCandidate={linkCandidate}
            onCreate={createForLine}
          />
        ))
      )}

      <SectionTitle>Novos lançamentos ({newTx.length})</SectionTitle>
      {newTx.length === 0 ? (
        <Card><Text className="text-slate-500 text-sm">Nenhum.</Text></Card>
      ) : (
        newTx.map((line) => (
          <NewTxCard
            key={line.id}
            line={line}
            suggestions={suggestionsByLine[line.id] ?? EMPTY_SUGGESTIONS}
            onLinkNfce={linkNfce}
            onCreate={createForLine}
          />
        ))
      )}

      <SectionTitle>Conciliadas automaticamente ({matched.length})</SectionTitle>
      {matched.length === 0 ? (
        <Card><Text className="text-slate-500 text-sm">Nenhuma conciliada nesta importação.</Text></Card>
      ) : (
        matched.map((line) => <MatchedCard key={line.id} line={line} />)
      )}
    </Screen>
  );
}

const MatchedCard = React.memo(function MatchedCard({ line }: { line: LineRow }) {
  return (
    <Card className="!py-3">
      <View className="flex-row justify-between items-center gap-2">
        <View className="flex-1">
          <Text className="font-semibold text-slate-900" numberOfLines={2}>{line.memo ?? '(sem memo)'}</Text>
          <Text className="text-xs text-slate-500">
            {line.posted_on ? ymdToBr(line.posted_on) : '—'} · FITID {line.fitid}
          </Text>
        </View>
        <Text className={`font-bold ${line.amount_cents != null ? (line.amount_cents > 0 ? 'text-emerald-600' : 'text-rose-600') : 'text-slate-900'}`}>
          {line.amount_cents != null ? formatBRL(line.amount_cents) : '—'}
        </Text>
      </View>
    </Card>
  );
});

const NewTxCard = React.memo(function NewTxCard({ line, suggestions, onLinkNfce, onCreate }: {
  line: LineRow;
  suggestions: Suggestion[];
  onLinkNfce: (lineId: string, txId: string) => void;
  onCreate: (lineId: string) => void;
}) {
  return (
    <Card className="!py-3">
      <View className="flex-row justify-between items-center gap-2">
        <View className="flex-1">
          <Text className="font-semibold text-slate-900" numberOfLines={2}>{line.memo ?? '(sem memo)'}</Text>
          <Text className="text-xs text-slate-500">{line.posted_on ? ymdToBr(line.posted_on) : '—'}</Text>
        </View>
        <Text className={`font-bold ${line.amount_cents != null ? (line.amount_cents > 0 ? 'text-emerald-600' : 'text-rose-600') : 'text-slate-900'}`}>
          {line.amount_cents != null ? formatBRL(line.amount_cents) : '—'}
        </Text>
      </View>
      <NfceSuggestionBox lineId={line.id} suggestions={suggestions} onLink={onLinkNfce} />
      <View className="mt-2">
        <Button label="Criar transação agora" variant="outline" onPress={() => onCreate(line.id)} outlineClass="bg-white border border-[#064E3B]" outlineTextClass="text-[#064E3B]" />
      </View>
    </Card>
  );
});

const AmbiguousCard = React.memo(function AmbiguousCard({ line, candidates, suggestions, onLinkNfce, onLinkCandidate, onCreate }: {
  line: LineRow;
  candidates: Candidate[];
  suggestions: Suggestion[];
  onLinkNfce: (lineId: string, txId: string) => void;
  onLinkCandidate: (lineId: string, txId: string) => void;
  onCreate: (lineId: string) => void;
}) {

  return (
    <Card className="!py-3 mb-1">
      <View className="flex-row justify-between items-center gap-2">
        <View className="flex-1">
          <Text className="font-semibold text-slate-900" numberOfLines={2}>{line.memo ?? '(sem memo)'}</Text>
          <Text className="text-xs text-slate-500">{line.posted_on ? ymdToBr(line.posted_on) : '—'}</Text>
        </View>
        <Text className={`font-bold ${line.amount_cents != null ? (line.amount_cents > 0 ? 'text-emerald-600' : 'text-rose-600') : 'text-slate-900'}`}>{line.amount_cents != null ? formatBRL(line.amount_cents) : '—'}</Text>
      </View>
      <Text className="text-xs font-semibold text-amber-700 mt-2">Lançamentos com o mesmo valor:</Text>
      {/* v42: selo de sugestão — esta linha parece uma NFC-e já lançada */}
      <NfceSuggestionBox lineId={line.id} suggestions={suggestions} onLink={onLinkNfce} />
      {candidates.length === 0 ? (
        <Text className="text-xs text-slate-500 mt-1">Nenhum candidato — crie um novo lançamento.</Text>
      ) : (
        candidates.map((c) => (
          <View key={c.id} className="flex-row justify-between items-center py-1.5 border-b border-slate-100 last:border-0">
            <View className="flex-1">
              <Text className="text-sm text-slate-800" numberOfLines={1}>{c.description}</Text>
              <Text className="text-xs text-slate-500">{ymdToBr(c.occurred_on)} · {formatBRL(c.amount_cents)}</Text>
            </View>
            <Text
              className="text-xs font-bold text-emerald-700 bg-emerald-50 rounded-lg px-2.5 py-1.5"
              onPress={() => onLinkCandidate(line.id, c.id)}
            >
              Vincular
            </Text>
          </View>
        ))
      )}
      <View className="mt-2">
        <Button
          label="Criar novo lançamento desta linha"
          variant="outline"
          outlineClass="bg-white border border-[#064E3B]"
          outlineTextClass="text-[#064E3B]"
          onPress={() => onCreate(line.id)}
        />
      </View>
    </Card>
  );
});

/**
 * v42 — SELO DE SUGESTÃO DE NFC-e: procura uma NFC-e já lançada com o mesmo
 * valor (data ±5 dias, qualquer conta). Achou? Mostra "🧾 parece NFC-e …"
 * com o botão de vinculação em 1 toque. Nada duplica: a linha OFX passa a
 * apontar para o lançamento que já existia.
 */
const NfceSuggestionBox = React.memo(function NfceSuggestionBox({ lineId, suggestions: sugg, onLink }: {
  lineId: string;
  suggestions: Suggestion[];
  onLink: (lineId: string, transactionId: string) => void;
}) {
  if (sugg.length === 0) return null;
  return (
    <View className="mt-2 bg-sky-50 rounded-lg p-2 gap-1">
      <Text className="text-xs font-semibold text-sky-800">🧾 Parece uma NFC-e já lançada</Text>
      {sugg.map((s) => (
        <View key={s.id} className="flex-row justify-between items-center gap-2">
          <View className="flex-1">
            <Text className="text-sm text-slate-800" numberOfLines={1}>
              {s.store_name ?? s.description} · {ymdToBr(s.occurred_on)} · {formatBRL(s.amount_cents)}
            </Text>
            {s.account_name ? (
              <Text className="text-xs text-slate-500" numberOfLines={1}>
                lançada em: {s.account_name} — ao vincular, o lançamento vai para a conta do extrato
              </Text>
            ) : null}
          </View>
          <Text
            className="text-xs font-bold text-emerald-700 bg-emerald-50 rounded-lg px-2.5 py-1.5"
            onPress={() => onLink(lineId, s.id)}
          >
            Vincular à NFC-e
          </Text>
        </View>
      ))}
    </View>
  );
});
