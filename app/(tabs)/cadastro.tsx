/** Tela Cadastro — painel vivo (elaborada 1 aprovada por Tiago em
 *  2026-12-24): cada card mostra uma prévia real do conteúdo, no padrão
 *  dos Ajustes (card branco, borda areia, areia só no quadradinho do
 *  ícone de linha e na pílula da quantidade), sem flechinha.
 *  Volume robusto (dúvida dele: 7 contas, 10 cartões): a prévia é
 *  limitada a 3 e o resto vira resumo (+4/+7) — o card NÃO cresce com
 *  o volume; a lista completa mora dentro, rolando, com arquivadas
 *  recolhidas. Uma consulta em lote por tabela, sem migração. */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router } from 'expo-router';
import { Screen } from '../../src/components/ui';
import { MaterialCommunityIcons } from '../../src/components/icons';
import { BankLogo, hasBankLogo } from '../../src/components/BankWallet';
import { bankByCode, bankByName } from '../../src/lib/banks';
import { formatBRL } from '../../src/lib/money';
import { useDataEffect } from '../../src/components/useDataEffect';

const AREIA_BG = '#F7ECD4';
const AREIA_FG = '#92600A';
const AREIA_BORDA = '#E7E0CF';

interface ContaPreview {
  name: string;
  type: string;
  bank_code: string | null;
  archived_at: string | null;
}
interface CartaoPreview {
  name: string;
  last_four_digits: string | null;
  closing_day: number;
  due_day: number;
  limit_cents: number | null;
  linked_account_id: string | null;
  bank_code: string | null;
  archived_at: string | null;
}
interface Painel {
  contas: ContaPreview[];
  cartoes: CartaoPreview[];
  catMains: number;
  catSubs: number;
  catIcons: string[];
  prodAtivos: number;
  prodInativos: number;
  prodPreview: Array<{ name: string; icon: string | null }>;
}

const TYPE_LABELS: Record<string, string> = {
  CHECKING: 'Corrente',
  SAVINGS: 'Poupança',
  CASH: 'Dinheiro',
};

function bankCodeOf(name: string, code: string | null): string | null {
  return code ?? bankByName(name)?.code ?? null;
}
function brandColor(code: string | null): string {
  const bank = bankByCode(code);
  return bank && code !== '000' ? bank.color : '#64748B';
}
function brandFg(code: string | null): string {
  return bankByCode(code)?.textColor ?? '#ffffff';
}

/** Cabeçalho do card no padrão dos Ajustes: ícone de linha em
 *  quadradinho areia, título/subtítulo e pílula da quantidade. */
function Head({ icon, title, subtitle, pill }: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  pill: string;
}) {
  return (
    <View className="flex-row items-center gap-[11px]">
      <View className="w-[42px] h-[42px] rounded-[13px] items-center justify-center" style={{ backgroundColor: AREIA_BG }}>
        {icon}
      </View>
      <View className="flex-1 min-w-0">
        <Text className="text-[15.5px] font-bold text-slate-900" numberOfLines={1}>{title}</Text>
        <Text className="text-[11.5px] font-semibold text-slate-500 mt-px" numberOfLines={1}>{subtitle}</Text>
      </View>
      <View className="rounded-full px-[9px] py-[5px]" style={{ backgroundColor: AREIA_BG }}>
        <Text className="text-[11px] font-extrabold" style={{ color: AREIA_FG }}>{pill}</Text>
      </View>
    </View>
  );
}

function PainelCard({ href, label, children }: {
  href: string;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={() => router.push(href as never)}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="mt-2.5 bg-white border rounded-[19px] px-[14px] py-[13px] active:opacity-70"
      style={{ borderColor: AREIA_BORDA }}
    >
      {children}
    </Pressable>
  );
}

/** Chip de conta na cor cheia do banco: logo original em branco + tipo.
 *  Sem logo, o nome da conta identifica (não repetir banco escrito). */
