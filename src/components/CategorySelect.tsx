/**
 * CategorySelect / SubcategorySelect — seletores de categoria PADRONIZADOS.
 *
 * Desenho aprovado em 2026-12-23 (prints modelo 1 + grade):
 *  - CATEGORIA em LISTA: folha por baixo, busca em pílula cinza-azulada,
 *    "Sem categoria" em bege tracejado (exceção/opcional) e card branco
 *    com ícone em círculo verde-suave, divisória fina e círculo de
 *    escolha à direita (check verde-escuro no selecionado).
 *  - SUBCATEGORIA em GRADE de duas colunas: mesma folha, mãe e contagem
 *    no subtítulo, "Sem subcategoria" bege e cartões com ícone em
 *    círculo; selecionada vira cartão verde-escuro inteiro com check.
 *  - Onde a escolha é hierárquica (pai ou sub no mesmo campo — linha do
 *    consolidado, plano, revisão), a lista mostra o pai e as subs
 *    recuadas embaixo dele, sem perder nenhuma opção de hoje.
 *
 * REGRA DE DADOS: o campo traz, dinamicamente, as categorias cadastradas
 * para o tipo de operação (DEBIT/CREDIT/ANY — critério em
 * src/lib/categories.ts). Mesmo pictograma em todas as telas.
 */

import React from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { ICONS } from '../theme/icons';
import { categoryMatchesFilter } from '../lib/categories';

export interface CategoryOption {
  id: string;
  name: string;
  parent_id: string | null;
  icon: string | null;
  direction: string | null;
}

export type CategoryFilter = 'DEBIT' | 'CREDIT' | 'ANY';

const iconOf = (c: CategoryOption) => c.icon ?? ICONS.categorias;
const byName = (a: CategoryOption, b: CategoryOption) => a.name.localeCompare(b.name, 'pt-BR');
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * v67 (BUG 5) — o critério de direção vive em src/lib/categories.ts (puro,
 * testável sem React Native); aqui fica só o RE-EXPORT para as telas.
 */
export { categoryMatchesFilter } from '../lib/categories';

/** Folha só monta aberta (fechada, repintava a cada tecla do formulário);
 *  desmonta 200ms após fechar para preservar a saída. */
function useSheet() {
  const [open, setOpen] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const [openCount, setOpenCount] = React.useState(0);
  React.useEffect(() => {
    if (open) { setMounted(true); return; }
    const t = setTimeout(() => setMounted(false), 200);
    return () => clearTimeout(t);
  }, [open]);
  const openSheet = React.useCallback(() => {
    setOpenCount((n) => n + 1);
    setOpen(true);
  }, []);
  const closeSheet = React.useCallback(() => setOpen(false), []);
  return { open, mounted, openCount, openSheet, closeSheet };
}

function SearchGlyph() {
  return (
    <View className="w-[18px] h-[18px]">
      <View className="absolute left-0 top-0 w-[13px] h-[13px] rounded-full border-2 border-slate-500" />
      <View
        className="absolute right-0 bottom-[2px] w-[7px] h-[2.5px] rounded-full bg-slate-500"
        style={{ transform: [{ rotate: '45deg' }] }}
      />
    </View>
  );
}

