/**
 * Carteira de bancos (2026-12-24, prints aprovados por Tiago): o banco da
 * conta (corrente/poupança) e o banco emissor do cartão aparecem com o
 * LOGO ORIGINAL (assets/banks/*.png, renderizados dos SVGs oficiais).
 * Listas e cadastros: plaquinha/faixa na COR CHEIA da marca, logo em
 * branco (BB amarelo com logo azul). Visão Geral: plaquinha estreita e
 * sutil, tom clarinho da marca com o logo na cor dele. "Trocar" abre a
 * carteira: grade só com os logos, sem nome repetido embaixo (o símbolo
 * já diz o banco). "Outro banco" continua, sem logo.
 * Peça única para conta e cartão, sem divergir.
 */
import { View, Text, Pressable, Modal, Image } from 'react-native';
import { bankByCode } from '../lib/banks';

const LOGOS: Record<string, ReturnType<typeof require>> = {
  '077': require('../../assets/banks/inter.png'),
  '341': require('../../assets/banks/itau.png'),
  '260': require('../../assets/banks/nubank.png'),
  '104': require('../../assets/banks/caixa.png'),
  '237': require('../../assets/banks/bradesco.png'),
  '001': require('../../assets/banks/bb.png'),
  '380': require('../../assets/banks/picpay.png'),
};

/** Bancos da carteira, na ordem do print aprovado. */
export const WALLET_BANK_CODES = ['077', '341', '260', '104', '237', '001', '380', '000'] as const;

/** Logo que já é o bloco da marca (Itaú: quadrado laranja com o nome
 *  branco dentro): tingir viraria um bloco branco, então vai o original
 *  sobre a cor cheia, que é a mesma cor do bloco. */
const LOGO_BLOCO = new Set(['341']);

/** Tem arquivo de logo original para este banco? */
export function hasBankLogo(code: string | null | undefined): boolean {
  return !!code && code in LOGOS;
}

/**
 * Logo original do banco. Plaquinha (padrão): cor cheia da marca com o
 * logo em branco — listas e cadastros. `soft`: plaquinha estreita em tom
 * clarinho da marca, logo na cor dele — linha expandida da Visão Geral.
 * Sem plaquinha: só o logo, na cor dele (carteira). Sem logo = iniciais.
 */
export function BankLogo({ code, width = 92, plaque = true, soft = false, onBrand = false }: {
  code: string | null;
  width?: number;
  plaque?: boolean;
  soft?: boolean;
  /** Só o logo em branco (azul no BB), para pôr sobre a cor cheia da
   *  marca já desenhada por quem chama — chip/mini-cartão do Cadastro. */
  onBrand?: boolean;
}) {
  const logo = code ? LOGOS[code] : undefined;
  const bank = bankByCode(code);
  const brand = bank && code !== '000' ? bank.color : '#64748B';
  // Sobre a cor cheia o logo vai em branco (tint = silhueta do original);
  // BB amarelo pede o azul da marca.
  const fgOnBrand = bank?.textColor ?? '#ffffff';
  const tinted = (plaque && !soft) || onBrand;
  const bloco = !!(code && LOGO_BLOCO.has(code));
  // Bloco quadrado (Itaú) na caixa larga dos wordmarks ficava miúdo no
  // meio da plaquinha: ele ocupa a altura da peça, na mesma cor dela.
  const blocoSize = soft ? 26 : plaque ? 40 : 46;
  const inner = logo ? (
    <Image
      source={logo}
      style={{
        width: bloco ? blocoSize : width,
        height: bloco ? blocoSize : soft ? 20 : width * 0.42,
        tintColor: tinted && !bloco ? fgOnBrand : undefined,
      }}
      resizeMode="contain"
    />
  ) : (
    <Text
      className="font-bold"
      style={{ fontSize: Math.max(13, width * 0.2), color: tinted ? fgOnBrand : '#475569' }}
    >
      {bank?.short ?? '••'}
    </Text>
  );
  if (!plaque || onBrand) return inner;
  if (soft) {
    return (
      <View
        className="rounded-[10px] px-[9px] items-center justify-center"
        style={{ width: width + 18, height: 30, backgroundColor: `${brand}14`, borderWidth: 1, borderColor: `${brand}59` }}
      >
        {inner}
      </View>
    );
  }
  return (
    <View
      className="rounded-[13px] px-2.5 items-center justify-center"
      style={{ minWidth: width + 20, height: Math.max(46, width * 0.42 + 14), backgroundColor: brand, borderWidth: 1.5, borderColor: brand }}
    >
      {inner}
    </View>
  );
}

/**
 * Faixa do banco: cor cheia da marca, logo original em branco à esquerda
 * (sem plaquinha por cima), título/subtítulo no meio e "Trocar ›" à
 * direita (abre a carteira). Sem banco escolhido, faixa neutra
 * convidando a escolher.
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
      // Cor de fundo em estilo comum, nunca na função do toque: com
      // className junto, a cor da função não chegava na tela e a faixa
      // ficava branca com logo/título brancos invisíveis (2026-12-24).
      style={{ backgroundColor: bg }}
      className="rounded-2xl px-4 py-3.5 flex-row items-center gap-3 active:opacity-85"
    >
      {hasBankLogo(code) ? (
        <Image
          source={LOGOS[code!]}
          style={{ width: 104, height: 34, tintColor: code && LOGO_BLOCO.has(code) ? undefined : fg }}
          resizeMode="contain"
        />
      ) : (
        <Text className="font-bold text-base" style={{ color: fg }}>{bank?.short ?? '••'}</Text>
      )}
      <View className="flex-1">
        <Text className="font-bold text-base leading-5" style={{ color: fg }}>{title}</Text>
        <Text className="text-xs leading-4" style={{ color: fg, opacity: 0.9 }}>{subtitle}</Text>
      </View>
      <Text className="text-sm font-extrabold" style={{ color: fg }}>Trocar ›</Text>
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
                  // Mesmo cuidado da faixa: cor/borda em estilo comum.
                  style={{
                    backgroundColor: isBB ? '#FFEF00' : '#ffffff',
                    borderColor: active ? '#064E3B' : '#e2e8f0',
                    borderWidth: active ? 2.5 : 1,
                  }}
                  className="rounded-2xl items-center justify-center px-2 py-3 active:opacity-70"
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