function ContaChip({ conta }: { conta: ContaPreview }) {
  const code = bankCodeOf(conta.name, conta.bank_code);
  const fg = brandFg(code);
  return (
    <View
      className="flex-1 min-w-0 flex-row items-center gap-2 rounded-xl px-2.5 py-2"
      style={{ backgroundColor: brandColor(code) }}
    >
      {hasBankLogo(code) ? (
        <BankLogo code={code} width={46} onBrand />
      ) : (
        <Text className="text-[11px] font-extrabold flex-shrink" style={{ color: fg }} numberOfLines={1}>
          {conta.name}
        </Text>
      )}
      <Text className="text-[10.5px] font-extrabold" style={{ color: fg, opacity: 0.92 }} numberOfLines={1}>
        {TYPE_LABELS[conta.type] ?? conta.type}
      </Text>
    </View>
  );
}

/** Mini-cartão na cor cheia do emissor: logo em branco e •• dígitos. */
function MiniCartao({ cartao, width }: { cartao: CartaoPreview; width: number }) {
  const code = bankCodeOf(cartao.name, cartao.bank_code);
  const fg = brandFg(code);
  return (
    <View
      className="rounded-[14px] px-3 py-[11px] overflow-hidden"
      style={{ width, height: 62, backgroundColor: brandColor(code) }}
    >
      <View
        className="absolute rounded-full"
        style={{
          width: 90, height: 90, right: -38, top: -48,
          borderWidth: 18, borderColor: 'rgba(255,255,255,0.13)',
        }}
      />
      {hasBankLogo(code) ? (
        <BankLogo code={code} width={62} onBrand />
      ) : (
        <Text className="text-[13px] font-extrabold" style={{ color: fg }} numberOfLines={1}>{cartao.name}</Text>
      )}
      <Text className="text-[13px] font-extrabold mt-[7px]" style={{ color: fg, letterSpacing: 1 }}>
        •• {cartao.last_four_digits ?? '••••'}
      </Text>
    </View>
  );
}

