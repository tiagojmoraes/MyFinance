/**
 * Carteira de bancos (2026-12-24, prints aprovados por Tiago): o banco da
 * conta (corrente/poupança) e o banco emissor do cartão aparecem numa faixa
 * na cor da marca com o LOGO ORIGINAL (assets/banks/*.png, renderizados dos
 * SVGs oficiais) numa plaquinha branca. "Trocar" abre a carteira: grade só
 * com os logos, sem nome repetido embaixo (o símbolo já diz o banco) —
 * Banco do Brasil no amarelo da marca. "Outro banco" continua, sem logo.
 * Peça única para conta e cartão, sem divergir.
 */
import React from 'react';
import { View, Text, Pressable, Modal, Image } from 'react-native';
import { bankByCode } from '../lib/banks';

const LOGOS: Record<string, ReturnType<typeof require>> = {
  '077': require('../../assets/banks/inter.png'),
  '341': require('../../assets/banks/itau.png'),
  '260': require('../../assets/banks/nubank.png'),
  '104': require('../../assets/banks/caixa.png'),
  '237': require('../../assets/banks/bradesco.png'),
  '001': require('../../assets/banks/bb.png'),
};

/** Bancos da carteira, na ordem do print aprovado. */
export const WALLET_BANK_CODES = ['077', '341', '260', '104', '237', '001', '000'] as const;

/** Logo original do banco (plaquinha branca opcional). Sem logo = iniciais. */
export function BankLogo({ code, width = 92, plaque = true }: { code: string | null; width?: number; plaque?: boolean }) {
  const logo = code ? LOGOS[code] : undefined;
  const bank = bankByCode(code);
  const inner = logo ? (
    <Image source={logo} style={{ width, height: width * 0.42 }} resizeMode="contain" />
  ) : (
    <Text className="font-bold text-slate-600" style={{ fontSize: Math.max(13, width * 0.2) }}>
      {bank?.short ?? '••'}
    </Text>
  );
  if (!plaque) return inner;
  return (
    <View className="bg-white rounded-xl px-2.5 py-1.5 items-center justify-center" style={{ minWidth: width + 20, minHeight: width * 0.42 + 12 }}>
      {inner}
    </View>
  );
}

/**
 * Faixa do banco: cor da marca, logo original à esquerda, título/subtítulo
 * no meio e "Trocar ›" à direita (abre a carteira). Sem banco escolhido,
 * faixa neutra convidando a escolher.
 */
export function BankBand({ code, title, subtitle, onPress }: {
  code: string | null;
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  const bank = bankByCode(code);
  const bg = bank && code !== '000' ? bank.color : '#64748B';
  const dark = code === '001'; // BB amarelo: texto azul da marca
  const fg = dark ? '#003399' : '#ffffff';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Banco: ${bank?.name ?? 'nenhum'}. Trocar`}
      style={({ pressed }) => ({ backgroundColor: bg, opacity: pressed ? 0.85 : 1 })}
      className="rounded-2xl px-3 py-3 flex-row items-center gap-3"
    >
      <BankLogo code={code} />
      <View className="flex-1">
        <Text className="font-bold text-base leading-5" style={{ color: fg }}>{title}</Text>
        <Text className="text-xs leading-4" style={{ color: fg, opacity: 0.9 }}>{subtitle}</Text>
      </View>
      <View className="bg-white rounded-full px-3 py-1.5">
        <Text className="text-xs font-bold text-slate-700">Trocar ›</Text>
      </View>
    </Pressable>
  );
}

/** Carteira aberta: grade só com os logos originais, selecionado com ✓. */
export function BankWalletModal({ visible, selectedCode, onSelect, onClose }: {
  visible: boolean;
  selectedCode: string | null;
  onSelect: (code: string) => void;
  onClose: () => void;
}) {
  if (!visible) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable className="flex-1 bg-black/40 justify-end" onPress={onClose}>
        <Pressable className="bg-white rounded-3xl px-4 pt-4 pb-8 mb-[88px]" onPress={() => {}}>
          <Text className="text-lg font-bold text-slate-900 mb-3">Escolher o banco</Text>
          <View className="flex-row flex-wrap gap-2">
            {WALLET_BANK_CODES.map((code) => {
              const bank = bankByCode(code)!;
              const active = code === selectedCode;
              const isBB = code === '001';
              return (
                <Pressable
                  key={code}
                  onPress={() => { onSelect(code); onClose(); }}
                  accessibilityRole="button"
                  accessibilityLabel={bank.name}
                  style={({ pressed }) => ({
                    opacity: pressed ? 0.7 : 1,
                    backgroundColor: isBB ? '#FFEF00' : '#ffffff',
                    borderColor: active ? '#064E3B' : '#e2e8f0',
                    borderWidth: active ? 2.5 : 1,
                  })}
                  className="rounded-2xl items-center justify-center px-2 py-3"
                >
                  <View style={{ width: 132, height: 56 }} className="items-center justify-center">
                    {code === '000' ? (
                      <Text className="font-bold text-slate-500 text-base">Outro banco</Text>
                    ) : (
                      <BankLogo code={code} width={104} plaque={false} />
                    )}
                  </View>
                  {active ? (
                    <View className="absolute top-1.5 right-1.5 bg-[#064E3B] rounded-full w-5 h-5 items-center justify-center">
                      <Text className="text-white text-[11px] font-bold leading-3">✓</Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          <Pressable
            onPress={onClose}
            style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}
            className="rounded-xl px-4 py-3 min-h-[48px] items-center justify-center bg-slate-100 mt-3"
            accessibilityRole="button"
            accessibilityLabel="Fechar carteira de bancos"
          >
            <Text className="text-base font-semibold text-slate-700">Fechar</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
