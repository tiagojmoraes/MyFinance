/** Escolha de conta separada por tipo (aprovado 2026-12-23): folha por
 *  baixo, um tipo por página, arrastar para o lado troca de tipo; abas
 *  no trilho do scroller com a contagem. Mesma folha para Destino,
 *  De/Para, conta do grupo e cartão da linha — só mudam os grupos
 *  válidos naquela escolha. */
import React from 'react';
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { ICONS } from '../theme/icons';

export interface AccountGroup {
  key: string;
  label: string;
  icon: string;
  beige?: boolean;
  items: Array<{ id: string; label: string }>;
}

export function AccountSelect({ label, groups, selectedId, selectedLabel, onSelect }: {
  label: string;
  groups: AccountGroup[];
  selectedId: string | null;
  /** Texto do campo quando difere do nome puro (ex.: "Conta · Inter"). */
  selectedLabel?: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => {
    if (open) { setMounted(true); return; }
    const t = setTimeout(() => setMounted(false), 200);
    return () => clearTimeout(t);
  }, [open]);

  const pages = React.useMemo(() => groups.filter((g) => g.items.length > 0), [groups]);
  const selected = React.useMemo(() => {
    for (const g of pages) {
      const item = g.items.find((i) => i.id === selectedId);
      if (item) return item;
    }
    return null;
  }, [pages, selectedId]);

  const { width } = useWindowDimensions();
  const pageW = Math.min(316, width - 64);
  const step = pageW + 10;
  const pagerRef = React.useRef<ScrollViewInstance>(null);
  const [page, setPage] = React.useState(0);

  const openSheet = React.useCallback(() => {
    const idx = Math.max(0, pages.findIndex((g) => g.items.some((i) => i.id === selectedId)));
    setPage(idx);
    setOpen(true);
  }, [pages, selectedId]);
  // A página do selecionado já nasce centrada (sem animação de entrada):
  // só depois que a folha montou o pager existe para rolar.
  React.useEffect(() => {
    if (!open || !mounted) return;
    const idx = Math.max(0, pages.findIndex((g) => g.items.some((i) => i.id === selectedId)));
    pagerRef.current?.scrollTo({ x: idx * step, animated: false });
    // Só na abertura: trocar de página depois é do dedo/aba.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mounted]);

  const goPage = React.useCallback((idx: number) => {
    setPage(idx);
    pagerRef.current?.scrollTo({ x: idx * step, animated: true });
  }, [step]);

  const pick = React.useCallback((id: string) => { onSelect(id); setOpen(false); }, [onSelect]);

  return (
    <View className="gap-1">
      <Text className="text-sm font-medium text-slate-600">{label}</Text>
      <Pressable
        onPress={openSheet}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${selectedLabel ?? selected?.label ?? 'Selecione'}`}
        className="bg-white border border-slate-200 rounded-xl px-3 py-2.5 flex-row items-center justify-between"
      >
        <Text className={`text-base flex-1 ${selected ? 'text-slate-900' : 'text-slate-600'}`} numberOfLines={1}>
          {selectedLabel ?? selected?.label ?? 'Selecione...'}
        </Text>
        <Text className="text-slate-400 text-lg">›</Text>
      </Pressable>

      {mounted ? (
        <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
          <Pressable className="flex-1 bg-black/40 justify-end" onPress={() => setOpen(false)}>
            <Pressable
              onPress={() => {}}
              // Sobe acima do rodapé (mesma folga da folha do Select):
              // encostada embaixo, a primeira conta ficava cortada.
              className="bg-[#f8fafc] rounded-[28px] pt-2.5 pb-5 mb-[88px] mx-2"
              style={{ shadowColor: '#0f172a', shadowOpacity: 0.25, shadowRadius: 18, shadowOffset: { width: 0, height: -8 }, elevation: 12 }}
            >
              <View className="w-11 h-[5px] rounded-full bg-slate-300 self-center mb-3.5" />
              <View className="px-[18px] flex-row items-end justify-between gap-3">
                <View className="flex-1">
                  <Text className="text-[21px] font-bold text-slate-900">Escolher conta</Text>
                  <Text className="text-[12.5px] font-semibold text-slate-500 mt-0.5">
                    {pages.length > 1 ? 'Um tipo por página — arraste para o lado' : label}
                  </Text>
                </View>
                <Pressable
                  onPress={() => setOpen(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Fechar escolha de conta"
                  className="w-9 h-9 rounded-full bg-[#e8eef3] items-center justify-center"
                >
                  <Text className="text-base font-extrabold text-slate-600">{ICONS.fechar}</Text>
                </Pressable>
              </View>

              {pages.length > 1 ? (
                <View className="mx-3.5 mt-4 flex-row bg-[#e8eef3] border border-[#dbe4ec] rounded-full p-1 gap-0.5">
                  {pages.map((g, idx) => {
                    const active = idx === page;
                    return (
                      <Pressable
                        key={g.key}
                        onPress={() => goPage(idx)}
                        accessibilityRole="button"
                        accessibilityLabel={`${g.label}, ${g.items.length}`}
                        className={`flex-1 py-2.5 rounded-full flex-row items-center justify-center gap-1.5 ${active ? 'bg-white' : ''}`}
                        style={active ? { shadowColor: '#0f172a', shadowOpacity: 0.11, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 } : undefined}
                      >
                        <Text className={`text-[13px] ${active ? 'font-extrabold text-[#053f31]' : 'font-bold text-slate-500'}`} numberOfLines={1}>
                          {g.label}
                        </Text>
                        <Text className={`text-[11px] font-extrabold rounded-full px-[7px] py-px overflow-hidden ${active ? 'bg-[#e7f3ec] text-[#065f46]' : 'bg-[#dbe4ec] text-slate-500'}`}>
                          {g.items.length}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              {pages.length === 0 ? (
                <Text className="text-sm text-center text-slate-500 py-8">Nenhuma conta cadastrada.</Text>
              ) : (
                <ScrollView
                  ref={pagerRef}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  snapToInterval={step}
                  decelerationRate="fast"
                  contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 14, gap: 10 }}
                  onMomentumScrollEnd={(e) => {
                    const idx = Math.round(e.nativeEvent.contentOffset.x / step);
                    setPage(Math.max(0, Math.min(pages.length - 1, idx)));
                  }}
                >
                  {pages.map((g, idx) => (
                    <View
                      key={g.key}
                      style={{ width: pageW, opacity: idx === page ? 1 : 0.55 }}
                      className="bg-white border border-slate-200 rounded-[20px] px-3.5 py-1.5"
                    >
                      <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false} style={{ maxHeight: 330 }}>
                        {g.items.map((item, i) => {
                          const active = item.id === selectedId;
                          return (
                            <Pressable
                              key={item.id}
                              onPress={() => pick(item.id)}
                              accessibilityRole="button"
                              accessibilityLabel={item.label}
                              className={`flex-row items-center gap-3 py-[15px] px-0.5 ${i < g.items.length - 1 ? 'border-b border-[#edf1f5]' : ''}`}
                            >
                              <View className={`w-[38px] h-[38px] rounded-full items-center justify-center ${g.beige ? 'bg-[#f7ead2]' : 'bg-[#e7f3ec]'}`}>
                                <Text className="text-[17px]">{g.icon}</Text>
                              </View>
                              <Text className={`flex-1 text-base ${active ? 'font-bold text-[#053f31]' : 'font-semibold text-slate-900'}`} numberOfLines={1}>
                                {item.label}
                              </Text>
                              <View
                                className={`w-[26px] h-[26px] rounded-full items-center justify-center ${active ? 'bg-[#053f31]' : 'border-2 border-slate-300'}`}
                              >
                                {active ? <Text className="text-white text-sm font-black leading-4">{ICONS.check}</Text> : null}
                              </View>
                            </Pressable>
                          );
                        })}
                      </ScrollView>
                    </View>
                  ))}
                </ScrollView>
              )}
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}
    </View>
  );
}