function FieldTrigger({ label, display, muted, error, onPress }: {
  label: string;
  display: string;
  muted?: boolean;
  error?: string | null;
  onPress: () => void;
}) {
  return (
    <View className="gap-1">
      <Text className="text-sm font-medium text-slate-600">{label}</Text>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${display}`}
        className={`bg-white border rounded-xl px-3 py-2.5 flex-row items-center justify-between ${error ? 'border-rose-500' : 'border-slate-200'}`}
      >
        <Text className={`text-base flex-1 ${muted ? 'text-slate-600' : 'text-slate-900'}`} numberOfLines={1}>
          {display}
        </Text>
        <Text className="text-slate-400 text-lg">›</Text>
      </Pressable>
      {error ? <Text className="text-xs text-rose-600 font-medium">{error}</Text> : null}
    </View>
  );
}

function SheetShell({ open, title, subtitle, onClose, children }: {
  open: boolean;
  title: string;
  subtitle?: string | null;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-black/40 justify-end" onPress={onClose}>
        <Pressable
          onPress={() => {}}
          // Sobe acima do rodapé (mesma folga da folha de conta).
          className="bg-[#f8fafc] rounded-[28px] pt-2.5 pb-5 mb-[88px] mx-2"
          style={{
            maxHeight: '88%',
            shadowColor: '#0f172a', shadowOpacity: 0.25, shadowRadius: 18,
            shadowOffset: { width: 0, height: -8 }, elevation: 12,
          }}
        >
          <View className="w-11 h-[5px] rounded-full bg-slate-300 self-center mb-3.5" />
          <View className="px-[18px] flex-row items-start justify-between gap-3">
            <View className="flex-1">
              <Text className="text-[21px] font-bold text-slate-900">{title}</Text>
              {subtitle ? (
                <Text className="text-[12.5px] font-semibold text-slate-500 mt-0.5">{subtitle}</Text>
              ) : null}
            </View>
            <Pressable
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={`Fechar ${title.toLowerCase()}`}
              className="w-9 h-9 rounded-full bg-[#e8eef3] items-center justify-center"
            >
              <Text className="text-base font-extrabold text-slate-600">{ICONS.fechar}</Text>
            </Pressable>
          </View>
          {children}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function SearchPill({ query, onChangeQuery, placeholder }: {
  query: string;
  onChangeQuery: (q: string) => void;
  placeholder: string;
}) {
  return (
    <View className="mx-[18px] mt-3.5 h-[50px] flex-row items-center gap-2.5 bg-[#e8eef3] border border-[#dbe4ec] rounded-full px-4">
      <SearchGlyph />
      <TextInput
        className="flex-1 text-base text-slate-900 py-0"
        value={query}
        onChangeText={onChangeQuery}
        placeholder={placeholder}
        placeholderTextColor="#94a3b8"
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel={placeholder.replace('...', '')}
      />
      {query ? (
        <Pressable
          onPress={() => onChangeQuery('')}
          accessibilityRole="button"
          accessibilityLabel="Limpar busca"
          hitSlop={8}
          className="w-6 h-6 rounded-full bg-[#dbe4ec] items-center justify-center"
        >
          <Text className="text-[11px] font-extrabold text-slate-600">{ICONS.fechar}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** "Sem categoria/subcategoria" — bege tracejado, cor de exceção. */
function EmptyRow({ label, active, onPick }: {
  label: string;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <Pressable
      onPress={onPick}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="mx-[18px] mt-3 h-[52px] bg-[#fdf3df] border border-dashed border-[#ecd9ae] rounded-2xl px-4 flex-row items-center justify-between"
    >
      <Text className="text-[15px] font-bold text-[#92400e]">{label}</Text>
      {active ? (
        <View className="w-[26px] h-[26px] rounded-full bg-[#d97706] items-center justify-center">
          <Text className="text-white text-sm font-black leading-4">{ICONS.check}</Text>
        </View>
      ) : (
        <Text className="text-[13px] font-bold text-[#b45309]">opcional</Text>
      )}
    </Pressable>
  );
}

const RadioCheck = React.memo(function RadioCheck({ active }: { active: boolean }) {
  return (
    <View
      className={`w-[28px] h-[28px] rounded-full items-center justify-center ${active ? 'bg-[#053f31]' : 'border-2 border-slate-300'}`}
    >
      {active ? <Text className="text-white text-sm font-black leading-4">{ICONS.check}</Text> : null}
    </View>
  );
});

interface CategoryRow {
  cat: CategoryOption;
  sub: boolean;
}

export function CategorySelect({ label, categories, value, onChange, filter, allowEmpty, emptyLabel, onlyParents, error }: {
  label: string;
  /** Lista completa de categorias (carregada do banco — nunca estática). */
  categories: CategoryOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  /** Direção da operação: DEBIT (despesa), CREDIT (receita) ou ANY (todas). */
  filter: CategoryFilter;
  allowEmpty?: boolean;
  emptyLabel?: string;
  /** Mostra SÓ categorias pai (a subcategoria é campo próprio, em grade). */
  onlyParents?: boolean;
  /** Marca o campo com erro (borda vermelha + mensagem embaixo). */
  error?: string | null;
}) {
  const { open, mounted, openCount, openSheet, closeSheet } = useSheet();
  const [query, setQuery] = React.useState('');

  const rows = React.useMemo<CategoryRow[]>(() => {
    const matches = (c: CategoryOption) => categoryMatchesFilter(c, filter);
    const parents = categories.filter((c) => !c.parent_id && matches(c)).sort(byName);
    const out: CategoryRow[] = [];
    for (const p of parents) {
      out.push({ cat: p, sub: false });
      if (!onlyParents) {
        for (const s of categories.filter((c) => c.parent_id === p.id && matches(c)).sort(byName)) {
          out.push({ cat: s, sub: true });
        }
      }
    }
    return out;
  }, [categories, filter, onlyParents]);

  const filtered = React.useMemo(() => {
    const q = norm(query.trim());
    if (!q) return rows;
    // Pai entra se ele ou alguma sub dele casa; sub entra se ela ou o
    // pai casa — o contexto (pai em cima) nunca some na busca.
    const parentHit = new Set<string>();
    const subHit = new Set<string>();
    for (const r of rows) {
      if (!norm(r.cat.name).includes(q)) continue;
      if (r.sub && r.cat.parent_id) subHit.add(r.cat.parent_id);
      else parentHit.add(r.cat.id);
    }
    return rows.filter((r) =>
      r.sub
        ? norm(r.cat.name).includes(q) || (r.cat.parent_id != null && parentHit.has(r.cat.parent_id))
        : parentHit.has(r.cat.id) || subHit.has(r.cat.id)
    );
  }, [rows, query]);

  const selected = React.useMemo(
    () => categories.find((c) => c.id === value) ?? null,
    [categories, value]
  );
  const selectedParent = selected?.parent_id
    ? categories.find((c) => c.id === selected.parent_id) ?? null
    : null;
  const emptyText = emptyLabel ?? 'Sem categoria';
  const display = selected
    ? `${iconOf(selected)} ${selectedParent ? `${selectedParent.name} › ` : ''}${selected.name}`
    : allowEmpty
      ? emptyText
      : 'Selecione...';

  // Abre já rolada até a selecionada (não nasce escondida embaixo).
  const initialOffset = React.useMemo(() => {
    let y = 0;
    for (const r of rows) {
      if (r.cat.id === value) return Math.max(0, y - 130);
      y += r.sub ? 53 : 65;
    }
    return 0;
  }, [rows, value]);

  const pick = React.useCallback((id: string | null) => {
    onChange(id);
    closeSheet();
  }, [onChange, closeSheet]);

  return (
    <>
      <FieldTrigger
        label={label}
        display={display}
        muted={!selected}
        error={error}
        onPress={() => { setQuery(''); openSheet(); }}
      />
      {mounted ? (
        <SheetShell
          open={open}
          title={label.replace(' (opcional)', '')}
          onClose={closeSheet}
        >
          <SearchPill query={query} onChangeQuery={setQuery} placeholder="Buscar categoria..." />
          {allowEmpty && !query.trim() ? (
            <EmptyRow label={emptyText} active={value == null} onPick={() => pick(null)} />
          ) : null}
          <View className="mx-[18px] mt-3 bg-white border border-slate-200 rounded-[20px] px-3.5 py-1.5" style={{ flexShrink: 1 }}>
            <ScrollView
              key={openCount}
              showsVerticalScrollIndicator={false}
              style={{ flexShrink: 1 }}
              contentOffset={{ x: 0, y: initialOffset }}
            >
              {filtered.map((r, i) => {
                const active = r.cat.id === value;
                return (
                  <Pressable
                    key={r.cat.id}
                    onPress={() => pick(r.cat.id)}
                    accessibilityRole="button"
                    accessibilityLabel={r.cat.name}
                    className={`flex-row items-center gap-3 px-0.5 ${r.sub ? 'py-2 ml-10' : 'py-2.5'} ${i < filtered.length - 1 ? 'border-b border-[#edf1f5]' : ''}`}
                  >
                    <View
                      className={`${r.sub ? 'w-9 h-9' : 'w-11 h-11'} rounded-full bg-[#e7f3ec] items-center justify-center`}
                    >
                      <Text className={r.sub ? 'text-base' : 'text-[19px]'}>{iconOf(r.cat)}</Text>
                    </View>
                    <Text
                      className={`flex-1 ${r.sub ? 'text-[15px]' : 'text-base'} ${active ? 'font-bold text-[#053f31]' : 'font-semibold text-slate-900'}`}
                      numberOfLines={1}
                    >
                      {r.cat.name}
                    </Text>
                    <RadioCheck active={active} />
                  </Pressable>
                );
              })}
              {filtered.length === 0 ? (
                <Text className="text-sm text-center text-slate-500 py-8">
                  {query.trim() ? `Nada encontrado para "${query.trim()}".` : 'Nenhuma categoria cadastrada.'}
                </Text>
              ) : null}
            </ScrollView>
          </View>
        </SheetShell>
      ) : null}
    </>
  );
}

