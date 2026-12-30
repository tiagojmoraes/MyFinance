/** Tela Lançamento — 4 tipos com tema por cor (v7.1):
 *  Despesa (VERMELHO) · Receita (VERDE) · Transferência (PRETO) · Consolidado (VIOLETA).
 *  v14 — CONSOLIDADO: PARCELADO passa a valer também para RECEITA (linha
 *  Crédito + Parcelado — aluguel 36x, corretagem 36x, obras 5x): em CONTA cada
 *  parcela nasce como CRÉDITO na data do vencimento; no CARTÃO o item entra
 *  NEGATIVO na fatura (abate o total). O campo do grupo passa a se chamar
 *  apenas "Conta do grupo" (melhoria 2).
 *  v13 — CONSOLIDADO: cada linha Fixo/Parcelado escolhe o DESTINO — a conta do
 *  grupo OU um CARTÃO DE CRÉDITO. O PARCELADO no cartão dentro do grupo
 *  funciona de ponta a ponta (bug 1.C): as parcelas nascem direto na FATURA.
 *  v7.1: seletor de tipo por PICTOGRAMAS (mapa único de ícones);
 *  campo Valor em pt-BR estrito (MoneyInput v10: máscara "0,00", digitação da
 *  DIREITA para a ESQUERDA, centavos fixos, milhar com ponto, máx 999.999.999,00).
 *  v10 — regras novas:
 *   · SEM ALERTAS DE SUCESSO: ao salvar/alterar, o app fecha a tela e vai
 *     DIRETO PARA O FLUXO (sem modal/snackbar/popup de confirmação);
 *   · CONSOLIDADO: a exigência de ao menos uma linha "À Vista" foi REMOVIDA
 *     (pode salvar só com linhas Fixo/Parcelado); cada linha tem seletor de
 *     CATEGORIA (válido para débito e para crédito); a "Descrição do Grupo
 *     Geral" é a que aparece no Fluxo (sem texto padrão);
 *   · DESPESA FIXA em CARTÃO DESBLOQUEADA: a conta fixa mensal no cartão
 *     entra na FATURA do mês do vencimento;
 *   · ALTERAR GRUPO: o cabeçalho do consolidado abre em modo edição
 *     (Descrição do Grupo Geral, data e linhas editáveis no mesmo formulário).
 *  v41 — QR CODE NO NOVO LANÇAMENTO (pedido do usuário): a leitura da NFC-e
 *   NÃO cria lançamento sozinha — a nota PREENCHE este formulário: o valor
 *   passa a ser o TOTAL da nota, descrição e data vêm do cabeçalho e um card
 *   "Itens da nota fiscal" aparece com um botão ESTOQUE (sim/não) em CADA
 *   item. Todas as opções da tela seguem valendo: categoria (item ▸ subitem),
 *   pagamento (conta/cartão), mês da fatura, data, descrição, modalidade.
 *   Ao salvar em Despesa À vista, a nota é anexada ao lançamento e o estoque
 *   recebe os itens marcados (os outros ficam para revisão na tela NFC-e).
 */