export default function CadastroScreen() {
  const [painel, setPainel] = React.useState<Painel | null>(null);

  useDataEffect(async (svc) => {
    const [contas, cartoes, cats, prods] = await Promise.all([
      svc.db.getAllAsync<ContaPreview>(
        `SELECT name, type, bank_code, archived_at FROM accounts
          ORDER BY archived_at IS NOT NULL,
                   CASE type WHEN 'CHECKING' THEN 0 WHEN 'SAVINGS' THEN 1 ELSE 2 END, name`
      ),
      svc.db.getAllAsync<CartaoPreview>(
        `SELECT name, last_four_digits, closing_day, due_day, limit_cents,
                linked_account_id, bank_code, archived_at
           FROM cards ORDER BY archived_at IS NOT NULL, name`
      ),
      svc.db.getAllAsync<{ parent_id: string | null; icon: string | null; archived_at: string | null }>(
        'SELECT parent_id, icon, archived_at FROM categories ORDER BY name'
      ),
      svc.db.getAllAsync<{ name: string; status: string | null; icon: string | null }>(
        `SELECT p.name, p.status, COALESCE(c.icon, par.icon) AS icon
           FROM products_catalog p
           LEFT JOIN categories c ON c.id = p.category_id
           LEFT JOIN categories par ON par.id = c.parent_id
          ORDER BY COALESCE(p.status, 'ATIVO') ASC, p.name`
      ),
    ]);
    const catAtivas = cats.filter((c) => !c.archived_at);
    const icons: string[] = [];
    for (const c of catAtivas) {
      if (!c.parent_id && c.icon && !icons.includes(c.icon)) icons.push(c.icon);
      if (icons.length >= 5) break;
    }
    setPainel({
      contas,
      cartoes,
      catMains: catAtivas.filter((c) => !c.parent_id).length,
      catSubs: catAtivas.filter((c) => !!c.parent_id).length,
      catIcons: icons,
      prodAtivos: prods.filter((p) => (p.status ?? 'ATIVO') !== 'INATIVO').length,
      prodInativos: prods.filter((p) => (p.status ?? 'ATIVO') === 'INATIVO').length,
      prodPreview: prods
        .filter((p) => (p.status ?? 'ATIVO') !== 'INATIVO')
        .slice(0, 2)
        .map((p) => ({ name: p.name.split('•')[0].trim(), icon: p.icon })),
    });
  }, [], 'cadastro', 0);

  const contasAtivas = painel?.contas.filter((c) => !c.archived_at) ?? [];
  const contasArquivadas = (painel?.contas.length ?? 0) - contasAtivas.length;
  const cartoesAtivos = painel?.cartoes.filter((c) => !c.archived_at) ?? [];
  const cartoesArquivados = (painel?.cartoes.length ?? 0) - cartoesAtivos.length;
  const primeiroCartao = cartoesAtivos[0];

  const hero = (
    <View>
      <Text className="text-2xl font-bold text-white">Cadastro</Text>
      <Text className="text-sm text-white/70 mt-0.5">A base do seu dinheiro, num lugar só</Text>
    </View>
  );

  return (
    <Screen hero={hero}>
      <PainelCard href="/contas" label="Contas">
        <Head
          icon={<MaterialCommunityIcons name="bank" size={22} color={AREIA_FG} />}
          title="Contas"
          subtitle="Corrente e poupança"
          pill={`${contasAtivas.length} ${contasAtivas.length === 1 ? 'ativa' : 'ativas'}`}
        />
        <View className="flex-row items-center gap-2 mt-[11px]">
          {contasAtivas.slice(0, 3).map((conta, i) => (
            <ContaChip key={`${conta.name}-${i}`} conta={conta} />
          ))}
          {contasAtivas.length > 3 ? (
            <View
              className="rounded-xl px-2.5 py-2 items-center justify-center"
              style={{ backgroundColor: AREIA_BG, borderWidth: 1, borderStyle: 'dashed', borderColor: '#D8BE8A', minWidth: 44 }}
            >
              <Text className="text-[12px] font-extrabold" style={{ color: AREIA_FG }}>
                +{contasAtivas.length - 3}
              </Text>
            </View>
          ) : contasArquivadas > 0 ? (
            <Text className="text-[11px] font-bold text-slate-400">
              {contasArquivadas} {contasArquivadas === 1 ? 'arquivada' : 'arquivadas'}
            </Text>
          ) : contasAtivas.length === 0 ? (
            <Text className="text-[11px] font-bold text-slate-400">Nenhuma conta ativa</Text>
          ) : null}
        </View>
      </PainelCard>

      <PainelCard href="/cartoes" label="Cartões de Crédito">
        <Head
          icon={<MaterialCommunityIcons name="credit-card-outline" size={22} color={AREIA_FG} />}
          title="Cartões de Crédito"
          subtitle="Emissor, fechamento e limite"
          pill={`${cartoesAtivos.length} ${cartoesAtivos.length === 1 ? 'ativo' : 'ativos'}`}
        />
        <View className="flex-row items-center gap-3 mt-[11px]">
          {cartoesAtivos.length === 0 ? (
            <Text className="text-[11px] font-bold text-slate-400">Nenhum cartão ativo</Text>
          ) : cartoesAtivos.length === 1 && primeiroCartao ? (
            <>
              <MiniCartao cartao={primeiroCartao} width={154} />
              <View className="flex-1 min-w-0 gap-[3px]">
                <Text className="text-[11.5px] font-semibold text-slate-500">
                  Fecha dia <Text className="font-extrabold text-slate-900">{primeiroCartao.closing_day}</Text>
                  {' · vence dia '}
                  <Text className="font-extrabold text-slate-900">{primeiroCartao.due_day}</Text>
                </Text>
                {primeiroCartao.limit_cents != null ? (
                  <Text className="text-[11.5px] font-semibold text-slate-500">
                    Limite <Text className="font-extrabold text-slate-900">{formatBRL(primeiroCartao.limit_cents)}</Text>
                  </Text>
                ) : null}
                <Text className="text-[11.5px] font-semibold text-slate-500">
                  {primeiroCartao.linked_account_id ? 'Paga pela conta corrente' : 'Conta de pagamento não definida'}
                </Text>
              </View>
            </>
          ) : (
            <>
              <View style={{ width: 178, height: 62 }}>
                {cartoesAtivos.slice(0, 3).map((cartao, i) => (
                  <View key={`${cartao.name}-${i}`} className="absolute" style={{ left: i * 30, top: 0, zIndex: 3 - i }}>
                    <MiniCartao cartao={cartao} width={118} />
                  </View>
                ))}
                {cartoesAtivos.length > 3 ? (
                  <View
                    className="absolute rounded-full px-2 py-[3px]"
                    style={{ right: 0, bottom: -4, zIndex: 4, backgroundColor: '#92600A' }}
                  >
                    <Text className="text-[11px] font-extrabold text-white">+{cartoesAtivos.length - 3}</Text>
                  </View>
                ) : null}
              </View>
              <View className="flex-1 min-w-0 gap-[3px]">
                <Text className="text-[11.5px] font-semibold text-slate-500">
                  Prévia de <Text className="font-extrabold text-slate-900">{Math.min(3, cartoesAtivos.length)}</Text>
                </Text>
                <Text className="text-[11.5px] font-semibold text-slate-500">
                  {cartoesAtivos.length > 3 ? (
                    <>Os outros <Text className="font-extrabold text-slate-900">{cartoesAtivos.length - 3}</Text> dentro</>
                  ) : (
                    'Todos na prévia'
                  )}
                </Text>
                {cartoesArquivados > 0 ? (
                  <Text className="text-[11.5px] font-semibold text-slate-500">Arquivados recolhidos</Text>
                ) : null}
              </View>
            </>
          )}
        </View>
      </PainelCard>

      <PainelCard href="/categorias" label="Categorias">
        <Head
          icon={<MaterialCommunityIcons name="tag-outline" size={22} color={AREIA_FG} />}
          title="Categorias"
          subtitle="Débito e crédito, com pictograma"
          pill={`${(painel?.catMains ?? 0) + (painel?.catSubs ?? 0)}`}
        />
        <View className="flex-row items-center gap-2 mt-[11px]">
          <View className="flex-row gap-[7px]">
            {(painel?.catIcons ?? []).map((icon) => (
              <View key={icon} className="w-[38px] h-[38px] rounded-xl bg-emerald-50 items-center justify-center">
                <Text className="text-[20px]">{icon}</Text>
              </View>
            ))}
          </View>
          <View className="flex-1 min-w-0 gap-[3px]">
            <Text className="text-[11.5px] font-semibold text-slate-500">
              <Text className="font-extrabold text-slate-900">{painel?.catMains ?? 0}</Text> categorias
            </Text>
            <Text className="text-[11.5px] font-semibold text-slate-500">
              <Text className="font-extrabold text-slate-900">{painel?.catSubs ?? 0}</Text> subcategorias
            </Text>
          </View>
        </View>
      </PainelCard>

      <PainelCard href="/produtos" label="Catálogo de Produtos">
        <Head
          icon={<MaterialCommunityIcons name="basket-outline" size={22} color={AREIA_FG} />}
          title="Catálogo de Produtos"
          subtitle="Produtos vindos das NFC-e"
          pill={`${painel?.prodAtivos ?? 0} ${(painel?.prodAtivos ?? 0) === 1 ? 'ativo' : 'ativos'}`}
        />
        <View className="flex-row items-center gap-2 mt-[11px] overflow-hidden">
          {(painel?.prodPreview ?? []).map((prod, i) => (
            <View
              key={`${prod.name}-${i}`}
              className="flex-row items-center gap-1.5 rounded-full px-[9px] py-1.5 bg-slate-50 border border-slate-200"
              style={{ maxWidth: '46%' }}
            >
              {prod.icon ? <Text className="text-[12px]">{prod.icon}</Text> : null}
              <Text className="text-[11px] font-bold text-slate-600 flex-shrink" numberOfLines={1}>{prod.name}</Text>
            </View>
          ))}
          {(painel?.prodInativos ?? 0) > 0 ? (
            <Text className="text-[11px] font-bold text-slate-400">
              {painel?.prodInativos} {(painel?.prodInativos ?? 0) === 1 ? 'inativo' : 'inativos'}
            </Text>
          ) : (painel?.prodPreview.length ?? 0) === 0 ? (
            <Text className="text-[11px] font-bold text-slate-400">Nenhum produto ainda</Text>
          ) : null}
        </View>
      </PainelCard>
    </Screen>
  );
}