export function SubcategorySelect({ label, parent, items, value, onChange, emptyLabel }: {
  label: string;
  /** Categoria mãe (nome/ícone do subtítulo); null esconde o subtítulo. */
  parent: CategoryOption | null;
  /** Subcategorias da mãe, já filtradas pela direção na tela. */
  items: CategoryOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  emptyLabel?: string;
}) {
  const { open, mounted, openCount, openSheet, closeSheet } = useSheet();
  const [query, setQuery] = React.useState('');
  const { width } = useWindowDimensions();
  // Folha mx-2, respiro 18 de cada lado, vão de 10 entre os cartões.
  const tileW = (width - 16 - 36 - 10) / 2;

  const sorted = React.useMemo(() => [...items].sort(byName), [items]);
  const filtered = React.useMemo(() => {
    const q = norm(query.trim());
    return q ? sorted.filter((c) => norm(c.name).includes(q)) : sorted;
  }, [sorted, query]);

  const selected = sorted.find((c) => c.id === value) ?? null;
  const emptyText = emptyLabel ?? 'Sem subcategoria';
  const display = selected ? `${iconOf(selected)} ${selected.name}` : emptyText;

  // Abre já rolada até a selecionada (grade longa não a esconde).
  const initialOffset = React.useMemo(() => {
    const idx = sorted.findIndex((c) => c.id === value);
    return idx < 0 ? 0 : Math.max(0, Math.floor(idx / 2) * 68 - 136);
  }, [sorted, value]);

  const pick = React.useCallback((id: string | null) => {
    onChange(id);
    closeSheet();
  }, [onChange, closeSheet]);

  return (
    <>
      <FieldTrigger
        label={label}
        display={display}
        muted={!selected}
        onPress={() => { setQuery(''); openSheet(); }}
      />
      {mounted ? (
        <SheetShell
          open={open}
          title="Subcategoria"
          subtitle={parent
            ? `${iconOf(parent)} ${parent.name} · ${sorted.length} subcategoria${sorted.length === 1 ? '' : 's'}`
            : null}
          onClose={closeSheet}
        >
          <SearchPill query={query} onChangeQuery={setQuery} placeholder="Buscar subcategoria..." />
          {!query.trim() ? (
            <EmptyRow label={emptyText} active={value == null} onPick={() => pick(null)} />
          ) : null}
          <ScrollView
            key={openCount}
            showsVerticalScrollIndicator={false}
            style={{ flexShrink: 1 }}
            contentContainerStyle={{ paddingHorizontal: 18, paddingTop: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}
            contentOffset={{ x: 0, y: initialOffset }}
          >
            {filtered.map((c) => {
              const active = c.id === value;
              return (
                <Pressable
                  key={c.id}
                  onPress={() => pick(c.id)}
                  accessibilityRole="button"
                  accessibilityLabel={c.name}
                  className={`relative overflow-hidden rounded-2xl border min-h-[58px] px-3 py-2.5 flex-row items-center gap-2.5 ${active ? 'border-[#053f31]' : 'bg-white border-slate-200'}`}
                  style={{ width: tileW }}
                >
                  {active ? (
                    <LinearGradient
                      colors={['#0a6b4f', '#053f31']}
                      start={{ x: 0, y: 0 }}
                      end={{ x: 0, y: 1 }}
                      style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}
                    />
                  ) : null}
                  <View
                    className="w-9 h-9 rounded-full items-center justify-center"
                    style={{ backgroundColor: active ? 'rgba(255,255,255,0.18)' : '#e7f3ec' }}
                  >
                    <Text className="text-base">{iconOf(c)}</Text>
                  </View>
                  <Text
                    className={`flex-1 text-[15px] leading-[19px] ${active ? 'font-bold text-white' : 'font-semibold text-slate-900'}`}
                    numberOfLines={2}
                  >
                    {c.name}
                  </Text>
                  {active ? (
                    <View className="absolute top-2 right-2 w-[18px] h-[18px] rounded-full bg-white items-center justify-center">
                      <Text className="text-[11px] font-black leading-3 text-[#053f31]">{ICONS.check}</Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
            {filtered.length === 0 ? (
              <Text className="text-sm text-center text-slate-500 py-8 w-full">
                Nada encontrado para "{query.trim()}".
              </Text>
            ) : null}
          </ScrollView>
        </SheetShell>
      ) : null}
    </>
  );
}