import React from 'react';
import { View, Text, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import { showToast } from '../lib/toast';
import { router, useLocalSearchParams } from 'expo-router';
import { Screen, Card, TextField, Select, Button, DateField, Segmented, QrGlyph, CountBadge } from '../src/components/ui';
import { ScopeConfirmDialog } from '../src/components/ScopeConfirmDialog';
import { InstallmentPreview } from '../src/components/InstallmentPreview';
import { CategorySelect, SubcategorySelect, categoryMatchesFilter, type CategoryOption } from '../src/components/CategorySelect';
import { AccountSelect, type AccountGroup } from '../src/components/AccountSelect';
import { NfceScannerModal } from '../src/components/NfceScannerModal';
import { MoneyInput } from '../src/components/MoneyInput';
import { useDataEffect, useServices } from '../src/components/useDataEffect';
import { useAppStore } from '../src/store/appStore';
import { extractAccessKey as extractAccessKeyNfce, type NfceHeader } from '../src/parsers/nfce';
import type { NfcePreparedItem } from '../src/services/NfceService';
import { nfceLog, nfceHtmlSummary } from '../src/lib/nfcelog';
import { kindTheme, theme, type TxKind } from '../src/theme';
import { ICONS } from '../src/theme/icons';
import { todaySP, spDateOfIso, monthOf, monthAdd, monthLabel, lastDayOfMonth } from '../src/lib/dates';
import { formatBRL } from '../src/lib/money';
import { consolidatedGroupTotals, lineMonthlyCents } from '../src/lib/consolidado';
import { LinearGradient } from 'expo-linear-gradient';
import type { GroupMonthLineValues } from '../src/lib/flowModel';
import type { TransactionRepo } from '../src/repos/finance';
import { repeatFromStep, type Repeat } from '../src/lib/repeat';
import { saveLancamento, lineStartSeq, type ConsolidatedLine, type Modality } from '../src/services/saveLancamento';

const KIND_ICONS: Record<TxKind, string> = {
  EXPENSE: ICONS.despesa,
  INCOME: ICONS.receita,
  TRANSFER: ICONS.transferencia,
  CONSOLIDATED: ICONS.consolidado,
};


// Opções fixas içadas: arrays novos a cada render faziam Segmented/Select
// repintarem a cada tecla do formulário.
const MODALITY_OPTIONS: Array<{ value: Modality; label: string }> = [
  { value: 'AVISTA', label: `${ICONS.avista} À vista` },
  { value: 'FIXO', label: `${ICONS.fixo} Fixo` },
  { value: 'PARCELADO', label: `${ICONS.parcelado} Parcelado` },
];
const REPEAT_YEARLY_OPTIONS: Array<{ value: 'NAO' | 'SIM'; label: string }> = [
  { value: 'NAO', label: 'Não repete' },
  { value: 'SIM', label: 'Repetir o ciclo todo ano' },
];
const PLAN_MODE_OPTIONS: Array<{ value: 'DIVIDE_TOTAL' | 'FIXED_PER_MONTH'; label: string }> = [
  { value: 'DIVIDE_TOTAL', label: 'Dividir total' },
  { value: 'FIXED_PER_MONTH', label: 'Parcela fixa' },
];
const LINE_DIR_OPTIONS: Array<{ value: 'DEBIT' | 'CREDIT'; label: string }> = [
  { value: 'DEBIT', label: `${ICONS.despesa} Débito` },
  { value: 'CREDIT', label: `${ICONS.receita} Crédito` },
];
const LINE_TARGET_OPTIONS: Array<{ value: 'ACCOUNT' | 'CARD'; label: string }> = [
  { value: 'ACCOUNT', label: `${ICONS.contaDoGrupo} Conta do grupo` },
  { value: 'CARD', label: `${ICONS.cartoes} Cartão de crédito` },
];
const KIND_KEYS = Object.keys(KIND_ICONS) as TxKind[];

let lineKeySeq = 1;

/** v69 — BOTÕES de "Repetir" (Semanal → Anual) no esquema de cores do tipo
 *  (débito = rose, crédito = emerald): o usuário CLICA e escolhe a cadência —
 *  no formulário simples (Fixo/Parcelado) e em CADA linha do Consolidado. */
type RepeatTone = 'rose' | 'emerald';
export function RepeatButtons({ value, onChange, tone }: {
  value: Repeat;
  onChange: (v: Repeat) => void;
  tone: RepeatTone;
}) {
  // Chips neutros, selecionado verde-escuro (aprovado 2026-12-23):
  // a cor do sinal não pinta a cadência. `tone` fica por compatibilidade.
  void tone;
  const solid = 'bg-[#053f31]';
  const soft = 'bg-white border border-[#dbe4ec]';
  const softText = 'text-slate-500';
  return (
    <View className="flex-row flex-wrap gap-1.5">
      {REPEAT_BUTTONS.map((o) => {
        const active = value === o.value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="button"
            accessibilityLabel={`Repetir ${o.label}`}
            className={`px-3 py-2 rounded-full border ${active ? `${solid} border-transparent` : soft}`}
          >
            <Text className={`text-xs font-bold ${active ? 'text-white' : softText}`}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** v69: rótulos curtos dos botões (a explicação longa fica no texto abaixo). */
const REPEAT_BUTTONS: Array<{ value: Repeat; label: string }> = [
  { value: 'SEMANAL', label: 'Semanal' },
  { value: 'MENSAL', label: 'Mensal' },
  { value: 'BIMESTRAL', label: 'Bimestral' },
  { value: 'TRIMESTRAL', label: 'Trimestral' },
  { value: 'SEMESTRAL', label: 'Semestral' },
  { value: 'ANUAL', label: 'Anual' },
];

/** v41: rótulo do casamento produto↔item (mesma semântica da revisão NFC-e). */
function nfceMatchBadge(it: NfcePreparedItem): { text: string; cls: string } {
  switch (it.matchType) {
    case 'EAN':
      return { text: 'auto · EAN', cls: 'text-emerald-700 bg-emerald-50' };
    case 'ALIAS':
      return { text: 'auto · código da loja', cls: 'text-emerald-700 bg-emerald-50' };
    case 'FUZZY': {
      const pct = it.matchScore != null ? Math.round(it.matchScore * 100) : null;
      if (it.matchScore != null && it.matchScore >= 0.94) {
        return { text: `auto · parecido (${pct}%)`, cls: 'text-emerald-700 bg-emerald-50' };
      }
      return { text: `sugestão${pct != null ? ` ${pct}%` : ''} — confirme`, cls: 'text-amber-700 bg-amber-50' };
    }
    case 'MANUAL':
      return { text: 'sua decisão', cls: 'text-sky-700 bg-sky-50' };
    case 'NEW':
      return { text: 'novo — classifique uma vez', cls: 'text-amber-700 bg-amber-50' };
    default:
      return it.productId
        ? { text: 'vinculado', cls: 'text-sky-700 bg-sky-50' }
        : { text: 'produto não vinculado', cls: 'text-slate-500 bg-slate-100' };
  }
}

/** v9: mês da fatura sugerido para uma data (dia <= fechamento -> mês atual; senão próximo). */
function suggestInvoiceMonth(closingDay: number, dateYmd: string): string {
  const ym = monthOf(dateYmd);
  const [ys, ms] = ym.split('-').map((x) => parseInt(x, 10));
  const closing = Math.min(closingDay, lastDayOfMonth(ys, ms));
  const day = parseInt(dateYmd.slice(8, 10), 10);
  return day <= closing ? ym : monthAdd(ym, 1);
}

function buildInvoiceOptions(suggested: string): Array<{ id: string; label: string }> {
  const anterior = monthAdd(suggested, -1);
  const out: Array<{ id: string; label: string }> = [
    { id: anterior, label: `${monthLabel(anterior)} (anterior)` },
    { id: suggested, label: `${monthLabel(suggested)} (sugerida)` },
  ];
  for (let i = 1; i <= 6; i++) {
    const ym = monthAdd(suggested, i);
    out.push({ id: ym, label: monthLabel(ym) });
  }
  return out;
}

export default function LancamentoScreen() {
  const params = useLocalSearchParams<{ card?: string; dup?: string; edit?: string; msg?: string; nfce?: string; wish?: string; month?: string }>();
  const services = useServices();
  const bump = useAppStore((s) => s.bump);

  const [kind, setKind] = React.useState<TxKind>('EXPENSE');
  const ks = kindTheme[kind];
  const [dupFrom, setDupFrom] = React.useState<string | null>(null);
  /** v69: mensagem bancária vinda da tela "Mensagens bancárias" (botão Lançar) —
   *  preenche o formulário (débito/crédito, valor, data e descrição); ao SALVAR,
   *  a mensagem é marcada como lançada e o OFX já importado é conciliado
   *  automaticamente por data + valor. */
  const [msgId, setMsgId] = React.useState<string | null>(null);
  const [msgInfo, setMsgInfo] = React.useState<{ kind: 'DEBIT' | 'CREDIT'; sender: string | null } | null>(null);
  /** v9: modo edição (botão Alterar do Fluxo). */
  const [editId, setEditId] = React.useState<string | null>(null);
  const [editLabel, setEditLabel] = React.useState<string | null>(null);
  const [editIsRecurrence, setEditIsRecurrence] = React.useState(false);
  /** v65 — antecipação de parcelas: quantidade quitada e desconto gravados no lançamento. */
  const [editAntecipacao, setEditAntecipacao] = React.useState<{ qtd: number; descontoCents: number } | null>(null);
  /** v21 (bug 3): regra da conta fixa da ocorrência em edição — v125: a
   *  confirmação pergunta o escopo (só este / este e os próximos). */
  const [editRuleId, setEditRuleId] = React.useState<string | null>(null);
  const [editParentId, setEditParentId] = React.useState<string | null>(null);
  const [transformando, setTransformando] = React.useState(false);
  // v125 — conta fixa simples: escopo escolhido na confirmação (padrão: só este).
  const recurrenceScopeRef = React.useRef<'ONE' | 'FROM_HERE'>('ONE');
  // v62 — consolidado: o escopo (só este mês / este e os próximos) vale para as linhas Fixas e Parceladas
  const groupScopeRef = React.useRef<'ONE' | 'FROM_HERE'>('FROM_HERE');
  /** Mês de onde o usuário veio no Fluxo (params.month, senão o mês do
   *  lançamento) — para voltar sem recarregar a página depois de salvar. */
  const cameFromMonthRef = React.useRef<string | null>(null);
  const editGroupOriginalDateRef = React.useRef<string | null>(null);
  /** v10: tipo do lançamento em edição (grupo consolidado tem edição própria). */
  const [editKind, setEditKind] = React.useState<'SIMPLE' | 'CONSOLIDATED' | null>(null);
  const [cents, setCents] = React.useState(0);
  const [description, setDescription] = React.useState('');
  const [date, setDate] = React.useState(todaySP());
  const [categoryId, setCategoryId] = React.useState<string | null>(null);
  const [modality, setModality] = React.useState<Modality>('AVISTA');
  // Sem botão "Mais opções" (pedido dele em 2026-12-23): os 4 tipos e a
  // modalidade (À vista/Fixo/Parcelado) ficam à vista de uma vez — o botão
  // só revelava o Consolidado e o resto continuava igual.
  // v68 "Repetir": cadência do Fixo/Parcelado (padrão Mensal = como sempre foi)
  const [repeat, setRepeat] = React.useState<Repeat>('MENSAL');
  const [repeatYearly, setRepeatYearly] = React.useState(false);
  const [installments, setInstallments] = React.useState('2');
  // v29 "Parcela atual": parcelamento que já está andando (ex.: 125 de 360). Vazio = 1.
  const [parcelaAtual, setParcelaAtual] = React.useState('');
  // v11 (Req 4): "Dividir total" e "Parcela fixa" migradas dos Parcelamentos
  const [planMode, setPlanMode] = React.useState<'DIVIDE_TOTAL' | 'FIXED_PER_MONTH'>('DIVIDE_TOTAL');
  const [target, setTarget] = React.useState<'ACCOUNT' | 'CARD'>(params.card ? 'CARD' : 'ACCOUNT');
  const [accountId, setAccountId] = React.useState<string | null>(null);
  const [cardId, setCardId] = React.useState<string | null>(params.card ?? null);
  const [fromId, setFromId] = React.useState<string | null>(null);
  const [toId, setToId] = React.useState<string | null>(null);
  // Consolidado (v7.1)
  const [groupDescription, setGroupDescription] = React.useState('');
  const [lines, setLines] = React.useState<ConsolidatedLine[]>([
    { key: 0, dir: 'DEBIT', description: '', cents: 0, modality: 'AVISTA', parcelas: '2', categoryId: null, target: 'ACCOUNT', cardId: null, planMode: 'DIVIDE_TOTAL', invoiceMonth: null, repeat: 'MENSAL' },
  ]);
  const [deletedGroupLines, setDeletedGroupLines] = React.useState<ConsolidatedLine[]>([]);
  /** v9: sanfona das linhas — só a linha aberta mostra o formulário. */
  const [openLineKey, setOpenLineKey] = React.useState<number | null>(0);
  const [categories, setCategories] = React.useState<CategoryOption[]>([]);
  const [accounts, setAccounts] = React.useState<Array<{ id: string; label: string; type?: string }>>([]);
  // Transferência: origem/destino aceitam corrente E poupança (a lista de
  // despesa/receita continua só corrente, v94).
  const [transferAccounts, setTransferAccounts] = React.useState<Array<{ id: string; label: string; type?: string }>>([]);
  const [cards, setCards] = React.useState<Array<{ id: string; label: string; closingDay: number }>>([]);
  /** v9: mês da fatura escolhido (cartão) — default = sugestão do dia de fechamento. */
  const [invoiceMonth, setInvoiceMonth] = React.useState<string | null>(null);
  const [invoiceMonthTouched, setInvoiceMonthTouched] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  /** v161: edição abre em CARREGANDO — sem o flash de "Novo lançamento
   *  R$ 0,00" antes dos dados do lançamento/grupo chegarem. */
  const [loadingEdit, setLoadingEdit] = React.useState(!!params.edit);
  /** v161: saldo do grupo NO MÊS visto — o MESMO cálculo do Fluxo
   *  (getGroupMonthTotals), não o esquema das linhas. null = ainda sem
   *  saldo do mês (criação, ou grupo sem mês visto) — aí valem os totais
   *  das linhas como antes. */
  const [groupMonthSaldo, setGroupMonthSaldo] = React.useState<{ month: string; debits: number; credits: number } | null>(null);
  // v21 (bug 4): confirmação antes de efetivar ALTERAÇÕES
  const [confirmEditOpen, setConfirmEditOpen] = React.useState(false);
  const [scannerOpen, setScannerOpen] = React.useState(false);
  const [scanning, setScanning] = React.useState(false);
  const [scannerError, setScannerError] = React.useState<string | null>(null);
  // v21 (bug 6): leitura NFC-e pelo NAVEGADOR INTERNO (a página da SEFAZ-SP
  // exige navegador — fetch direto cai na verificação e nunca libera)
  /** v41 — NOTA LIDA ESPERANDO O SALVAR: cabeçalho + itens com a escolha de
   *  estoque do usuário (botão SIM/NÃO por item). null = sem nota no formulário. */
  const [nfceNote, setNfceNote] = React.useState<{
    accessKey: string;
    storeName: string | null;
    totalCents: number | null;
    items: Array<NfcePreparedItem & { include?: boolean }>;
  } | null>(null);
  /** v103 — "Itens da nota fiscal" nasce RECOLHIDO. Ao carregar outra nota,
   *  volta a recolhido (dropdown useEffect abaixo). */
  const [itemsOpen, setItemsOpen] = React.useState(false);
  React.useEffect(() => {
    if (nfceNote) setItemsOpen(false);
  }, [nfceNote?.accessKey]);

  /**
   * v99 — Preenche o "Novo Lançamento" com a nota já LIDA (QR da rotina NFC-e
   * ou reabertura via `?nfce=<chave>`). Devolve true quando o formulário foi
   * preenchido; false quando a nota já está registrada (a tela decide o
   * caminho — toast + abertura da revisão ou só o toast).
   */
  const applyPreparedNote = React.useCallback(
    (prepared: { accessKey: string; header: NfceHeader; items: NfcePreparedItem[]; alreadyRegistered: boolean }) => {
      if (prepared.alreadyRegistered) {
        nfceLog('tela: fim — nota já registrada → mostrando aviso');
        // v101: padrão do sistema — aviso PRETO + ✓ (ToastKind 'ok'); sem
        // abrir a tela de revisão nem mudar de tela.
        showToast('NFC já cadastrada');
        return false;
      }
      // v33: "Valor a pagar R$:" é o total LÍQUIDO explícito da nota — vem
      // antes de "Valor Pago" e do total de produtos (sem desconto duplo).
      const total =
        prepared.header.payableCents ??
        prepared.header.amountPaidCents ??
        prepared.header.grossTotalCents ??
        null;
      // v100 — sem toggle por item (prompt §3.2/§9.4): inclui é decidido no Catálogo
      setNfceNote({
        accessKey: prepared.accessKey,
        storeName: prepared.header.storeName,
        totalCents: total,
        items: prepared.items,
      });
      // v100 — categoria por CNPJ (lembrada pelo Banco): SE não houver escolha,
      // já abre com a categoria que o usuário usou na última nota deste CNPJ.
      if (prepared.header.cnpj) {
        services.nfce.getRememberedCategoryByCnpj(prepared.header.cnpj).then((categoryId) => {
          if (categoryId) setCategoryId(categoryId);
        });
      }
      setCents(total ?? 0);
      const loja = prepared.header.storeName ? `NFC-e ${prepared.header.storeName}` : '';
      setDescription((cur) => (cur.trim() === '' || cur.startsWith('NFC-e') ? loja || cur : cur));
      if (prepared.header.issuedAt) setDate(spDateOfIso(prepared.header.issuedAt));
      setKind('EXPENSE');
      setModality('AVISTA');
      const elegiveis = prepared.items.filter((i) => i.canApplyStock && !i.needsReview).length;
      nfceLog(
        `tela: NOTA NO FORMULÁRIO — total ${total != null ? formatBRL(total) : 'não lido'} · ` +
        `${prepared.items.length} item(ns) · ${elegiveis} no estoque por padrão · escolha categoria, pagamento e o estoque, depois SALVE`
      );
      return true;
    },
    []
  );

  useDataEffect(async (svc) => {
    const [cats, accountLists, cds] = await Promise.all([
      // v17 (melhoria 5): categorias ARQUIVADAS saem das escolhas de lançamento
      svc.form.loadCategories(),
      // v94: no cadastro de RECEITA e DESPESA só conta CORRENTE entra — poupança/
      // dinheiro ficam fora (não são destino/débito do lançamento à vista). A edição
      // mantém a conta original SOMANDO o id dela à lista (legacy).
      // Transferência é entre contas: corrente E poupança nos dois lados.
      // Uma consulta só: corrente é subconjunto de corrente+poupança.
      svc.form.loadCheckingAndTransferAccounts(),
      svc.form.loadCards(),
    ]);
    const accs = accountLists.checking;
    const transferAccs = accountLists.transfer;
    setTransferAccounts(transferAccs);
    setCategories(cats);
    // v94: lista é só CORRENTE; mas, em modo EDIÇÃO, devolvemos também a conta
    // do lançamento original (cacheada do banco), caso ela seja POUPANÇA/
    // DINHEIRO de um registro já criado — sem isso, a tela Editar não
    // conseguiria nem mostrar o nome.
    let accList = accs;
    let transferAccList = transferAccs;
    // Linha da edição lida UMA vez (contas originais + preenchimento).
    let editRow: Awaited<ReturnType<TransactionRepo['getById']>> = null;
    if (params.edit) {
      // v40 — transferência: origem E DESTINO originais entram na lista (a
      // caixinha de reserva é CASH e ficava de fora — o "Para" aparecia vazio).
      const originalAcc = await svc.repos.transactions.getById(String(params.edit));
      editRow = originalAcc;
      for (const oid of [originalAcc?.account_id, originalAcc?.transfer_account_id]) {
        if (oid && (!accList.some((a) => a.id === oid) || !transferAccList.some((a) => a.id === oid))) {
          const orig = await svc.repos.accounts.getById(oid);
          if (orig) {
            if (!accList.some((a) => a.id === oid)) accList = [...accList, { id: oid, label: `${orig.name} (orig.)`, type: orig.type }];
            if (!transferAccList.some((a) => a.id === oid)) {
              transferAccList = [...transferAccList, { id: oid, label: `${orig.name} (orig.)`, type: orig.type }];
            }
          }
        }
      }
    }
    setTransferAccounts(transferAccList);
    // v39 — COMPRAR da Programação de Compra: a caixinha de reserva (CASH) não
    // está na lista de contas correntes; entra para ser a origem padrão.
    if (params.wish) {
      try {
        const draft = await svc.wishlist.getBuyDraft(String(params.wish));
        if (draft.accountId && !accList.some((a) => a.id === draft.accountId)) {
          accList = [...accList, { id: draft.accountId, label: draft.accountName }];
        }
      } catch {
        // item já baixado — a tela segue como lançamento comum
      }
    }
    setAccounts(accList);
    setCards(cds);

    // ---------- ALTERAR (v9/v10): preenche o formulário com o lançamento real ----------
    if (params.edit) {
      const row = editRow;
      // Mês de onde veio: o mês que o Fluxo mostrava (params.month) ou o
      // mês do lançamento — é ele que a volta do salvar compara com o mês
      // novo para decidir entre voltar (sem recarregar) ou trocar de mês.
      if (row) cameFromMonthRef.current = params.month ? String(params.month) : row.occurred_on.slice(0, 7);
      // v10: GRUPO CONSOLIDADO — edição do cabeçalho (Descrição do Grupo Geral + data)
      if (row && row.kind === 'CONSOLIDATED') {
        const [children, rules, plans] = await Promise.all([
          svc.repos.transactions.listChildrenForEdit(String(params.edit)),
          svc.repos.recurrences.listByGroup(String(params.edit)),
          svc.installments.listPlansByGroup(String(params.edit)),
        ]);
        // v161: saldo do grupo NO MÊS VISTO (o mês de onde o usuário veio no
        // Fluxo; sem ele, o mês do cabeçalho) — a MESMA conta do card do
        // Fluxo. Sem o saldo, a tela segue com os totais das linhas.
        const viewMonth = params.month ? String(params.month) : row.occurred_on.slice(0, 7);
        await svc.recurrences.ensureForecastThrough(viewMonth).catch(() => undefined);
        await svc.installments.ensureYearlyCycles(viewMonth).then(() => svc.installments.ensureThrough(viewMonth)).catch(() => undefined);
        // v167: valor DO MÊS por linha (ocorrência da fixa / parcela do mês) —
        // o mesmo que soma no Fluxo. Sem ele, as linhas abrem com o esquema.
        // Saldo + linhas numa carga só do conteúdo do grupo (antes 2×).
        let monthLineValues: GroupMonthLineValues | null = null;
        try {
          const { totals: saldo, lineValues } = await svc.flow.getGroupMonthTotalsAndLineValues(String(params.edit), viewMonth);
          setGroupMonthSaldo({ month: viewMonth, debits: saldo.debits, credits: saldo.credits });
          monthLineValues = lineValues;
        } catch {
          // sem saldo do mês — a tela abre com os totais das linhas
        }
        const existingLines: ConsolidatedLine[] = [
          // Filho à vista só no mês do cabeçalho (mesma regra do Fluxo):
          // editando outro mês, ele não consta no card e não pode
          // aparecer aqui como despesa/receita fantasma.
          ...children
            .filter((item) => !monthLineValues || monthLineValues.monthChildIds.includes(item.id))
            .map((item) => ({
            key: lineKeySeq++,
            dir: item.type === 'INCOME' ? 'CREDIT' as const : 'DEBIT' as const,
            description: item.description,
            cents: item.amount_cents,
            modality: 'AVISTA' as const,
            parcelas: '2',
            categoryId: item.category_id,
            target: 'ACCOUNT' as const,
            cardId: null,
            planMode: 'DIVIDE_TOTAL' as const,
            invoiceMonth: null,
            repeat: 'MENSAL' as const,
            persistedId: item.id,
            persistedKind: 'AVISTA' as const,
            persistedDir: item.type === 'INCOME' ? 'CREDIT' as const : 'DEBIT' as const,
            persistedModality: 'AVISTA' as const,
            })),
          // Linha fixa só aparece na edição do mês em que ela tem
          // ocorrência (mesma causa raiz da parcelada abaixo, Thanos
          // 2026-12-16: IRRF do 13º começa em dez/2027 e vazava para a
          // edição de dez/2026, onde o Fluxo mostra só 2 itens). Sem
          // valores do mês carregados, mantém todas para não esconder
          // por falha. Linha fora da tela não é apagada ao salvar —
          // só deletedGroupLines apaga.
          ...rules
            .filter((rule) => !monthLineValues || monthLineValues.monthRuleIds.includes(rule.id))
            .map((rule) => ({
            key: lineKeySeq++,
            dir: rule.type === 'INCOME' ? 'CREDIT' as const : 'DEBIT' as const,
            description: rule.description,
            // v167: a linha fixa mostra o valor da OCORRÊNCIA DO MÊS (o mesmo
            // que soma no Fluxo); sem ocorrência no mês, o valor da regra.
            cents: monthLineValues?.byRuleId[rule.id] ?? rule.amount_cents,
            modality: 'FIXO' as const,
            parcelas: '2',
            categoryId: rule.category_id ?? null,
            target: rule.card_id ? 'CARD' as const : 'ACCOUNT' as const,
            cardId: rule.card_id,
            planMode: 'DIVIDE_TOTAL' as const,
            invoiceMonth: null,
            repeat: repeatFromStep(rule.step_months, rule.step_days),
            persistedId: rule.id,
            persistedKind: 'FIXO' as const,
            persistedDir: rule.type === 'INCOME' ? 'CREDIT' as const : 'DEBIT' as const,
            persistedModality: 'FIXO' as const,
            persistedTarget: rule.card_id ? 'CARD' as const : 'ACCOUNT' as const,
            persistedCardId: rule.card_id,
            persistedRepeat: repeatFromStep(rule.step_months, rule.step_days),
            persistedMonthCents: monthLineValues?.byRuleId[rule.id] ?? rule.amount_cents,
            })),
          // Linha parcelada só aparece na edição do mês em que ela tem
          // parcela (causa raiz, Tiago 2026-12-13: Desconto Sindical 3x
          // tinha parcela em jan/2027 e a linha vazava para a edição de
          // out/2027, onde o Fluxo não mostra nada). Sem valores do mês
          // carregados, mantém todas para não esconder por falha.
          ...plans
            .filter((plan) => !monthLineValues || monthLineValues.monthPlanIds.includes(plan.plan_id))
            .map((plan) => {
            // v167: a linha parcelada mostra a PARCELA DO MÊS (o mesmo que
            // soma no Fluxo); sem parcela no mês, a 1ª em aberto; sem em
            // aberto, o esquema (total / valor fixo, como antes).
            const schemeCents = plan.mode === 'FIXED_PER_MONTH' ? plan.fixed_amount_cents ?? 0 : plan.total_cents ?? plan.amount_cents;
            const monthCents = monthLineValues?.byPlanId[plan.plan_id] ?? schemeCents;
            return {
              key: lineKeySeq++,
              dir: plan.type === 'INCOME' ? 'CREDIT' as const : 'DEBIT' as const,
              description: plan.description,
              cents: monthCents,
              modality: 'PARCELADO' as const,
              parcelas: String(plan.total_installments),
              categoryId: plan.category_id,
              target: plan.card_id ? 'CARD' as const : 'ACCOUNT' as const,
              cardId: plan.card_id,
              planMode: plan.mode,
              invoiceMonth: null,
              repeat: repeatFromStep(plan.step_months, plan.step_days),
              persistedId: plan.anchor_id ?? plan.plan_id,
              persistedKind: 'PARCELADO' as const,
              persistedPlanId: plan.plan_id,
              persistedAnchorId: plan.anchor_id ?? undefined,
              persistedCents: monthCents,
              persistedDir: plan.type === 'INCOME' ? 'CREDIT' as const : 'DEBIT' as const,
              persistedModality: 'PARCELADO' as const,
              persistedTarget: plan.card_id ? 'CARD' as const : 'ACCOUNT' as const,
              persistedCardId: plan.card_id,
              persistedPlanMode: plan.mode,
              persistedParcelas: String(plan.total_installments),
              persistedRepeat: repeatFromStep(plan.step_months, plan.step_days),
              repeatYearly: !!plan.repeat_yearly,
              persistedRepeatYearly: !!plan.repeat_yearly,
              persistedMonthCents: monthCents,
              pendingInstallments: plan.pending_count,
              paidCents: plan.paid_cents,
            };
          }),
        ];
        if (existingLines.length > 0) {
          setLines(existingLines);
          setDeletedGroupLines([]);
          setOpenLineKey(existingLines[0].key);
          const groupAccount =
            children[0]?.account_id ??
            rules.find((r) => r.account_id)?.account_id ??
            plans.find((p) => p.account_id)?.account_id ??
            null;
          setAccountId(groupAccount);
        }
        setEditId(params.edit);
        setEditLabel(row.description);
        setEditKind('CONSOLIDATED');
        setKind('CONSOLIDATED');
        setGroupDescription(row.description ?? '');
        // A data mostrada é a do mês que o Fluxo mostrava (Tiago,
        // 2026-12-13): editando em fev/2027, vencimento 01/02/2027, não
        // a data original do cabeçalho. O salvar traduz de volta.
        editGroupOriginalDateRef.current = row.occurred_on;
        setDate(params.month ? `${String(params.month)}-${row.occurred_on.slice(8, 10)}` : row.occurred_on);
        setLoadingEdit(false);
        return;
      }
      if (row && row.kind === 'SIMPLE') {
        setEditId(params.edit);
        setEditKind('SIMPLE');
        setEditLabel(row.description);
        setEditIsRecurrence(row.source_system === 'RECURRENCE');
        setEditRuleId(row.recurrence_rule_id ?? null);
        setEditParentId(row.parent_transaction_id ?? null);
        // v65 — antecipação de parcelas: o chip conta a história do lançamento
        setEditAntecipacao(
          row.anticipated_installments != null
            ? { qtd: row.anticipated_installments, descontoCents: row.anticipated_discount_cents ?? 0 }
            : null
        );
        setKind(row.type === 'TRANSFER' ? 'TRANSFER' : row.type === 'INCOME' ? 'INCOME' : 'EXPENSE');
        setCents(row.amount_cents);
        setDescription(row.description ?? '');
        setDate(row.occurred_on);
        setCategoryId(row.category_id);
        if (row.type === 'TRANSFER') {
          setTarget('ACCOUNT');
          setFromId(row.account_id);
          setToId(row.transfer_account_id);
        } else if (row.card_id) {
          setTarget('CARD');
          setCardId(row.card_id);
          const invMonth = await svc.invoices.getReferenceMonthByTransaction(String(params.edit));
          if (invMonth) {
            setInvoiceMonth(invMonth);
            setInvoiceMonthTouched(true);
          }
        } else if (row.account_id) {
          setTarget('ACCOUNT');
          setAccountId(row.account_id);
        }
      }
      setLoadingEdit(false);
      return;
    }

    // v39 — COMPRAR (Programação de Compra): preenche com o item; o valor é
    // editável (reservou 100, gastou 150) e ao salvar o item sai da lista.
    if (params.wish) {
      try {
        const draft = await svc.wishlist.getBuyDraft(String(params.wish));
        setKind('EXPENSE');
        setTarget('ACCOUNT');
        setDescription(draft.description);
        setCents(draft.targetCents);
        setDate(todaySP());
        if (draft.accountId) setAccountId(draft.accountId);
      } catch {
        // item não está mais OPEN
      }
    }

    // Duplicar (v7.0.4): preenche o formulário com os dados do lançamento de origem.
    // A data vem como hoje — duplicar registra um lançamento NOVO, não um retroativo.
    if (params.dup) {
      const row = await svc.repos.transactions.getById(String(params.dup));
      if (row) {
        setDupFrom(row.description);
        setKind(row.type === 'TRANSFER' ? 'TRANSFER' : row.type === 'INCOME' ? 'INCOME' : 'EXPENSE');
        setCents(row.amount_cents);
        setDescription(row.description ?? '');
        setDate(todaySP());
        setCategoryId(row.category_id);
        if (row.type === 'TRANSFER') {
          setFromId(row.account_id);
          setToId(row.transfer_account_id);
        } else if (row.card_id) {
          setTarget('CARD');
          setCardId(row.card_id);
        } else if (row.account_id) {
          setTarget('ACCOUNT');
          setAccountId(row.account_id);
        }
      }
    }

    // v69→v70 — NOTIFICAÇÃO BANCÁRIA (botão "Lançar" da lista): preenche
    // débito/crédito (ENTRADA/SAÍDA), valor, data e descrição. v70: quando a
    // notificação cita a FORMA DE PAGAMENTO, distingue CARTÃO CRÉDITO (compra
    // no crédito) de débito — e se o final do cartão bater com um cartão
    // cadastrado, ele já vem selecionado. NUNCA cria lançamento sozinho.
    if (params.msg) {
      const m = await svc.bankMessages.getById(String(params.msg));
      if (m && m.status === 'NEW') {
        setMsgId(m.id);
        setMsgInfo({ kind: m.kind, sender: m.sender });
        setKind(m.kind === 'CREDIT' ? 'INCOME' : 'EXPENSE');
        setCents(m.amount_cents);
        setDescription(m.description ?? m.sender ?? 'Compra bancária');
        if (m.tx_date) setDate(m.tx_date);
        setModality('AVISTA');
        // v70: "compra no crédito nacional, com o cartão final 6830" → o
        // lançamento vai para o CARTÃO com final 6830 (quando cadastrado);
        // sem forma de pagamento ou no débito, segue em CONTA.
        if (m.payment_method === 'CREDITO' && m.card_final) {
          const card = await svc.repos.cards.getByLastFour(m.card_final);
          if (card) {
            setCardId(card.id);
            setTarget('CARD');
          }
        }
      }
      return;
    }

    // v99 — NOTA CONFIRMADA NA ROTINA NFC-e: a tela /nfce/[key] já guardou o
    // cabeçalho e os itens da nota; aqui só RECUPERAMOS do banco (sem rede e
    // sem criar transação) e PREENCHEMOS este formulário. Ao SALVAR, o
    // attachToTransaction cria a transação e Anexa o estoque dos itens
    // marcados — fim do "lançamento não é finalizado".
    if (params.nfce) {
      const key = String(params.nfce);
      try {
        const prepared = await svc.nfce.prepareFromDocument(key);
        if (!applyPreparedNote(prepared)) {
          // Já registrada — apenas o toast (não muda de tela, o usuário fica
          // no formulário e decide; normalmente quer salvar outra coisa).
        } else {
          setScannerOpen(false);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        nfceLog(`tela: v99 — falha ao preparar nota ${key.slice(0, 8)}… a partir do banco: ${msg}`);
        showToast(`Não consegui carregar a nota: ${msg}`, 'err');
      }
    }
    setLoadingEdit(false);
  }, [], 'Lançamento', 0);

  /** Ingestão NFC-e direto do lançamento (QR Code do "Novo Lançamento").
   *  v72 (LEITURA INVISÍVEL): o aparelho lê pelo MOTOR (WebView oculta 1×1).
   *  v99 — SEM TRANSACTION AUTOMÁTICA: `prepareByDirectFetch` grava só o
   *  cabeçalho + itens; a transação nasce no botão SALVAR deste formulário.
   *  Antes (v41), isso já era o comportamento do `finalizeNfceHtml`; a v99
   *  remove o caminho `ingestByDirectFetch` daqui para não criar a
   *  transação CONSOLEDAD fantasma que nunca aparecia no fluxo do usuário. */
  const ingestNfce = async (input: string) => {
    if (scanning) return;
    setScanning(true);
    setScannerError(null);
    try {
      const accessKey = extractAccessKeyNfce(input);
      if (!accessKey) {
        // v31: entrada ilegível aparece no terminal
        nfceLog(`entrada: texto lido pelo QR NÃO tem chave de 44 dígitos: "${input.trim().slice(0, 120)}"`);
        setScannerError('Não consegui ler o QR Code. Enquadre o código fiscal ou cole a URL completa da nota.');
        return;
      }
      // v31: início do processo no Novo Lançamento — entrada e chave no terminal
      nfceLog(`entrada: QR lido (novo lançamento): "${input.trim().slice(0, 120)}${input.trim().length > 120 ? '…' : ''}"`);
      nfceLog(`entrada: chave de 44 dígitos OK: ${accessKey}`);
      // v24: "já registrada" só com transação real — documento PENDING/FAILED
      // de tentativa antiga NÃO trava: a nota é buscada e reprocessada.
      const registeredId = await services.nfce.findRegisteredTransactionId(accessKey);
      if (registeredId) {
        nfceLog('tela: nota já registrada (novo lançamento) → mostrando aviso');
        // v101: SEM abrir tela de revisão — só avisar em preto (padrão do sistema)
        // e fechar o modal. O lançamento NÃO é adulterado.
        showToast('NFC já cadastrada');
        setScannerOpen(false);
        return;
      }
      // v99 — leitura ÚNICA e INVISÍVEL pelo motor do aparelho + só PREPARE
      // (cabeçalho + itens, SEM criar lançamento — `attachToTransaction` faz
      // isso no botão Salvar).
      nfceLog(`entrada: leitura pelo MOTOR DO APARELHO (WebView oculta, invisível) — preparando ${nfceHtmlSummary('')}`);
      const prepared = await services.nfce.prepareByDirectFetch(input);
      if (!prepared) {
        nfceLog('tela: motor não conseguiu a página (novo lançamento) — FIM, sem fallback');
        setScannerError('Não consegui ler a nota agora. Tente novamente em alguns minutos.');
        return;
      }
      bump();
      applyPreparedNote(prepared);
      setScannerOpen(false);
    } catch (err) {
      setScannerError(`Não consegui consultar a nota: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setScanning(false);
    }
  };

  /** v100 — REMOVIDO o toggle "incluir no estoque" por item (prompt §3.2 + §9.4):
   *  o controle de estoque é decidido no Catálogo (Com/Sem controle). A NF
   *  só exibe a lista de itens como CONSULTIVEIS — a confirmação fica no
   *  Catálogo quando há "Novos da NF" pendentes. */

  /** v100 — anexa a nota lida ao lançamento criado. Aplica estoque dos itens
   *  Com controle + dimensão ok, congela o split de orçamento e lembra a
   *  categoria do CNPJ para futuras notas. */
  const attachNfceNote = async (txId: string) => {
    if (!nfceNote) return;
    try {
      const res = await services.nfce.attachToTransaction(nfceNote.accessKey, txId, {
        storeCategoryId: categoryId,
        includeItemIds: null,
      });
      nfceLog(`tela: v100 — nota anexada — ${res.applied} item(ns) ao estoque · ${res.split.length} fatia(s) de orçamento`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      nfceLog(`tela: FALHA ao anexar a nota ao lançamento: ${msg} — o lançamento segue; revise na tela NFC-e`);
      showToast(`Lançamento criado, mas a nota não foi anexada: ${msg}`, 'err');
    }
  };

  // ---------- Linhas do consolidado (v9 — sanfona) ----------
  const updateLine = (key: number, patch: Partial<ConsolidatedLine>) => {
    setLines((cur) => cur.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  };
  const addLine = () => {
    const key = lineKeySeq++;
    setLines((cur) => [...cur, { key, dir: 'DEBIT', description: '', cents: 0, modality: 'AVISTA', parcelas: '2', categoryId: null, target: 'ACCOUNT', cardId: null, planMode: 'DIVIDE_TOTAL', invoiceMonth: null, repeat: 'MENSAL' }]);
    // Sanfona: retrai as linhas anteriores e abre a nova
    setOpenLineKey(key);
  };
  const removeLine = (key: number) => {
    if (lines.length <= 1) return;
    const removed = lines.find((line) => line.key === key);
    if (removed?.persistedId) {
      setDeletedGroupLines((current) =>
        current.some((line) => line.persistedId === removed.persistedId)
          ? current
          : [...current, removed]
      );
    }
    setLines((cur) => {
      const next = cur.filter((l) => l.key !== key);
      if (key === openLineKey) setOpenLineKey(next[0]?.key ?? null);
      return next;
    });
  };
  // v72 — totais CALCULADOS do grupo (como os outros tipos calculam o valor):
  // TODAS as linhas entram — à vista inteira, fixa mensal, parcela do mês
  // (Dividir total = 1ª parcela; Parcela fixa = valor digitado).
  const avistaLines = React.useMemo(() => lines.filter((l) => l.modality === 'AVISTA'), [lines]);
  const avistaComValor = React.useMemo(() => avistaLines.filter((l) => l.cents > 0).length, [avistaLines]);
  const grupoTotais = React.useMemo(() => consolidatedGroupTotals(lines), [lines]);
  // v161: na EDIÇÃO do grupo valem os totais REAIS do mês visto (os mesmos
  // do Fluxo) — o esquema das linhas divide o total do plano por TODAS as
  // parcelas, mas as parcelas reais dividem pelas RESTANTES (parcela atual)
  // e as fixas contam as ocorrências do mês, não a regra 1x. Na criação, ou
  // sem saldo do mês, seguem os totais das linhas como antes.
  const debitTotal = groupMonthSaldo ? groupMonthSaldo.debits : grupoTotais.debitCents;
  const creditTotal = groupMonthSaldo ? groupMonthSaldo.credits : grupoTotais.creditCents;
  const saldoComposicao = React.useMemo(
    () =>
      lines
        .map((l) => ({
          key: l.key,
          nome: l.description.trim() || 'Linha sem descrição',
          cents: l.persistedKind ? l.cents : lineMonthlyCents(l),
          dir: l.dir,
        }))
        .filter((l) => l.cents > 0),
    [lines]
  );
  const saldoComposicaoTotal = saldoComposicao.reduce(
    (a, l) => a + (l.dir === 'CREDIT' ? l.cents : -l.cents),
    0
  );
  const fixoCount = grupoTotais.fixoCount;
  const parceladoCount = grupoTotais.parceladoCount;

  /** v62 — o consolidado tem linha Fixa ou Parcela fixa já salva → a confirmação pergunta o escopo. */
  const grupoComEscopo = React.useMemo(
    () =>
      editKind === 'CONSOLIDATED' &&
      lines.some(
        (l) =>
          l.persistedKind === 'FIXO' ||
          (l.persistedKind === 'PARCELADO' && l.planMode === 'FIXED_PER_MONTH' && (l.pendingInstallments ?? 0) > 0)
      ),
    [editKind, lines]
  );

  /** v90 — o corpo do save mora em src/services/saveLancamento.ts; aqui só fica
   *  a chamada com os estados do formulário (e o toast de erro). */
  const save = async () => {
    setSaving(true);
    try {
      await saveLancamento(services, {
        kind,
        modality,
        target,
        editId,
        editKind,
        date:
          editKind === 'CONSOLIDATED' && editGroupOriginalDateRef.current
            ? `${editGroupOriginalDateRef.current.slice(0, 8)}${date.slice(8, 10)}`
            : date,
        description,
        cents,
        categoryId,
        accountId,
        cardId,
        invoiceMonth,
        repeat,
        repeatYearly,
        installments,
        atualParc,
        atualOk,
        planMode,
        fromId,
        toId,
        msgId,
        wishId: params.wish ? String(params.wish) : null,
        groupDescription,
        lines,
        deletedGroupLines,
        groupScope: groupScopeRef.current,
        editRuleId,
        recurrenceScope: recurrenceScopeRef.current,
        viewMonth: params.month ? String(params.month) : null,
        attachNfceNote,
        onSaved: () => {
          bump();
          // v129 — volta para o Fluxo no mês do lançamento (data do
          // vencimento), em vez de cair sempre no mês de hoje.
          // Sem recarregar a página: se for EDIÇÃO e o mês do lançamento
          // for o mesmo de onde veio, VOLTA para o Fluxo que já está
          // aberto — a lista fica na tela e se atualiza sozinha, sem
          // "Carregando...". Só cria um Fluxo novo (com a carga completa)
          // quando o mês mudou ou for lançamento novo.
          const targetMonth = date.slice(0, 7);
          if (editId != null && cameFromMonthRef.current === targetMonth && router.canGoBack()) {
            router.back();
          } else {
            router.navigate({ pathname: '/fluxo', params: { month: targetMonth } });
          }
        },
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 'err');
    } finally {
      setSaving(false);
    }
  };

  const isTransfer = kind === 'TRANSFER';
  const isConsolidated = kind === 'CONSOLIDATED';
  const isPlain = kind === 'EXPENSE' || kind === 'INCOME';
  // v29 — parcela atual (125/360) e quantas parcelas ainda faltam gerar
  const nParc = parseInt(installments, 10);
  const atualParc = parcelaAtual.trim() === '' ? 1 : parseInt(parcelaAtual, 10);
  const atualOk = Number.isInteger(atualParc) && atualParc >= 1 && (!Number.isInteger(nParc) || atualParc <= nParc);
  const restantes = Number.isInteger(nParc) ? (atualOk ? nParc - atualParc + 1 : nParc) : 0;
  const emAndamento = modality === 'PARCELADO' && atualOk && atualParc > 1;
  // v29 — Subcategoria (lançamento manual): a categoria gravada é a sub quando escolhida,
  // senão a principal. Fica escondida quando o lançamento vem de QR code (NF).
  const categoryById = React.useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories]
  );
  const cardById = React.useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const catSel = categoryId ? categoryById.get(categoryId) ?? null : null;
  const catPaiId = catSel ? (catSel.parent_id ?? catSel.id) : null;
  const catPai = catPaiId ? categoryById.get(catPaiId) ?? null : null;
  const subcatOptions = React.useMemo(() => {
    if (!catPaiId) return [] as CategoryOption[];
    const filter = kind === 'INCOME' ? 'CREDIT' : kind === 'EXPENSE' ? 'DEBIT' : 'ANY';
    return categories.filter((c) => c.parent_id === catPaiId && categoryMatchesFilter(c, filter));
  }, [categories, catPaiId, kind]);
  const hasSubcats = subcatOptions.length > 0;
  const isEdit = editId != null;
  /** Edição de grupo: o formulário inclui cabeçalho e linhas. */
  const isEditGroup = isEdit && editKind === 'CONSOLIDATED';

  // v8: filtro dinâmico de categorias por tipo de operação (regra geral)
  const categoryFilter: 'DEBIT' | 'CREDIT' | 'ANY' =
    kind === 'INCOME' ? 'CREDIT' : kind === 'EXPENSE' ? 'DEBIT' : 'ANY';

  // v67 (BUG 5): ao TROCAR Despesa↔Receita, a categoria selecionada que não
  // pertence ao novo tipo é LIMPA — cada direção mostra (e grava) só as
  // categorias dela; categoria BOTH vale para as duas e não é mexida.
  React.useEffect(() => {
    if (kind !== 'EXPENSE' && kind !== 'INCOME') return;
    const dirFilter: 'DEBIT' | 'CREDIT' = kind === 'INCOME' ? 'CREDIT' : 'DEBIT';
    setCategoryId((cur) => {
      if (!cur) return cur;
      const cat = categoryById.get(cur);
      if (!cat) return cur; // ainda não carregou — não mexe
      return categoryMatchesFilter(cat, dirFilter) ? cur : null;
    });
  }, [kind, categoryById]);

  // v9: sugere o mês da fatura ao escolher cartão/data (não sobrescreve escolha manual)
  const selectedCard = cardId ? cardById.get(cardId) ?? null : null;
  React.useEffect(() => {
    if (isEdit || invoiceMonthTouched) return;
    // v26: mês da fatura também para Fixo e Parcelado (despesa e crédito) no cartão
    const hasInvoiceMonth = kind === 'EXPENSE' || (kind === 'INCOME' && modality !== 'AVISTA');
    if (target !== 'CARD' || !selectedCard || !hasInvoiceMonth) {
      setInvoiceMonth(null);
      return;
    }
    setInvoiceMonth(suggestInvoiceMonth(selectedCard.closingDay, date));
  }, [target, cardId, date, kind, modality, isEdit, invoiceMonthTouched, selectedCard]);


  // Escolha separada por tipo (aprovado 2026-12-23): grupos montados das
  // listas que já existem — zero consulta nova. Despesa/Receita:
  // Corrente ⇄ Cartão; Transferência: Corrente ⇄ Poupança (+ tipo da
  // conta original em edição, se for outro).
  const groupsByType = React.useCallback((list: Array<{ id: string; label: string; type?: string }>, prefix = ''): AccountGroup[] => {
    const by = (t: string) => list.filter((a) => (a.type ?? 'CHECKING') === t)
      .map((a) => ({ id: `${prefix}${a.id}`, label: a.label }));
    const groups: AccountGroup[] = [
      { key: 'CHECKING', label: 'Corrente', icon: ICONS.contas, items: by('CHECKING') },
      { key: 'SAVINGS', label: 'Poupança', icon: ICONS.poupanca, beige: true, items: by('SAVINGS') },
      { key: 'CASH', label: 'Dinheiro', icon: '💵', beige: true, items: by('CASH') },
    ];
    const known = new Set(['CHECKING', 'SAVINGS', 'CASH']);
    const other = list.filter((a) => a.type && !known.has(a.type))
      .map((a) => ({ id: `${prefix}${a.id}`, label: a.label }));
    if (other.length) groups.push({ key: 'OTHER', label: 'Conta', icon: ICONS.contas, items: other });
    return groups;
  }, []);
  const destinationGroups = React.useMemo<AccountGroup[]>(() => [
    ...groupsByType(accounts, 'account:'),
    { key: 'CARD', label: 'Cartão', icon: ICONS.cartoes, beige: true, items: cards.map((c) => ({ id: `card:${c.id}`, label: c.label })) },
  ], [accounts, cards, groupsByType]);
  const checkingGroups = React.useMemo<AccountGroup[]>(() => groupsByType(accounts), [accounts, groupsByType]);
  const cardGroups = React.useMemo<AccountGroup[]>(() => [
    { key: 'CARD', label: 'Cartão', icon: ICONS.cartoes, beige: true, items: cards },
  ], [cards]);
  const transferGroups = React.useMemo<AccountGroup[]>(() => groupsByType(transferAccounts), [transferAccounts, groupsByType]);

  // Opções de fatura: mês anterior (retroativo), sugestão e até 6 meses à frente
  const invoiceOptions = React.useMemo(
    () => (invoiceMonth ? buildInvoiceOptions(invoiceMonth) : []),
    [invoiceMonth]
  );
  // Opções de fatura por cartão (linhas do consolidado), prontas por
  // cartão+data — não remontadas a cada tecla dentro do map das linhas.
  const lineInvoiceByCard = React.useMemo(() => {
    const out = new Map<string, { suggested: string; options: Array<{ id: string; label: string }> }>();
    for (const c of cards) {
      const suggested = suggestInvoiceMonth(c.closingDay, date);
      out.set(c.id, { suggested, options: buildInvoiceOptions(suggested) });
    }
    return out;
  }, [cards, date]);

  const onSelectDestination = React.useCallback((id: string | null) => {
    if (id == null) return;
    if (id.startsWith('card:')) {
      setTarget('CARD');
      setCardId(id.slice('card:'.length));
      setInvoiceMonthTouched(false);
    } else {
      setTarget('ACCOUNT');
      setAccountId(id.slice('account:'.length));
    }
  }, []);
  const onSelectInvoiceMonth = React.useCallback((id: string | null) => {
    setInvoiceMonth(id);
    setInvoiceMonthTouched(true);
  }, []);
  const onSelectSubcat = React.useCallback(
    (id: string | null) => setCategoryId(id ?? catPaiId),
    [catPaiId]
  );
  const onRepeatYearly = React.useCallback((v: 'NAO' | 'SIM') => setRepeatYearly(v === 'SIM'), []);

  const saveLabel = isEdit
    ? 'Salvar alterações'
    : isTransfer
      ? 'Transferir'
      : isConsolidated
        ? 'Salvar operação consolidada'
        : modality === 'FIXO'
          ? 'Criar conta fixa'
          : modality === 'PARCELADO'
            ? 'Criar parcelamento'
            : 'Salvar lançamento';

  // Hero verde-escuro do esboço aprovado (mesmo padrão das outras telas):
  // voltar + título + subtítulo (mesma lógica do subtítulo antigo).
  const heroSubtitle = isEdit
    ? `Editando: ${editLabel ?? ''}`
    : dupFrom
      ? `Duplicando: ${dupFrom}`
      : isTransfer
        ? 'Transferência · entre contas'
        : isConsolidated
          ? `Grupo: −${formatBRL(debitTotal)} / +${formatBRL(creditTotal)}`
          : `${ks.label} · ${modality === 'FIXO' ? 'fixo' : modality === 'PARCELADO' ? 'parcelado' : 'à vista'}`;
  const hero = (
    <View className="flex-row items-center gap-3">
      <Pressable
        onPress={() => { if (router.canGoBack()) router.back(); else router.navigate('/'); }}
        accessibilityRole="button"
        accessibilityLabel="Voltar"
        hitSlop={8}
        className="bg-white/20 rounded-full w-11 h-11 items-center justify-center"
      >
        <Text className="text-2xl font-bold text-white leading-7">{ICONS.voltar}</Text>
      </Pressable>
      <View className="flex-1 min-w-0">
        <Text className="text-2xl font-bold text-white" numberOfLines={1}>{isEdit ? 'Alterar lançamento' : 'Novo lançamento'}</Text>
        <Text className="text-sm text-white/85 mt-0.5" numberOfLines={1}>{heroSubtitle}</Text>
      </View>
    </View>
  );

  // v161: edição ainda carregando — mostra "Carregando…" em vez do
  // formulário vazio de "Novo lançamento R$ 0,00".
  if (loadingEdit && editId == null) {
    return (
      <Screen title="Alterar lançamento" subtitle="Carregando lançamento…" accent={ks.solid} accentTextClass={ks.softText}>
        <View className="items-center justify-center py-16">
          <ActivityIndicator size="large" />
          <Text className="mt-3 text-sm text-slate-500">Carregando lançamento…</Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen
      hero={hero}
      footerArea={
        // v132 (item 17): Salvar fixo no rodapé — sempre visível, sem rolar.
        <Button
          label={saveLabel}
          onPress={() => (isEdit ? setConfirmEditOpen(true) : save())}
          loading={saving}
          disabled={saving}
          bg="bg-[#064E3B]"
        />
      }
    >
      <ScrollView showsVerticalScrollIndicator={false}>
        {/* Seletor de tipo por pictogramas (regra geral de design) */}
        <Card className="gap-3">
          <Text className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">{isEditGroup ? 'Edição do grupo' : 'Tipo de operação'}</Text>
          {/* 4 tipos sempre à vista, grade 2x2 — numa linha só,
              Transferência/Consolidado ficavam espremidos. */}
          {isEdit ? null : (
            <View className="flex-row flex-wrap bg-[#e8eef3] border border-[#dbe4ec] rounded-[22px] p-1 gap-1">
              {KIND_KEYS.map((k) => {
                const active = kind === k;
                const dot = k === 'EXPENSE' ? '#e11d48' : k === 'INCOME' ? '#059669' : k === 'CONSOLIDATED' ? '#b45309' : '#64748b';
                return (
                  <Pressable
                    key={k}
                    onPress={() => setKind(k)}
                    accessibilityRole="button"
                    accessibilityLabel={kindTheme[k].label}
                    className={`w-[49.2%] flex-row items-center justify-center gap-1.5 rounded-full py-3 px-1 ${active ? 'bg-white' : ''}`}
                    style={active ? { shadowColor: '#0f172a', shadowOpacity: 0.11, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 } : undefined}
                  >
                    <View style={{ width: 7, height: 7, borderRadius: 99, backgroundColor: dot }} />
                    <Text
                      className={`text-sm ${active ? 'font-extrabold text-slate-900' : 'font-bold text-slate-500'}`}
                      numberOfLines={1}
                    >
                      {kindTheme[k].label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {isPlain && !isEdit ? (
            <>
              <Segmented<Modality>
                value={modality}
                onChange={setModality}
                options={MODALITY_OPTIONS}
                activeBg="bg-[#053f31]"
              />
              {/* v68→v69 "Repetir": SÓ quando for Crédito/Débito E Fixo/Parcelado —
                  AGORA em BOTÕES no esquema de cores do tipo (débito rose /
                  crédito emerald): Semanal → Anual, clique direto. */}
              {modality !== 'AVISTA' ? (
                <>
                  <Text className={`text-sm font-medium ${theme.textMuted}`}>Intervalo entre parcelas</Text>
                  <RepeatButtons value={repeat} onChange={setRepeat} tone={kind === 'INCOME' ? 'emerald' : 'rose'} />
                </>
              ) : null}
              {modality === 'PARCELADO' ? (
                <>
                  {/* v11 (Req 4): modos migrados da tela Parcelamentos ("Novo plano" extinto) */}
                  <Segmented<'NAO' | 'SIM'>
                    value={repeatYearly ? 'SIM' : 'NAO'}
                    onChange={onRepeatYearly}
                    options={REPEAT_YEARLY_OPTIONS}
                    activeBg="bg-[#053f31]"
                  />
                  <Segmented<'DIVIDE_TOTAL' | 'FIXED_PER_MONTH'>
                    value={planMode}
                    onChange={setPlanMode}
                    options={PLAN_MODE_OPTIONS}
                    activeBg="bg-[#053f31]"
                  />
                </>
              ) : null}
            </>
          ) : null}
          {isEdit && editAntecipacao ? (
            <Text className="text-xs text-slate-600 bg-slate-100 rounded-lg px-2.5 py-2">
              {`Antecipação: ${editAntecipacao.qtd} parcela(s)${
                editAntecipacao.descontoCents > 0
                  ? ` · desconto ${formatBRL(editAntecipacao.descontoCents)}`
                  : editAntecipacao.descontoCents < 0
                    ? ` · acréscimo ${formatBRL(-editAntecipacao.descontoCents)}`
                    : ''
              }. As parcelas antecipadas saíram do parcelamento — excluir este lançamento não as devolve.`}
            </Text>
          ) : null}

          <View className="flex-row items-center gap-3">
            <View className="flex-1">
              {isConsolidated ? null : (
                <MoneyInput
                  label={modality === 'PARCELADO' && planMode === 'FIXED_PER_MONTH' ? 'Valor da parcela' : emAndamento && planMode === 'DIVIDE_TOTAL' ? 'Valor total restante' : 'Valor'}
                  cents={cents}
                  onChangeCents={setCents}
                  // v132 (item 17): na edição o teclado não abre sozinho — só
                  // quando o usuário tocar num campo.
                  autoFocus={!isEdit}
                  accentTextClass={kind === 'EXPENSE' ? 'text-rose-600' : kind === 'INCOME' ? 'text-emerald-600' : 'text-slate-500'}
                  large
                />
              )}
            </View>
            {kind === 'EXPENSE' && modality === 'AVISTA' && !isEdit ? (
              <Pressable
                onPress={() => {
                  setScannerError(null);
                  setScannerOpen(true);
                }}
                accessibilityLabel="Escanear QR Code da NFC-e"
                className="bg-[#fdf3df] border border-[#ecd9ae] rounded-2xl w-[58px] h-[58px] items-center justify-center self-end gap-0.5"
              >
                <QrGlyph size={24} color="#92400e" />
                <Text className="text-[9px] font-extrabold text-[#92400e]">NFC-e</Text>
              </Pressable>
            ) : null}
          </View>
          <TextField
            label={isTransfer ? 'Descrição (opcional)' : isConsolidated ? 'Descrição do grupo' : 'Descrição'}
            value={isConsolidated ? groupDescription : description}
            onChangeText={isConsolidated ? setGroupDescription : setDescription}
            placeholder={
              isTransfer ? 'Ex.: Guardando na poupança' : isConsolidated ? 'Ex.: Feira + farmácia do mês' : 'Ex.: Mercado da esquina'
            }
          />
          {/* v69: banner da mensagem bancária preenchida (débito/crédito) */}
          {msgInfo ? (
            <Text className={`text-xs rounded-lg px-2.5 py-2 ${msgInfo.kind === 'CREDIT' ? 'text-emerald-700 bg-emerald-50' : 'text-rose-700 bg-rose-50'}`}>
              💬 Mensagem bancária ({msgInfo.kind === 'CREDIT' ? 'entrada' : 'saída'}{msgInfo.sender ? ` · ${msgInfo.sender}` : ''}) — ao salvar, sai da lista de mensagens.
            </Text>
          ) : null}
          <DateField label="Data de vencimento" value={date} onChange={setDate} extenso />
          {/* v10: no CONSOLIDADO o campo "Categoria (opcional)" foi REMOVIDO de vez —
              fica apenas para despesa/receita (a transferência nunca teve).
              v100: com NF o campo aparece — a categoria do lançamento é a do
              CNPJ (lembrada depois da 1ª nota) e o split por item cuida das
              subcategorias. */}
          {!isTransfer && !isConsolidated ? (
            <CategorySelect
              label={
                // v94 — o filtro já vinha por direção (v67); o rótulo passa a
                // dizer a direção: "Categoria de despesa" / "Categoria de
                // receita" para deixar claro EXATAMENTE o que está aparecendo.
                kind === 'INCOME'
                  ? 'Categoria de receita'
                  : kind === 'EXPENSE'
                  ? 'Categoria de despesa'
                  : 'Categoria (opcional)'
              }
              categories={categories}
              value={catPaiId}
              onChange={setCategoryId}
              filter={categoryFilter}
              allowEmpty
              onlyParents
            />
          ) : null}
          {!isTransfer && !isConsolidated && !nfceNote && hasSubcats ? (
            <SubcategorySelect
              label="Subcategoria (opcional)"
              parent={catPai}
              items={subcatOptions}
              value={catSel?.parent_id ? catSel.id : null}
              onChange={onSelectSubcat}
            />
          ) : null}
          {/* A conta do grupo vale para todas as linhas à vista e as linhas em conta. */}
          {isConsolidated ? (
            <AccountSelect
              label="Conta do grupo"
              groups={checkingGroups}
              selectedId={accountId}
              onSelect={setAccountId}
            />
          ) : null}
          {/* v41: nota lida exige DESPESA — em outro tipo ela fica na tela NFC-e */}
        {/* ---------- TRANSFERÊNCIA ---------- */}
        {isTransfer ? (
          <View className="gap-3">
            <AccountSelect label="De (origem)" groups={transferGroups} selectedId={fromId} onSelect={setFromId} />
            <AccountSelect label="Para (destino)" groups={transferGroups} selectedId={toId} onSelect={setToId} />
          </View>
        ) : null}

        {/* ---------- DESPESA/RECEITA: destino e parcelas ---------- */}
        {isPlain ? (
          <View className="gap-3">
            {isEdit ? (
              <>
                <Text className={`text-sm font-medium ${theme.textMuted}`}>Destino</Text>
                {target === 'CARD' ? (
                  <>
                    <Text className="text-sm font-semibold text-slate-900">
                      {`Cartão · ${selectedCard?.label ?? 'cartão'}`}
                    </Text>
                    <Text className="text-xs text-slate-500 -mt-1">
                      No cartão, o destino não muda neste lançamento — a fatura não deixa.
                    </Text>
                    <Select
                      label="Mês da fatura"
                      items={invoiceOptions}
                      selectedId={invoiceMonth}
                      onSelect={onSelectInvoiceMonth}
                    />
                  </>
                ) : (
                  <AccountSelect label="Conta" groups={checkingGroups} selectedId={accountId} onSelect={setAccountId} />
                )}
              </>
            ) : (
              <>
                <AccountSelect
                  label="Destino"
                  groups={destinationGroups}
                  selectedId={
                    target === 'CARD'
                      ? cardId
                        ? `card:${cardId}`
                        : null
                      : accountId
                        ? `account:${accountId}`
                        : null
                  }
                  selectedLabel={
                    target === 'CARD'
                      ? cardId
                        ? `Cartão · ${selectedCard?.label ?? 'cartão'}`
                        : null
                      : accountId
                        ? `Conta · ${accounts.find((a) => a.id === accountId)?.label ?? 'conta'}`
                        : null
                  }
                  onSelect={onSelectDestination}
                />
                {target === 'CARD' ? (
                  <View className="gap-1">
                    {modality === 'AVISTA' || modality === 'FIXO' || modality === 'PARCELADO' ? (
                      <>
                        <Select
                          label="Mês da fatura"
                          items={invoiceOptions}
                          selectedId={invoiceMonth}
                          onSelect={onSelectInvoiceMonth}
                        />
                      </>
                    ) : null}
                  </View>
                ) : null}
              </>
            )}
            {modality === 'PARCELADO' ? (
              <>
                {/* v52: Nº de parcelas e Parcela atual LADO A LADO (mesmo formato do consolidado) */}
                <View className="flex-row gap-3">
                  <View className="flex-1">
                    <TextField
                      label="Nº de parcelas"
                      value={installments}
                      onChangeText={setInstallments}
                      keyboardType="numeric"
                      placeholder="Ex.: 12"
                    />
                  </View>
                  {!isEdit ? (
                    <View className="flex-1">
                      <TextField
                        label="Parcela atual"
                        value={parcelaAtual}
                        onChangeText={(t) => setParcelaAtual(t.replace(/\D/g, ''))}
                        keyboardType="numeric"
                        placeholder="1"
                      />
                    </View>
                  ) : null}
                </View>
                {emAndamento ? (
                  <Text className="text-xs font-semibold text-slate-600 -mt-1">
                    Começa na parcela {atualParc}/{nParc} · {restantes} parcela(s) restante(s)
                  </Text>
                ) : null}
                {/* v11 (Req 4): no modo "Parcela fixa" o total é calculado automaticamente.
                    v17 (melhoria 1): em AMBOS os modos o valor de cada parcela fica
                    visível — em "Dividir total" é o cálculo exato (resto na última). */}
                {planMode === 'FIXED_PER_MONTH' ? (
                  <Text className="text-xs text-slate-500 -mt-1">
                    Total {emAndamento ? 'restante' : 'do parcelamento'}: {formatBRL(cents * restantes)} em {restantes} parcela(s) · cada parcela: {formatBRL(cents)}
                  </Text>
                ) : Number.isInteger(nParc) && nParc >= 2 && restantes >= 1 && cents > 0 ? (
                  <InstallmentPreview totalCents={cents} count={restantes} className="text-xs font-semibold text-emerald-700 bg-emerald-50 rounded-lg px-2.5 py-1.5 -mt-1" />
                ) : null}
              </>
            ) : null}
            {kind === 'INCOME' && target === 'CARD' && modality === 'AVISTA' ? (
              <Text className="text-xs text-rose-600">
                Receita à vista só em conta. No cartão, use Fixo ou Parcelado.
              </Text>
            ) : null}
          </View>
        ) : null}
          {nfceNote && !isPlain ? (
            <Text className="text-xs text-amber-700 bg-amber-50 rounded-lg px-2.5 py-2">
              🧾 Nota lida ({nfceNote.storeName ?? 'loja'} · {formatBRL(nfceNote.totalCents ?? 0)}) só é lançada em DESPESA — em outro tipo ela fica na tela NFC-e para revisão.
            </Text>
          ) : null}
        </Card>


        {/* v103 — ITENS DA NOTA LIDA (QR). RECOLHIDO por padrão; no padrão da
            "fechinha" do app (ajustes:42-74). O aviso de Fixo/Parcelado fica
            FORA do card, sempre visível mesmo recolhido. */}
        {nfceNote && kind === 'EXPENSE' && !isEdit ? (
          <View className="mt-3 gap-2">
            <Pressable
              onPress={() => setItemsOpen((v) => !v)}
              accessibilityRole="button"
              accessibilityLabel={`${itemsOpen ? 'Recolher' : 'Expandir'} itens da nota fiscal`}
              className="flex-row items-center gap-2 bg-white border border-slate-200 rounded-2xl px-3 py-3"
            >
              <CountBadge count={nfceNote.items.length} open={itemsOpen} />
              <View className="flex-1">
                <Text className="text-sm font-bold uppercase tracking-wide text-slate-800">
                  Itens da nota fiscal (NFC-e)
                </Text>
              </View>
            </Pressable>
            {itemsOpen ? (
              <Card className="gap-2">
                {nfceNote.items.map((it) => (
                  <View key={it.id} className="rounded-xl border border-slate-200 p-2.5 gap-1">
                    <View className="flex-row justify-between gap-2">
                      <Text className="text-sm font-semibold text-slate-800 flex-1" numberOfLines={2}>
                        {it.lineNumber}. {it.description ?? '(sem descrição)'}
                      </Text>
                      <Text className="text-sm font-bold text-slate-700">
                        {it.totalCents != null ? formatBRL(it.totalCents) : '—'}
                      </Text>
                    </View>
                    <Text className="text-xs text-slate-500">
                      Qtde: {it.qty ?? '—'} {it.unitOriginal ?? ''}
                      {it.productName ? ` · produto: ${it.productName}` : ''}
                      {it.totalCents == null ? ' · valor não lido' : ''}
                    </Text>
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className={`text-xs px-1.5 py-0.5 rounded ${nfceMatchBadge(it).cls}`}>
                        {nfceMatchBadge(it).text}
                      </Text>
                      {it.stockApplied ? (
                        <Text className="text-xs text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded font-semibold">
                          já no estoque
                        </Text>
                      ) : it.productId ? (
                        <Text className="text-xs text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded font-semibold">
                          classificado (estoque via Catálogo)
                        </Text>
                      ) : (
                        <Text className="text-xs text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded font-semibold">
                          classificar no Catálogo
                        </Text>
                      )}
                    </View>
                  </View>
                ))}
              </Card>
            ) : null}
            {modality !== 'AVISTA' ? (
              <Text className="text-xs text-amber-700 bg-amber-50 rounded-lg px-2.5 py-2">
                Em Fixo/Parcelado a nota NÃO é anexada nem aplica estoque — salve em À vista para vincular a nota aos itens.
              </Text>
            ) : null}
          </View>
        ) : null}

        {/* ---------- CONSOLIDADO: linhas (débito/crédito, modalidade, descrição, valor e categoria). ---------- */}
        {isConsolidated ? (
          <Card className="gap-3 mt-3">
            <View className="flex-row justify-between items-center">
              <Text className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">Linhas do grupo</Text>
            </View>
            {/* v167: o cabeçalho não mostra mais os totais −/+ (eram do esquema
                das linhas e não batiam com o mês) — fica só o Saldo do grupo
                (v161), o valor do Fluxo. Na criação, os totais seguem no
                subtítulo da tela ("Grupo: −… / +…"). */}
            {isEditGroup && groupMonthSaldo ? (
              <LinearGradient
                colors={['#F6E7BE', '#EFD9A0']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={{ borderRadius: 20, borderWidth: 1.5, borderColor: '#D9B96A', padding: 16 }}
              >
                <View className="flex-row justify-between items-center">
                  <Text className="text-[11px] font-extrabold uppercase tracking-wider text-[#92400e]">Saldo do grupo</Text>
                  <View className="rounded-full bg-[#92400e] px-3 py-1 shrink-0">
                    <Text className="text-xs font-extrabold text-white" numberOfLines={1}>{monthLabel(groupMonthSaldo.month).replace('. de ', '/')}</Text>
                  </View>
                </View>
                <Text
                  className={`text-[38px] leading-[46px] font-extrabold tracking-tight mt-1 ${
                    (saldoComposicao.length ? saldoComposicaoTotal : creditTotal - debitTotal) > 0 ? 'text-[#064E3B]' : (saldoComposicao.length ? saldoComposicaoTotal : creditTotal - debitTotal) < 0 ? 'text-[#7F1D1D]' : 'text-slate-500'
                  }`}
                >
                  {(saldoComposicao.length ? saldoComposicaoTotal : creditTotal - debitTotal) < 0 ? '−' : (saldoComposicao.length ? saldoComposicaoTotal : creditTotal - debitTotal) > 0 ? '+' : ''}
                  <Text className="text-xl">R$ </Text>
                  {formatBRL(Math.abs(saldoComposicao.length ? saldoComposicaoTotal : creditTotal - debitTotal)).replace('R$', '').trim()}
                </Text>
                {saldoComposicao.length > 0 ? (
                  <View className="border-t border-dashed border-[#D9B96A] mt-2 pt-2 gap-1">
                    {saldoComposicao.map((l) => (
                      <View key={l.key} className="flex-row justify-between items-center gap-3">
                        <Text className="text-sm text-[#57534e] flex-1" numberOfLines={1}>{l.nome}</Text>
                        <Text className="text-sm font-bold text-slate-700">
                          {l.dir === 'CREDIT' ? '+' : '−'}{formatBRL(l.cents)}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}
              </LinearGradient>
            ) : null}
            {lines.map((l) => {
              const isOpen = l.key === openLineKey;
              const destinationLocked =
                l.persistedKind === 'FIXO' ||
                (l.persistedKind === 'PARCELADO' && (l.pendingInstallments ?? 0) === 0);
              return isOpen ? (
                <View key={l.key} className="gap-2 rounded-[18px] border-[1.5px] border-[#D9B96A] bg-[#FFFBEB] p-3.5">
                  <View className="flex-row items-center justify-between">
                    <Text className="text-base font-extrabold text-slate-700 flex-1" numberOfLines={1}>{l.description.trim() || (l.modality === 'PARCELADO' ? 'Parcelamento' : l.modality === 'FIXO' ? 'Conta fixa' : 'Linha à vista')}</Text>
                    {lines.length > 1 ? (
                      <Pressable
                        onPress={() => removeLine(l.key)}
                        accessibilityLabel="Remover linha"
                        className="rounded-full bg-[#f7ead2] border border-[#ecd9ae] px-2.5 py-1"
                      >
                        <Text className="text-[11px] font-extrabold text-[#92400e]">remover</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {l.persistedKind === 'PARCELADO' && (l.pendingInstallments ?? 0) === 0 ? (
                    <Text className="text-sm text-slate-600">
                      Valor: {formatBRL(l.cents)} · sem parcelas em aberto.
                    </Text>
                  ) : (
                    <MoneyInput
                      label={l.modality === 'PARCELADO' && (l.planMode === 'FIXED_PER_MONTH' || l.persistedKind === 'PARCELADO') ? 'Valor da parcela' : l.modality === 'PARCELADO' ? (lineStartSeq(l) > 1 ? 'Valor restante' : 'Valor total') : l.modality === 'FIXO' ? 'Valor da conta fixa' : 'Valor'}
                      cents={l.cents}
                      onChangeCents={(c) => updateLine(l.key, { cents: c })}
                      accentTextClass={l.dir === 'DEBIT' ? 'text-rose-600' : 'text-emerald-600'}
                      large
                    />
                  )}
                  {/* v10: alternância EXPLÍCITA — Débito e Crédito sempre visíveis.
                      v67 (BUG 5): trocar o lado LIMPA a categoria da linha que
                      não pertence ao novo lado (cada direção com a sua lista). */}
                  {l.persistedKind === 'FIXO' || l.persistedKind === 'PARCELADO' ? null : (
                    <Segmented<'DEBIT' | 'CREDIT'>
                      value={l.dir}
                      onChange={(v) => {
                        const cat = l.categoryId ? categoryById.get(l.categoryId) : undefined;
                        const keep = !l.categoryId || (cat ? categoryMatchesFilter(cat, v) : true);
                        updateLine(l.key, { dir: v, categoryId: keep ? l.categoryId : null });
                      }}
                      options={LINE_DIR_OPTIONS}
                      activeBg="bg-[#053f31]"
                    />
                  )}
                  {/* v10: modalidade da linha — mesmo comportamento das outras formas */}
                  {l.persistedKind ? null : (
                    <Segmented<'AVISTA' | 'FIXO' | 'PARCELADO'>
                      value={l.modality}
                      onChange={(v) => updateLine(l.key, { modality: v })}
                      options={MODALITY_OPTIONS}
                      activeBg="bg-[#053f31]"
                    />
                  )}
                  {/* v21 (melhoria 1): CÁLCULO da linha parcelada — Dividir total
                      ou Parcela fixa (as mesmas opções do Parcelado simples) */}
                  {l.modality === 'PARCELADO' ? (
                    l.persistedKind === 'PARCELADO' && (l.pendingInstallments ?? 0) === 0 ? (
                      <Text className="text-sm font-medium text-slate-600">
                        Cálculo: {l.planMode === 'DIVIDE_TOTAL' ? 'Dividir total' : 'Parcela fixa'} · sem parcelas em aberto.
                      </Text>
                    ) : (
                      <Segmented<'DIVIDE_TOTAL' | 'FIXED_PER_MONTH'>
                        value={l.planMode}
                        onChange={(v) => updateLine(l.key, { planMode: v })}
                        options={PLAN_MODE_OPTIONS}
                        activeBg="bg-[#053f31]"
                      />
                    )
                  ) : null}
                  <View className="flex-row items-center gap-1.5">
                    <View className="flex-1">
                      <TextField
                        label="Descrição da linha"
                        value={l.description}
                        onChangeText={(v) => updateLine(l.key, { description: v })}
                        placeholder="Ex.: Feira, Farmácia, Salário extra…"
                      />
                    </View>
                  </View>
                  {/* v10 (Req 4): CATEGORIA na linha — vale para DÉBITO e para CRÉDITO */}
                  <CategorySelect
                    label="Categoria"
                    categories={categories}
                    value={l.categoryId}
                    onChange={(v) => updateLine(l.key, { categoryId: v })}
                    filter={l.dir === 'DEBIT' ? 'DEBIT' : 'CREDIT'}
                    allowEmpty
                  />
                  {l.modality === 'PARCELADO' ? (
                    <>
                      {l.persistedKind === 'PARCELADO' && (l.pendingInstallments ?? 0) === 0 ? (
                        <Text className="text-sm text-slate-600">
                          Parcelas: {l.parcelas} · sem parcelas em aberto.
                        </Text>
                      ) : (
                        <View className="flex-row gap-3">
                          <View className="flex-1">
                            <TextField
                              label="Número de parcelas"
                              value={l.parcelas}
                              onChangeText={(v) => updateLine(l.key, { parcelas: v })}
                              keyboardType="numeric"
                              placeholder="Ex.: 12"
                            />
                          </View>
                          {!l.persistedId ? (
                            <View className="flex-1">
                              <TextField
                                label="Parcela atual"
                                value={l.parcelaAtual ?? ''}
                                onChangeText={(t) => updateLine(l.key, { parcelaAtual: t.replace(/\D/g, '') })}
                                keyboardType="numeric"
                                placeholder="1"
                              />
                            </View>
                          ) : null}
                        </View>
                      )}
                      {/* v17 (melhoria 1): "Dividir total" mostra o VALOR EXATO de
                          cada parcela enquanto o usuário digita (resto na última).
                          v21 (melhoria 1): na linha do consolidado vale para os DOIS
                          modos (Dividir total e Parcela fixa). */}
                      {(() => {
                        const nTotal = parseInt(l.parcelas, 10);
                        if (!Number.isInteger(nTotal) || nTotal < 2 || l.cents <= 0) return null;
                        // v52: com "Parcela atual" > 1 só as parcelas restantes entram na conta
                        // v167: linha já salva — o campo é a PARCELA DO MÊS e o que se
                        // redivide é o RESTANTE (valor do mês × em aberto); na
                        // criação segue o total com a parcela atual.
                        const n = l.persistedKind === 'PARCELADO' ? (l.pendingInstallments ?? 0) : nTotal - lineStartSeq(l) + 1;
                        if (n < 1) return null;
                        if (l.planMode === 'FIXED_PER_MONTH') {
                          return (
                            <Text className="text-[13px] text-[#92400e] bg-[#F5EEDD] border border-[#E7DCC3] rounded-xl px-3 py-2.5">
                              Total do parcelamento: {formatBRL(l.cents * n)} em {n} parcela(s) · cada parcela: {formatBRL(l.cents)}
                            </Text>
                          );
                        }
                        return <InstallmentPreview totalCents={l.persistedKind === 'PARCELADO' ? l.cents * n : l.cents} count={n} className="text-[13px] text-[#92400e] bg-[#F5EEDD] border border-[#E7DCC3] rounded-xl px-3 py-2.5" />;
                      })()}
                    </>
                  ) : null}
                  {/* v69: "Repetir" da LINHA (Fixo/Parcelado) — BOTÕES com o
                      esquema de cores da direção (débito rose / crédito emerald).
                      v165: linha já salva não mostra mais o texto só de leitura;
                      os botões continuam só para linhas novas. */}
                  {l.modality !== 'AVISTA' && (!l.persistedKind || l.persistedKind === 'PARCELADO') ? (
                    <>
                      <Text className={`text-sm font-medium ${theme.textMuted}`}>Intervalo entre parcelas</Text>
                      <RepeatButtons
                        value={l.repeat}
                        onChange={(v) => updateLine(l.key, { repeat: v })}
                        tone={l.dir === 'CREDIT' ? 'emerald' : 'rose'}
                      />
                    </>
                  ) : null}
                  {l.modality === 'PARCELADO' ? (
                    <>
                      <Segmented<'NAO' | 'SIM'>
                        value={l.repeatYearly ? 'SIM' : 'NAO'}
                        onChange={(v) => updateLine(l.key, { repeatYearly: v === 'SIM' })}
                        options={REPEAT_YEARLY_OPTIONS}
                        activeBg="bg-[#053f31]"
                      />
                      {l.persistedKind === 'PARCELADO' && (l.pendingInstallments ?? 0) === 0 && !l.repeatYearly ? (
                        <Text className="text-xs text-slate-500">
                          Este parcelamento já terminou — por isso não aparece no Fluxo. Ligue “Repetir todo ano” para ele voltar no próximo ciclo.
                        </Text>
                      ) : null}
                    </>
                  ) : null}
                  {/* v13 (bug 1.C): DESTINO da linha Fixo/Parcelado — conta do grupo
                      ou CARTÃO DE CRÉDITO (as parcelas/ocorrências vão para a fatura).
                      v165: destino travado não mostra mais o texto só de leitura;
                      o seletor continua só para linhas com destino destravado. */}
                  {l.modality !== 'AVISTA' ? (
                    <>
                      {destinationLocked ? null : (<>
                        <Text className={`text-sm font-medium ${theme.textMuted}`}>Destino</Text>
                        <Segmented<'ACCOUNT' | 'CARD'>
                          value={l.target}
                          onChange={(v) => updateLine(l.key, { target: v, invoiceMonth: null })}
                          options={LINE_TARGET_OPTIONS}
                          activeBg="bg-[#053f31]"
                        />
                      </>)}
                      {l.target === 'CARD' && !destinationLocked ? (
                        <AccountSelect
                          label="Cartão de crédito (destino da linha)"
                          groups={cardGroups}
                          selectedId={l.cardId}
                          onSelect={(id) => updateLine(l.key, { cardId: id, invoiceMonth: null })}
                        />
                      ) : null}
                      {/* v26: "Mês da fatura" também para linhas Fixo/Parcelado no cartão */}
                      {l.target === 'CARD' && l.cardId && l.persistedKind ? (
                        <Text className="text-xs text-slate-500">
                          A fatura das ocorrências/parcelas existentes acompanha as respectivas datas de vencimento.
                        </Text>
                      ) : l.target === 'CARD' && l.cardId ? (() => {
                        const lc = l.cardId ? cardById.get(l.cardId) : undefined;
                        const invoice = l.cardId ? lineInvoiceByCard.get(l.cardId) : undefined;
                        if (!lc || !invoice) return null;
                        const chosen = l.invoiceMonth ?? invoice.suggested;
                        const opts = invoice.options;
                        return (
                          <>
                            <Select
                              label="Mês da fatura"
                              items={opts}
                              selectedId={chosen}
                              onSelect={(id) => updateLine(l.key, { invoiceMonth: id })}
                            />
                            <Text className="text-xs text-slate-500 -mt-1">
                              Sugerido pelo fechamento do cartão ({lc.closingDay}).{' '}
                              {l.modality === 'FIXO'
                                ? 'Fixo: vale para todos os meses (mesmo deslocamento).'
                                : 'Parcelado: é a fatura da 1ª parcela; as demais seguem mês a mês.'}
                            </Text>
                          </>
                        );
                      })() : null}
                    </>
                  ) : null}
                </View>
              ) : (
                // v9: linha RETRAÍDA (sanfona) — toque para reabrir
                <Pressable
                  key={l.key}
                  onPress={() => setOpenLineKey(l.key)}
                  accessibilityRole="button"
                  accessibilityLabel={`Abrir linha ${l.description || 'sem descrição'}`}
                  className="rounded-2xl border border-slate-200 bg-white px-3 py-3 flex-row items-center gap-2"
                >
                  <Text className={`text-sm font-bold ${l.dir === 'DEBIT' ? 'text-rose-600' : 'text-emerald-600'}`}>
                    {l.dir === 'DEBIT' ? ICONS.despesa : ICONS.receita}
                  </Text>
                  <Text className="text-sm text-slate-700 flex-1" numberOfLines={1}>
                    {l.description.trim() || 'Linha sem descrição'}
                  </Text>
                  {l.modality === 'FIXO' ? (
                    <Text className="text-xs text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded font-semibold">FIXA</Text>
                  ) : null}
                  {l.modality === 'PARCELADO' ? (
                    <Text className="text-xs text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded font-semibold">{l.parcelas}x</Text>
                  ) : null}
                  {l.modality !== 'AVISTA' && l.target === 'CARD' ? (
                    <Text className="text-xs text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded font-semibold">
                      {ICONS.cartoes} {(l.cardId ? cardById.get(l.cardId)?.label : undefined) ?? 'CARTÃO'}
                    </Text>
                  ) : null}
                  <Text className={`text-sm font-bold ${l.dir === 'DEBIT' ? 'text-rose-600' : 'text-emerald-600'}`}>
                    {l.dir === 'DEBIT' ? '−' : '+'}
                    {formatBRL(l.cents)}
                  </Text>
                  {lines.length > 1 ? (
                    <Pressable
                      onPress={() => removeLine(l.key)}
                      accessibilityLabel="Remover linha"
                      className="rounded-lg bg-slate-100 px-2 py-1"
                    >
                      <Text className="text-xs font-bold text-slate-500">✕</Text>
                    </Pressable>
                  ) : null}
                  <Text className="text-slate-400">{ICONS.expandir}</Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={addLine}
              accessibilityRole="button"
              accessibilityLabel="Adicionar linha"
              className="border-[1.5px] border-dashed border-[#d9b96a] bg-[#fdf8ec] rounded-2xl py-2.5 items-center"
            >
              <Text className="text-sm font-extrabold text-[#92400e]">＋ Adicionar linha</Text>
            </Pressable>
            {fixoCount > 0 || parceladoCount > 0 ? (
              <Text className="text-[13px] text-slate-500">
                Resumo: {avistaComValor} linha(s) à vista no grupo
                {fixoCount ? ` · ${fixoCount} conta(s) fixa(s)` : ''}
                {parceladoCount ? ` · ${parceladoCount} parcelamento(s)` : ''}.
              </Text>
            ) : null}
          </Card>
        ) : null}

        {editId && editIsRecurrence && !editParentId && target === 'ACCOUNT' ? (
          <View className="mt-4">
            <Button
              label="Transformar em consolidado"
              loading={transformando}
              bg="bg-[#064E3B]"
              onPress={async () => {
                setTransformando(true);
                try {
                  const headerId = await services.monthGroup.transformOccurrence(editId);
                  bump();
                  router.replace({ pathname: '/grupo-mes/[id]', params: { id: headerId } });
                } catch (err) {
                  showToast(err instanceof Error ? err.message : String(err), 'err');
                } finally {
                  setTransformando(false);
                }
              }}
            />
            <Text className="text-xs text-slate-500 mt-1.5">
              Vale só para este lançamento: ele vira o card consolidado deste mês e você adiciona juros, multa ou um acordo dentro. Os outros meses continuam unitários.
            </Text>
          </View>
        ) : null}
      </ScrollView>

      <NfceScannerModal
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={ingestNfce}
        busy={scanning}
        errorMessage={scannerError}
        // v41: a nota NÃO registra sozinha — vem para o formulário
        bottomHint="A nota vem para este formulário: você escolhe categoria, pagamento e o estoque antes de salvar."
      />

      {/* v21 (bug 4): confirmação da ALTERAÇÃO antes de gravar */}
      <ScopeConfirmDialog
        visible={confirmEditOpen}
        title="Confirmar alterações?"
        tone={kind === 'INCOME' ? 'income' : 'expense'}
        message={
          editIsRecurrence && editRuleId
            ? `"${editLabel ?? (description || 'Conta fixa')}" é uma conta fixa. Alterar só este lançamento ou também os próximos? Na opção "Este e os próximos", o mês já pago fica onde está.`
            : grupoComEscopo
              ? `"${groupDescription.trim() || 'Consolidado'}" tem linhas fixas ou parceladas. Alterar só este mês (os próximos seguem o normal) ou também os próximos?`
              : `As mudanças em "${editLabel ?? (description || 'lançamento')}" serão gravadas.`
        }
        oneLabel={grupoComEscopo ? 'Só este mês' : editIsRecurrence && editRuleId ? 'Só este lançamento' : undefined}
        fromHereLabel={grupoComEscopo || (editIsRecurrence && editRuleId) ? 'Este e os próximos' : undefined}
        confirmLabel={grupoComEscopo || (editIsRecurrence && editRuleId) ? undefined : 'Salvar alterações'}
        onChoose={
          grupoComEscopo
            ? (s) => { groupScopeRef.current = s; save(); }
            : editIsRecurrence && editRuleId
              ? (s) => { recurrenceScopeRef.current = s; save(); }
              : undefined
        }
        onConfirm={grupoComEscopo || (editIsRecurrence && editRuleId) ? undefined : save}
        onClose={() => setConfirmEditOpen(false)}
      />
    </Screen>
  );
}
