/** Tela Cadastro — painel vivo (elaborada 1 aprovada por Tiago em
 *  2026-12-24): cada card mostra uma prévia real do conteúdo, no padrão
 *  dos Ajustes (card branco, borda areia, areia só no quadradinho do
 *  ícone de linha e na pílula da quantidade), sem flechinha.
 *  Correção dele em 2026-12-24: Contas e Cartões NÃO individualizam
 *  (nada de logo/nome/dígitos/limite de um item) — só quantidade e
 *  informação genérica agregada. A lista completa mora dentro.
 *  Uma consulta em lote por tabela, sem migração. */

import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { router } from 'expo-router';
import { Screen } from '../../src/components/ui';
import { MaterialCommunityIcons } from '../../src/components/icons';
import { useDataEffect } from '../../src/components/useDataEffect';

const AREIA_BG = '#F7ECD4';
const AREIA_FG = '#92600A';
const AREIA_BORDA = '#E7E0CF';

interface Painel {
  contasAtivas: number;
  contasCorrente: number;
  contasPoupanca: number;
  contasDinheiro: number;
  contasArquivadas: number;
  cartoesAtivos: number;
  cartoesArquivados: number;
  cartoesComContaPagadora: number;
  cartoesComLimite: number;
  catMains: number;
  catSubs: number;
  catIcons: string[];
  prodAtivos: number;
  prodInativos: number;
  prodPreview: Array<{ name: string; icon: string | null }>;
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

/** Quantidade genérica agregada (sem individualizar conta/cartão). */
function Quantidade({ valor, rotulo }: { valor: number; rotulo: string }) {
  return (
    <View className="flex-1 min-w-0 rounded-xl bg-slate-50 border border-slate-100 px-2 py-2 items-center">
      <Text className="text-[15px] font-extrabold text-slate-900">{valor}</Text>
      <Text className="text-[10px] font-bold text-slate-500 text-center" numberOfLines={1}>{rotulo}</Text>
    </View>
  );
}

export default function CadastroScreen() {
  const [painel, setPainel] = React.useState<Painel | null>(null);

  useDataEffect(async (svc) => {
    const [contas, cartoes, cats, prods] = await Promise.all([
      svc.db.getFirstAsync<{
        ativas: number; corrente: number; poupanca: number; dinheiro: number; arquivadas: number;
      }>(
        `SELECT
           SUM(archived_at IS NULL) AS ativas,
           SUM(archived_at IS NULL AND type = 'CHECKING') AS corrente,
           SUM(archived_at IS NULL AND type = 'SAVINGS') AS poupanca,
           SUM(archived_at IS NULL AND type = 'CASH') AS dinheiro,
           SUM(archived_at IS NOT NULL) AS arquivadas
         FROM accounts`
      ),
      svc.db.getFirstAsync<{
        ativos: number; arquivados: number; com_conta_pagadora: number; com_limite: number;
      }>(
        `SELECT
           SUM(archived_at IS NULL) AS ativos,
           SUM(archived_at IS NOT NULL) AS arquivados,
           SUM(archived_at IS NULL AND linked_account_id IS NOT NULL) AS com_conta_pagadora,
           SUM(archived_at IS NULL AND limit_cents IS NOT NULL) AS com_limite
         FROM cards`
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
      contasAtivas: contas?.ativas ?? 0,
      contasCorrente: contas?.corrente ?? 0,
      contasPoupanca: contas?.poupanca ?? 0,
      contasDinheiro: contas?.dinheiro ?? 0,
      contasArquivadas: contas?.arquivadas ?? 0,
      cartoesAtivos: cartoes?.ativos ?? 0,
      cartoesArquivados: cartoes?.arquivados ?? 0,
      cartoesComContaPagadora: cartoes?.com_conta_pagadora ?? 0,
      cartoesComLimite: cartoes?.com_limite ?? 0,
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

  const contasAtivas = painel?.contasAtivas ?? 0;
  const cartoesAtivos = painel?.cartoesAtivos ?? 0;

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
          pill={`${contasAtivas} ${contasAtivas === 1 ? 'ativa' : 'ativas'}`}
        />
        <View className="flex-row gap-2 mt-[11px]">
          <Quantidade valor={painel?.contasCorrente ?? 0} rotulo="Corrente" />
          <Quantidade valor={painel?.contasPoupanca ?? 0} rotulo="Poupança" />
          {(painel?.contasDinheiro ?? 0) > 0 ? (
            <Quantidade valor={painel?.contasDinheiro ?? 0} rotulo="Dinheiro" />
          ) : null}
          <Quantidade valor={painel?.contasArquivadas ?? 0} rotulo="Arquivadas" />
        </View>
      </PainelCard>

      <PainelCard href="/cartoes" label="Cartões de Crédito">
        <Head
          icon={<MaterialCommunityIcons name="credit-card-outline" size={22} color={AREIA_FG} />}
          title="Cartões de Crédito"
          subtitle="Emissor, fechamento e limite"
          pill={`${cartoesAtivos} ${cartoesAtivos === 1 ? 'ativo' : 'ativos'}`}
        />
        <View className="flex-row gap-2 mt-[11px]">
          <Quantidade valor={painel?.cartoesArquivados ?? 0} rotulo="Arquivados" />
          <Quantidade valor={painel?.cartoesComContaPagadora ?? 0} rotulo="Conta pagadora" />
          <Quantidade valor={painel?.cartoesComLimite ?? 0} rotulo="Limite definido" />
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
