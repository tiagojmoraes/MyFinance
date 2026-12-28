import { displayProductName } from './productName';
import { ymdToBr } from './dates';
import type { CestaEscolhida, CestaItem } from './listaCesta';
import type { ListaCompraOffer, ListaCompraProduct } from '../services/PantryService';

/** Chave do andamento no aparelho de quem compra (e no link sincronizado). */
export function listaStorageKey(listId: string): string {
  return `myfinance-lista-${listId}`;
}

export interface ListaHtmlInput {
  listId: string;
  listName: string;
  updatedAt: string;
  cesta: CestaEscolhida;
  /** Catálogo inteiro classificado, para incluir item na hora no HTML. */
  catalog?: ListaCompraProduct[];
}

type HtmlUnit = 'kg' | 'L' | 'un';

interface HtmlItem {
  id: string;
  name: string;
  category: string;
  ref: string;
  qty: number;
  unit: HtmlUnit;
  /** Preço por kg/L/un em reais; null = preencher na loja. */
  price: number | null;
  /** Preço da última compra: referência pra destacar o ajuste de hoje. */
  lastPrice: number | null;
  predictedCents: number;
  missing: boolean;
}

interface HtmlCatalogEntry {
  id: string;
  name: string;
  category: string;
  unit: HtmlUnit;
  /** Último preço conhecido (loja escolhida ou menor em outro lugar). */
  price: number | null;
  ref: string;
}

interface HtmlStore {
  label: string;
  chosen: boolean;
  /** productId -> última compra naquele lugar. */
  prices: Record<string, { price: number; date: string }>;
}

function unitOf(p: ListaCompraProduct): HtmlUnit {
  const dim = p.baseUnit ?? p.dim ?? 'UN';
  return dim === 'G' ? 'kg' : dim === 'ML' ? 'L' : 'un';
}

function priceOf(offer: ListaCompraOffer, unit: HtmlUnit): number {
  return (unit === 'un' ? offer.unitPriceBaseCents : offer.unitPriceBaseCents * 1000) / 100;
}

function categoryOf(p: ListaCompraProduct): string {
  return p.categoryName ?? 'Sem categoria';
}

/** Nome curto do lugar pra tela: razão social inteira não cabe nem ajuda. */
function shortStore(name: string): string {
  const clean = name.replace(/[-–]/g, ' ').replace(/\b(LTDA|S\/?A|EIRELI|ME|EPP)\b/gi, '')
    .replace(/\s+/g, ' ').trim();
  const words = clean.split(' ').filter((w) =>
    !/^(supermercados?|distribuidora|comercio|comércio|de|do|da|dos|das|boa|vista|brasil)$/i.test(w));
  const all = words.length ? words : clean.split(' ');
  const picked = all[0].length <= 3 && all[0] === all[0].toUpperCase()
    ? all.slice(0, 1) : all.slice(0, 2);
  return picked.map((w) => w.length <= 3 && w === w.toUpperCase()
    ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
}

const offerStoreKey = (o: ListaCompraOffer) => `${o.cnpj ?? '_'}::${o.storeName}`;

function lowestOffer(p: ListaCompraProduct): ListaCompraOffer | null {
  return p.offers.slice().sort((a, b) =>
    a.unitPriceBaseCents - b.unitPriceBaseCents
    || (a.date < b.date ? 1 : -1))[0] ?? null;
}

function toHtmlItem(item: CestaItem): HtmlItem {
  const p = item.product;
  const unit = unitOf(p);
  const qty = unit === 'un' ? p.qtyBase : p.qtyBase / 1000;
  // Na lista, o valor que nasce é o menor preço conhecido do item;
  // a aba Por estabelecimento diz onde esse preço foi visto.
  const offer = lowestOffer(p);
  return {
    id: p.productId,
    name: displayProductName(p.name),
    category: categoryOf(p),
    ref: offer
      ? `última no ${shortStore(offer.storeName)}${offer.date ? ` · ${ymdToBr(offer.date)}` : ''}`
      : 'preencher o preço de hoje',
    qty,
    unit,
    price: offer ? priceOf(offer, unit) : null,
    lastPrice: offer ? priceOf(offer, unit) : null,
    predictedCents: offer ? Math.round(p.qtyBase * offer.unitPriceBaseCents) : 0,
    missing: !offer,
  };
}

/**
 * HTML único e offline da lista, em duas visões:
 * - Lista: itens agrupados por categoria, adicionar no topo, marcar ao
 *   pegar e editar quantidade/preço NA LINHA (kg/L/un, conversão g/ml
 *   na hora), com item do catálogo inteiro embutido ou item livre.
 *   Em cima fica só o que falta pegar; marcado desce para "Comprados"
 *   recolhido com a bolinha da quantidade, riscado e travado —
 *   desmarcar devolve para cima e libera a edição.
 *   Rodapé só com o total que vai ficando e a contagem do carrinho;
 *   todo item — original ou incluído — altera valor/quantidade e sai
 *   pela lixeirinha na linha, sem voltar ao reabrir o link.
 * - Por estabelecimento: cada item que falta agrupado no lugar onde a
 *   última compra foi mais barata, com a MESMA linha clicável da Lista
 *   (um estado só: marcar/calibrar numa aba vale na outra).
 *   Item sem última compra em lugar nenhum simplesmente não aparece.
 * Estado salvo no aparelho de quem compra (localStorage).
 */
/** Resumo da mensagem de compartilhamento: mesma conta do cabeçalho. */
export function resumoLista(cesta: CestaEscolhida): { itens: number; previstoCents: number } {
  const items = cesta.chosen ? cesta.chosen.items.map(toHtmlItem) : cesta.missing.map(toHtmlItem);
  return {
    itens: items.length,
    previstoCents: items.reduce((a, i) => a + i.predictedCents, 0),
  };
}

export function buildListaHtml(input: ListaHtmlInput): string {
  const { cesta } = input;
  const chosenKey = cesta.chosen?.key ?? null;
  const items: HtmlItem[] = cesta.chosen
    ? cesta.chosen.items.map(toHtmlItem)
    : cesta.missing.map(toHtmlItem);
  const predictedCents = resumoLista(cesta).previstoCents;
  const predictedLabel = (predictedCents / 100).toLocaleString('pt-BR', {
    style: 'currency', currency: 'BRL',
  });

  const catalogProducts = input.catalog ?? [];
  const catalog: HtmlCatalogEntry[] = catalogProducts.map((p) => {
    const unit = unitOf(p);
    const lowest = lowestOffer(p);
    return {
      id: p.productId,
      name: displayProductName(p.name),
      category: categoryOf(p),
      unit,
      price: lowest ? priceOf(lowest, unit) : null,
      ref: lowest
        ? `última no ${shortStore(lowest.storeName)}${lowest.date ? ` · ${ymdToBr(lowest.date)}` : ''}`
        : 'preencher o preço de hoje',
    };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

  // Por estabelecimento: última compra de cada produto do catálogo em
  // cada loja, para o HTML agrupar cada item onde ele é mais barato.
  const nameCount = new Map<string, number>();
  for (const loja of cesta.ranking) {
    nameCount.set(loja.storeName, (nameCount.get(loja.storeName) ?? 0) + 1);
  }
  const nameSeen = new Map<string, number>();
  const stores: HtmlStore[] = cesta.ranking.map((loja) => {
    const seen = (nameSeen.get(loja.storeName) ?? 0) + 1;
    nameSeen.set(loja.storeName, seen);
    const prices: HtmlStore['prices'] = {};
    for (const p of catalogProducts) {
      const offer = p.offers.find((o) => offerStoreKey(o) === loja.key);
      if (offer) {
        prices[p.productId] = {
          price: priceOf(offer, unitOf(p)),
          date: offer.date ? ymdToBr(offer.date) : '',
        };
      }
    }
    // Itens da lista entram mesmo se o catálogo não veio.
    for (const item of loja.items) {
      if (item.offer && !prices[item.product.productId]) {
        prices[item.product.productId] = {
          price: priceOf(item.offer, unitOf(item.product)),
          date: item.offer.date ? ymdToBr(item.offer.date) : '',
        };
      }
    }
    return {
      label: (nameCount.get(loja.storeName) ?? 0) > 1
        ? `${shortStore(loja.storeName)} (${seen})`
        : shortStore(loja.storeName),
      chosen: chosenKey === loja.key,
      prices,
    };
  });

  const categories = [...new Set([
    ...items.map((i) => i.category),
    ...catalog.map((c) => c.category),
  ])].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  const payload = JSON.stringify({ items, catalog, stores, categories, listName: input.listName })
    .replace(/</g, '\\u003c');
  // Chave estável por lista: exportar de novo não perde o andamento.
  const storageKey = listaStorageKey(input.listId);

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lista</title>
<style>
*{box-sizing:border-box;margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-tap-highlight-color:transparent}
/* Respiro no fim: o último item inteiro acima do rodapé fixo. */
body{background:#edf2ee;color:#1b2a20;padding-bottom:118px;overflow-x:hidden}
header{background:linear-gradient(160deg,#0a5c40,#073d2b);color:#fff;padding:20px 20px 30px;border-radius:0 0 26px 26px}
header h1{font-size:23px;font-weight:800;letter-spacing:-.01em}
header h1 span{font-weight:600;opacity:.85}
.tabs{display:flex;background:#fff;margin:-14px 16px 4px;border-radius:999px;padding:4px;box-shadow:0 4px 18px rgba(7,61,43,.14);position:relative;max-width:588px;margin-left:auto;margin-right:auto}
.tabs button{flex:1;min-width:0;white-space:nowrap;border:0;background:transparent;padding:9px 4px;border-radius:999px;font-size:14px;font-weight:650;color:#66766b;cursor:pointer}
.tabs button.on{background:#0a5c40;color:#fff;box-shadow:0 2px 8px rgba(10,92,64,.35)}
main{padding:2px 16px;max-width:620px;margin:auto}
h2{font-size:11.5px;letter-spacing:.1em;text-transform:uppercase;color:#77867b;margin:18px 6px 8px;font-weight:750}
.card{background:#fff;border-radius:20px;box-shadow:0 2px 12px rgba(27,42,32,.06);overflow:hidden}
.item{display:flex;gap:11px;padding:14px;border-bottom:1px solid #eef2ee;align-items:flex-start;min-width:0}
.item:last-child{border-bottom:0}
.check{width:25px;height:25px;border:2px solid #c3d2c7;border-radius:8px;flex:none;margin-top:2px;background:#fff;color:#fff;font-size:15px;font-weight:800;line-height:1;cursor:pointer;padding:0}
.done .check{background:#15965c;border-color:#15965c}
.body{flex:1;min-width:0}.top{display:flex;justify-content:space-between;gap:10px;align-items:baseline;min-width:0}
.name{font-weight:700;font-size:15.5px;letter-spacing:-.01em;min-width:0;overflow-wrap:anywhere}
.done .name{color:#9aa79e;text-decoration:line-through}
.tag{display:inline-block;background:#fff3d6;color:#8a5a00;font-size:11px;font-weight:700;border-radius:999px;padding:2px 8px;margin-left:6px;vertical-align:2px}
.ref{font-size:12.5px;color:#84938a;margin-top:2px}
/* Quantidade e preço dividem a largura da linha: nenhum tem largura
   fixa que empurre o outro pra fora da tela. */
/* Jogo inteiro (quantidade) alinhado à esquerda, junto do quadradinho. */
.row{display:flex;gap:8px;margin-top:10px;align-items:center;min-width:0;margin-left:-36px;width:calc(100% + 36px)}
.qty{display:flex;align-items:center;gap:2px;background:#f2f6f2;border-radius:999px;padding:3px;flex:0 1 auto;min-width:0}
.qty input{width:30px;min-width:0;border:0;background:transparent;text-align:right;font-size:14px;font-weight:700;outline:0;color:#1b2a20;padding:0}
.qty select{border:0;background:transparent;font-size:13px;font-weight:650;outline:0;color:#44554a;padding:0}
.qty .unit{font-size:13px;font-weight:650;color:#44554a;padding:0 2px}
.step{width:29px;height:29px;border:0;border-radius:999px;background:#fff;color:#0a5c40;font-size:18px;font-weight:800;line-height:1;box-shadow:0 1px 4px rgba(27,42,32,.12);cursor:pointer;padding:0;flex:none}
.step:active{background:#dff3e7}
.price{display:flex;align-items:center;gap:3px;background:#fff;border:1.5px solid #15965c;border-radius:12px;padding:5px 8px 5px 10px;font-size:13px;color:#66766b;box-shadow:inset 0 1px 3px rgba(7,61,43,.08);flex:1 1 0;min-width:0;max-width:132px;margin-left:auto}
.price.adjusted{border-color:#e8a33d;background:#fff8ec}
.price input{flex:1 1 0;width:100%;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:15px;font-weight:750;color:#1b2a20;text-align:right;padding:2px 0}
.price .per,.price .pen{flex:none}.price .pen{color:#15965c;margin-left:1px}
.hint{font-size:11.5px;color:#84938a;margin-top:6px}
.locked{margin-top:7px;color:#9aa79e;font-size:13.5px;font-weight:650}
.locked small{display:block;margin-top:3px;font-size:11.5px;font-weight:550;color:#a7b3aa}
.item.done{background:#f7faf7}
.sub{font-size:16px;font-weight:800;white-space:nowrap;letter-spacing:-.01em}.done .sub{color:#9aa79e}
.remove{width:38px;height:38px;border:0;border-radius:50%;background:#f7e8e5;color:#b42318;display:grid;place-items:center;flex:none;cursor:pointer;padding:0}
.remove svg{width:19px;height:19px}
.locked-row{display:flex;align-items:center;gap:10px}.locked-row .locked{flex:1;min-width:0}
.add{width:100%;margin:12px 0 2px;border:1.5px dashed #9fc9ae;background:transparent;color:#0a5c40;font-size:14.5px;font-weight:750;border-radius:18px;padding:13px;cursor:pointer}
.note{color:#77867b;font-size:12.5px;margin:10px 6px}
.bought{margin-top:22px}
.bought-head{width:100%;border:0;background:#e3ece4;color:#44554a;border-radius:18px;padding:13px 16px;display:flex;align-items:center;gap:9px;font-size:15px;font-weight:800;cursor:pointer;text-align:left}
.bought-head .badge{background:#15965c;color:#fff;min-width:24px;height:24px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;font-size:13px;font-weight:850;padding:0 7px}
.bought-head .bought-hint{margin-left:auto;font-size:12.5px;font-weight:650;color:#77867b}
.bought .card{margin-top:8px}
.empty{padding:14px 16px}.empty small{color:#84938a;display:block;margin-top:2px;font-size:12px}
footer{position:fixed;left:14px;right:14px;bottom:12px;max-width:592px;margin:auto;background:rgba(255,255,255,.97);border:1px solid #e2eae3;border-radius:20px;padding:12px 18px;display:flex;justify-content:space-between;align-items:flex-end;box-shadow:0 10px 30px rgba(7,61,43,.16);z-index:5}
footer small{display:block;font-size:11.5px;color:#84938a;font-weight:650;letter-spacing:.04em}
footer .total{font-size:21px;font-weight:850;color:#073d2b;letter-spacing:-.01em;margin-top:1px}
footer .side{text-align:right;padding-bottom:3px}footer .side small{font-size:13.5px;font-weight:700;color:#66766b;letter-spacing:0}
.sheet{position:fixed;inset:0;background:#0008;z-index:10;display:none}.sheet.open{display:block}
.panel{position:absolute;left:0;right:0;bottom:0;top:56px;background:#f7f9f7;border-radius:24px 24px 0 0;padding:18px 14px;overflow:auto;max-width:620px;margin:auto}
.panel h3{font-size:19px;margin:2px 4px 12px}
.search{width:100%;border:2px solid #cfd9d1;border-radius:14px;padding:13px;font-size:16px;outline:0;background:#fff;color:#1b2a20}
.result{display:flex;justify-content:space-between;gap:10px;background:#fff;border-radius:16px;padding:13px 14px;margin-top:10px;align-items:center;box-shadow:0 2px 8px rgba(27,42,32,.05)}
.result small{color:#84938a;display:block;margin-top:3px}
.plus{border:0;background:#15965c;color:#fff;width:38px;height:38px;border-radius:50%;font-size:22px;font-weight:800;flex:none;cursor:pointer}
.free{margin-top:18px;background:#fff;border-radius:16px;padding:14px;box-shadow:0 2px 8px rgba(27,42,32,.05)}
.free p{color:#84938a;font-size:13px;margin:4px 0 10px}
.free input,.free select{width:100%;border:1.5px solid #cfd9d1;border-radius:10px;padding:11px;font-size:16px;margin-top:8px;background:#fff;color:#1b2a20}
.free .grid{display:flex;gap:8px}.free .grid>*{flex:1;min-width:0}
.free button{width:100%;margin-top:12px;border:0;background:#0a5c40;color:#fff;font-size:15px;font-weight:800;border-radius:12px;padding:12px;cursor:pointer}
.result .rname{font-weight:700}
.result .val{text-align:right;white-space:nowrap;flex:none}.result .val b{font-size:16px;color:#073d2b}
.result.inlist{background:#eef2ee;box-shadow:none;cursor:default}
.result.inlist .rname{color:#9aa79e;text-decoration:line-through}
.result.inlist small{color:#a7b4ab}.result.inlist .val b{color:#9aa79e}
.inbadge{display:inline-flex;align-items:center;gap:5px;background:#dfe9e1;color:#44554a;font-size:11.5px;font-weight:800;border-radius:999px;padding:3px 9px;margin-left:7px;vertical-align:2px}
.inbadge .ck{color:#15965c}
.lockhint{font-size:12px;color:#84938a;font-weight:650;margin-top:5px}
.lockedbtn{border:0;background:#dfe9e1;color:#8fa398;width:38px;height:38px;border-radius:50%;font-size:17px;font-weight:800;flex:none;cursor:not-allowed}
.toast{position:fixed;left:50%;transform:translateX(-50%);bottom:104px;background:#073d2b;color:#fff;font-size:13.5px;font-weight:700;border-radius:999px;padding:9px 16px;box-shadow:0 8px 24px rgba(7,61,43,.3);z-index:20;display:none;white-space:nowrap;max-width:92vw;text-overflow:ellipsis;overflow:hidden}
.close{position:absolute;right:14px;top:14px;border:0;background:#e7eee8;width:36px;height:36px;border-radius:50%;font-size:17px;cursor:pointer}
</style></head><body>
<header><h1>Lista <span>• <span id="headCount">${items.length} ${items.length === 1 ? 'item' : 'itens'}</span> • <span id="headTotal">${predictedLabel}</span></span></h1></header>
<nav class="tabs" aria-label="Visão da lista">
<button id="tab-comprar" onclick="setView('comprar')">Lista</button>
<button id="tab-precos" onclick="setView('precos')">Por estabelecimento</button>
</nav>
<main id="content"></main>
<footer><div><small>VAI FICANDO</small><div class="total" id="total">R$ 0,00</div></div>
<div class="side"><small id="cart"></small></div></footer>

<div class="sheet" id="sheet"><div class="panel">
<button class="close" onclick="closeSheet()" aria-label="Fechar">✕</button>
<h3>Adicionar item</h3>
<input class="search" id="q" placeholder="Buscar no catálogo…" oninput="renderResults()">
<div id="results"></div>
<div class="free"><b>Não achou? Escreve aqui</b>
<p>Item fora do catálogo entra pra classificar depois.</p>
<input id="fname" placeholder="Nome do item">
<div class="grid"><input id="fqty" inputmode="decimal" placeholder="Qtd" value="1">
<select id="funit"><option value="un">un</option><option value="kg">kg</option><option value="L">L</option></select>
<input id="fprice" inputmode="numeric" placeholder="R$ 0,00" onfocus="selectPrice(this)" oninput="maskPrice(this)"></div>
<select id="fcat"></select>
<button onclick="addFree()">Adicionar à lista</button></div>
</div></div>
<div class="toast" id="toast"></div>

<script>
var DATA=${payload};
var KEY=${JSON.stringify(storageKey)};
var brl=function(v){return v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})};
var num=function(s){var v=parseFloat(String(s).replace(/\\./g,'').replace(',','.'));return isFinite(v)?v:0};
var fmtQty=function(v){return String(Math.round(v*1000)/1000).replace('.',',')};
var fmtPrice=function(v){return v.toFixed(2).replace('.',',')};
var catLabel=function(c){var parts=String(c).split(/[›>]/);return parts[parts.length-1].trim()};
var esc=function(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')};
var norm=function(s){return String(s).normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase()};
function freshRows(){
  return DATA.items.map(function(it){
    return {id:it.id,name:it.name,category:it.category,ref:it.ref,qty:it.qty,unit:it.unit,
      baseUnit:it.unit,price:it.price,lastPrice:it.lastPrice,predictedCents:it.predictedCents,missing:it.missing,
      added:false,free:false,done:false};
  });
}
var state=null;
try{state=JSON.parse(localStorage.getItem(KEY)||'null')}catch(e){}
if(!state||!Array.isArray(state.rows)){
  // Migra andamento salvo na chave antiga (com a data da lista).
  try{
    for(var ki=0;ki<localStorage.length;ki++){
      var k=localStorage.key(ki);
      if(k&&k.indexOf(KEY+'-')===0){
        var cand=JSON.parse(localStorage.getItem(k)||'null');
        if(cand&&Array.isArray(cand.rows)){state=cand;break}
      }
    }
  }catch(e){}
}
if(!state||!Array.isArray(state.rows)||(state.rows.length&&typeof state.rows[0].name!=='string')){
  // Estado antigo (só qty/preço por posição) migra sem perder marcação.
  var old=state&&Array.isArray(state.rows)?state.rows:[];
  state={rows:freshRows(),removedIds:[],view:'comprar'};
  if(old.length===state.rows.length){
    old.forEach(function(r,i){
      if(typeof r.qty==='number')state.rows[i].qty=r.qty;
      if(typeof r.unit==='string')state.rows[i].unit=r.unit;
      if(r.price!==undefined)state.rows[i].price=r.price;
      state.rows[i].done=!!r.done;
    });
  }
}else{
  // Reconcilia com a exportação nova sem perder o andamento: item da
  // lista mantém marcação/quantidade/preço de hoje, item novo entra,
  // item tirado da lista sai e incluído no mercado continua.
  var savedRows=state.rows;
  var removedIds=Array.isArray(state.removedIds)?state.removedIds:[];
  // Item original removido no mercado não ressuscita ao reabrir:
  // a remoção fica registrada no andamento sincronizado.
  var merged=freshRows().filter(function(row){
    return removedIds.indexOf(row.id)<0;
  });
  merged.forEach(function(row){
    savedRows.forEach(function(r){
      if(r.id!==row.id)return;
      row.qty=r.qty;row.unit=r.unit;row.done=!!r.done;
      if(r.price!=null)row.price=r.price;
    });
  });
  savedRows.forEach(function(r){
    if(!r.added)return;
    if(merged.some(function(row){return r.id&&row.id===r.id}))return;
    merged.push(r);
  });
  state.rows=merged;
}
if(!Array.isArray(state.removedIds))state.removedIds=[];
if(state.view!=='precos')state.view='comprar';
state.boughtOpen=!!state.boughtOpen;
// Preço que nasceu vazio completa com a última compra — inclusive
// item incluído do catálogo; preço ajustado pra hoje não se desfaz.
state.rows.forEach(function(row){
  var src=null;
  DATA.items.forEach(function(it){if(it.id===row.id)src=it});
  if(!src)DATA.catalog.forEach(function(c){if(c.id===row.id)src=c});
  if(!src||src.price==null)return;
  if(row.price==null||row.price===row.lastPrice)row.price=src.price;
  row.ref=src.ref;row.lastPrice=src.price;row.missing=false;
  if(!row.added&&src.predictedCents!=null)row.predictedCents=src.predictedCents;
});
// Salva em silêncio, sem mensagem na tela: no aparelho a cada toque
// e, no link sincronizado, também no servidor (criptografado, com a
// chave do fragmento do link). Sem internet, fica na fila do aparelho
// e sobe quando a conexão voltar.
function save(){
  state.savedAt=Date.now();
  try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){}
  syncQueue();
}
var SYNC_OLD_ID=(location.pathname.match(/^\\/l\\/([A-Za-z0-9_-]+)$/)||[])[1]||null;
var SYNC_ID=SYNC_OLD_ID;
var syncTimer=null,syncKey=null;
function syncQueue(){
  if(!location.hash)return;
  clearTimeout(syncTimer);
  syncTimer=setTimeout(function(){syncPush(false)},1200);
}
function b64urlToBytes(t){
  t=t.replace(/-/g,'+').replace(/_/g,'/');
  while(t.length%4)t+='=';
  var bin=atob(t),out=new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
  return out;
}
function bytesToB64(bytes){
  var bin='';
  bytes.forEach(function(b){bin+=String.fromCharCode(b)});
  return btoa(bin);
}
async function syncDerive(){
  // Link curto: um segredo só deriva gaveta e chave, com separação.
  // Link antigo /l/<id>#<chave> continua valendo até expirar.
  var secret=b64urlToBytes(location.hash.slice(1));
  if(SYNC_OLD_ID){
    return {id:SYNC_OLD_ID,key:await crypto.subtle.importKey('raw',secret,'AES-GCM',false,['encrypt','decrypt'])};
  }
  async function derive(label){
    var prefix=new TextEncoder().encode('myfinance-lista:'+label+':');
    var input=new Uint8Array(prefix.length+secret.length);
    input.set(prefix);input.set(secret,prefix.length);
    return new Uint8Array(await crypto.subtle.digest('SHA-256',input));
  }
  var idBytes=(await derive('id')).slice(0,16);
  var bin='';idBytes.forEach(function(b){bin+=String.fromCharCode(b)});
  var id=btoa(bin).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
  return {id:id,key:await crypto.subtle.importKey('raw',await derive('key'),'AES-GCM',false,['encrypt','decrypt'])};
}
async function syncPush(keepalive){
  if(!location.hash)return;
  try{
    if(!syncKey){
      var derived=await syncDerive();
      SYNC_ID=derived.id;syncKey=derived.key;
    }
    var nonce=crypto.getRandomValues(new Uint8Array(12));
    var cipher=new Uint8Array(await crypto.subtle.encrypt(
      {name:'AES-GCM',iv:nonce},syncKey,
      new TextEncoder().encode(JSON.stringify(state))));
    var blob=new Uint8Array(nonce.length+cipher.length);
    blob.set(nonce);blob.set(cipher,nonce.length);
    var res=await fetch('/api/'+SYNC_ID+'/state',{
      method:'PUT',headers:{'content-type':'text/plain'},
      body:bytesToB64(blob),keepalive:!!keepalive});
    if(!res.ok)throw new Error('sync '+res.status);
  }catch(e){
    // Fila offline: o andamento já está no aparelho; tenta de novo.
    clearTimeout(syncTimer);
    syncTimer=setTimeout(function(){syncPush(false)},6000);
  }
}
window.addEventListener('online',syncQueue);
document.addEventListener('visibilitychange',function(){
  if(document.visibilityState==='hidden'&&location.hash){clearTimeout(syncTimer);syncPush(true)}
});
function toast(msg){
  var t=document.getElementById('toast');
  t.textContent=msg;t.style.display='block';
  clearTimeout(t._h);
  t._h=setTimeout(function(){t.style.display='none'},2600);
}
function qtyInBase(row){
  if(row.baseUnit==='kg'&&row.unit==='g')return row.qty/1000;
  if(row.baseUnit==='L'&&row.unit==='ml')return row.qty/1000;
  return row.qty;
}
function subtotal(row){return qtyInBase(row)*(row.price||0)}
function unitOptions(row){
  if(row.baseUnit==='kg')return['kg','g'];
  if(row.baseUnit==='L')return['L','ml'];
  return['un'];
}
function lockedQty(row){
  var base=qtyInBase(row);
  if(row.baseUnit==='kg'&&base<1)return fmtQty(base*1000)+' g';
  if(row.baseUnit==='L'&&base<1)return fmtQty(base*1000)+' ml';
  return fmtQty(base)+' '+row.baseUnit;
}
function itemLine(row,i,first){
  var tags=(row.added&&!row.free?'<span class="tag">incluído</span>':'')
    +(row.free?'<span class="tag">fora do catálogo</span>':'');
  var head='<div class="item'+(row.done?' done':'')+'" data-i="'+i+'">'
    +'<button class="check" onclick="toggle('+i+')" aria-label="'
    +(row.done?'Desmarcar':'Marcar comprado')+'">'+(row.done?'✓':'')+'</button>'
    +'<div class="body"><div class="top"><div class="name">'+esc(row.name)+tags+'</div>'
    +'<div class="sub now">R$ 0,00</div></div>';
  // Todo item sai pela lixeirinha — original ou incluído, aberto ou
  // já marcado/comprado. Valor e quantidade já alteram em todos.
  var removeBtn='<button class="remove" onclick="removeRow('+i+')" aria-label="Remover item" title="Remover item">'
    +'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13M10 11v5M14 11v5"/></svg></button>';
  if(row.done){
    return head+'<div class="locked-row"><div class="locked">'+lockedQty(row)+'&nbsp;&nbsp;•&nbsp;&nbsp;'
      +(row.price==null?'preço não preenchido':brl(row.price)+'/'+row.baseUnit)
      +'<small>Desmarque para alterar</small></div>'+removeBtn+'</div></div></div>';
  }
  // Unidade é texto só: seletor só onde converte (kg/g, L/ml).
  var unitCtl=row.baseUnit==='un'
    ? '<span class="unit">un</span>'
    : '<select onchange="setUnit('+i+',this.value)" aria-label="Unidade">'
      +unitOptions(row).map(function(u){
        return '<option value="'+u+'"'+(row.unit===u?' selected':'')+'>'+u+'</option>';
      }).join('')+'</select>';
  var adjusted=row.price!=null&&row.lastPrice!=null&&Math.abs(row.price-row.lastPrice)>0.004;
  return head
    +'<div class="row"><div class="qty">'
    +'<button class="step" onclick="stepQty('+i+',-1)" aria-label="Diminuir quantidade">−</button>'
    +'<input class="qtyinput" inputmode="decimal" value="'+fmtQty(row.qty)
    +'" oninput="setQty('+i+',this.value)" aria-label="Quantidade">'
    +unitCtl
    +'<button class="step" onclick="stepQty('+i+',1)" aria-label="Aumentar quantidade">＋</button></div>'
    +removeBtn
    +'<label class="price'+(adjusted?' adjusted':'')+'" title="Preço de hoje">R$ <input inputmode="numeric" placeholder="0,00" value="'
    +(row.price==null?'':fmtPrice(row.price))+'" onfocus="selectPrice(this)" oninput="setPrice('+i+',this)" aria-label="Preço de hoje">'
    +'<span class="per">/'+row.baseUnit+'</span>'
    +'<svg class="pen" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg></label>'
    +'</div>'+(first?'<div class="hint">Toque no preço e digite sem vírgula</div>':'')
    +'</div></div>';
}
function boughtSection(){
  // Clicou, riscou e desceu: Comprados recolhido com a bolinha da
  // quantidade; tocando expande, desmarcando o item volta pra cima.
  var n=0,lines='';
  state.rows.forEach(function(row,i){
    if(!row.done)return;
    n++;lines+=itemLine(row,i,false);
  });
  if(!n)return '';
  return '<section class="bought"><button class="bought-head" onclick="toggleBought()" aria-expanded="'
    +state.boughtOpen+'">Comprados <span class="badge">'+n+'</span>'
    +'<span class="bought-hint">'+(state.boughtOpen?'toque para recolher':'toque para ver')+'</span></button>'
    +(state.boughtOpen?'<section class="card">'+lines+'</section>':'')+'</section>';
}
function toggleBought(){state.boughtOpen=!state.boughtOpen;save();render()}
function renderComprar(){
  var cats=[];
  state.rows.forEach(function(r){
    if(!r.done&&cats.indexOf(r.category)<0)cats.push(r.category);
  });
  cats.sort(function(a,b){return catLabel(a).localeCompare(catLabel(b),'pt-BR')});
  var first=true;
  var html=cats.map(function(cat){
    var lines='';
    state.rows.forEach(function(row,i){
      if(row.done||row.category!==cat)return;
      lines+=itemLine(row,i,first);first=false;
    });
    return '<h2>'+esc(catLabel(cat))+'</h2><section class="card">'+lines+'</section>';
  }).join('');
  if(!cats.length)html='<h2>Tudo comprado</h2>';
  return '<button class="add" onclick="openSheet()">＋&nbsp; Adicionar item</button>'
    +html+boughtSection();
}
function pricedPlaces(row){
  // Só lugares onde o item já foi comprado, do mais barato pro mais caro.
  var out=[];
  if(!row.id)return out;
  DATA.stores.forEach(function(st){
    var entry=st.prices[row.id];
    if(entry)out.push({label:st.label,chosen:st.chosen,price:entry.price,date:entry.date});
  });
  out.sort(function(a,b){return a.price-b.price||a.label.localeCompare(b.label,'pt-BR')});
  return out;
}
function renderPrecos(){
  // Cada item que falta entra uma vez só, no estabelecimento onde ele
  // é mais barato, com a mesma linha clicável da Lista: marcar e
  // calibrar quantidade/preço aqui vale lá (um estado só). Item sem
  // última compra em lugar nenhum simplesmente não aparece.
  var groups={},order=[];
  state.rows.forEach(function(row,i){
    if(row.done)return;
    var places=pricedPlaces(row);
    if(!places.length)return;
    var best=places[0];
    if(!groups[best.label]){groups[best.label]='';order.push(best.label)}
    groups[best.label]+=itemLine(row,i,false);
  });
  var html;
  if(!order.length){
    html=state.rows.some(function(r){return !r.done})
      ?'<section class="card"><div class="empty"><b>Nada pra comparar ainda</b>'
        +'<small>Nenhum item que falta tem última compra em notas lidas.</small></div></section>'
      :'<h2>Tudo comprado</h2>';
  }else{
    html=order.map(function(label){
      return '<h2>'+esc(label)+'</h2>'
        +'<section class="card">'+groups[label]+'</section>';
    }).join('');
  }
  return html+boughtSection();
}
function render(){
  document.getElementById('tab-comprar').className=state.view==='comprar'?'on':'';
  document.getElementById('tab-precos').className=state.view==='precos'?'on':'';
  document.getElementById('content').innerHTML=
    state.view==='precos'?renderPrecos():renderComprar();
  calc();
}
function setView(view){state.view=view;save();render()}
function toggle(i){state.rows[i].done=!state.rows[i].done;save();render()}
function setQty(i,v){state.rows[i].qty=num(v);save();calc()}
function stepQty(i,dir){
  var row=state.rows[i];
  // Unidade anda de 1 em 1; kg/L anda de 100 em 100 (g/ml):
  // 10 apertos = 1 kg, 5 apertos = 500 g.
  var step=row.unit==='un'?1:(row.unit==='g'||row.unit==='ml')?100:0.1;
  row.qty=Math.max(0,Math.round((row.qty+dir*step)*1000)/1000);
  var el=document.querySelector('.item[data-i="'+i+'"] .qtyinput');
  if(el)el.value=fmtQty(row.qty);
  save();calc();
}
// Preço sem digitar vírgula, igual ao Novo lançamento: tocou, o valor
// fica selecionado pra digitar por cima; os centavos entram da
// direita (5 -> 0,05, 54 -> 0,54, 545 -> 5,45), nunca vira milhar.
function selectPrice(el){setTimeout(function(){el.select()},0)}
function maskPrice(el){
  var digits=el.value.replace(/\\D/g,'').slice(0,9);
  if(!digits){el.value='';return null}
  var cents=parseInt(digits,10);
  el.value=fmtPrice(cents/100);
  return cents/100;
}
function setPrice(i,el){state.rows[i].price=maskPrice(el);save();calc()}
function setUnit(i,u){
  var row=state.rows[i],base=qtyInBase(row);
  row.unit=u;
  row.qty=(u==='g'||u==='ml')?base*1000:base;
  save();render();
}
function removeRow(i){
  var row=state.rows[i];
  if(row&&!row.added&&row.id&&state.removedIds.indexOf(row.id)<0){
    state.removedIds.push(row.id);
  }
  state.rows.splice(i,1);save();render();
}
function calc(){
  var total=0,done=0;
  state.rows.forEach(function(row){
    total+=subtotal(row);
    if(row.done)done++;
  });
  document.querySelectorAll('.item').forEach(function(el){
    var row=state.rows[+el.getAttribute('data-i')];
    el.querySelector('.now').textContent=brl(subtotal(row));
    var priceEl=el.querySelector('.price');
    if(priceEl)priceEl.classList.toggle('adjusted',
      row.price!=null&&row.lastPrice!=null&&Math.abs(row.price-row.lastPrice)>0.004);
  });
  document.getElementById('total').textContent=brl(total);
  document.getElementById('cart').textContent=done+' de '+state.rows.length+' no carrinho';
  document.getElementById('headTotal').textContent=brl(total);
  document.getElementById('headCount').textContent=state.rows.length+(state.rows.length===1?' item':' itens');
}
function openSheet(){
  document.getElementById('sheet').classList.add('open');
  var fcat=document.getElementById('fcat');
  if(!fcat.options.length){
    fcat.innerHTML=DATA.categories.map(function(c){
      return '<option>'+esc(c)+'</option>';
    }).join('')+'<option>Sem categoria</option>';
  }
  renderResults();
  setTimeout(function(){document.getElementById('q').focus()},50);
}
function closeSheet(){document.getElementById('sheet').classList.remove('open')}
function renderResults(){
  var t=norm(document.getElementById('q').value.trim());
  var found=DATA.catalog.filter(function(c){return !t||norm(c.name).indexOf(t)>=0}).slice(0,12);
  document.getElementById('results').innerHTML=found.map(function(c){
    var row=null;
    state.rows.forEach(function(r){if(r.id===c.id)row=r});
    var val=c.price!=null
      ? '<div class="val"><b>'+brl(c.price)+'</b><small>/'+c.unit+'</small></div>' : '';
    var meta='<small>'+esc(c.category)+' · '+esc(c.ref)+'</small>';
    if(row){
      // Já na lista: riscadinho e travado, sem duplicar (duas bananas
      // não) — quantidade altera na linha da lista, com −/＋.
      return '<div class="result inlist" onclick="toast(\\''
        +esc(row.name).replace(/'/g,"\\'")+' já está na lista · quantidade altera na linha\\')">'
        +'<div><span class="rname">'+esc(c.name)+'</span>'
        +'<span class="inbadge"><span class="ck">✓</span> já na lista · '+lockedQty(row)+'</span>'
        +meta+'<div class="lockhint">Quantidade altera na linha da lista</div></div>'
        +val+'<button class="lockedbtn" disabled aria-label="'
        +esc(c.name)+' já está na lista">✓</button></div>';
    }
    return '<div class="result"><div><span class="rname">'+esc(c.name)+'</span>'
      +meta+'</div>'+val
      +'<button class="plus" onclick="addCatalog(\\''+c.id.replace(/'/g,"\\'")+'\\')" aria-label="Adicionar">＋</button></div>';
  }).join('')||'<p class="note">Nada no catálogo com esse nome. Escreve abaixo.</p>';
}
function addCatalog(id){
  var c=null;
  DATA.catalog.forEach(function(x){if(x.id===id)c=x});
  if(!c)return;
  if(state.rows.some(function(r){return r.id===id})){
    toast(c.name+' já está na lista · quantidade altera na linha');
    renderResults();return;
  }
  // Incluído já nasce com o preço da última compra, editável pra hoje.
  // Se era item original removido, incluir de novo limpa a remoção.
  state.removedIds=state.removedIds.filter(function(id){return id!==c.id});
  state.rows.push({id:c.id,name:c.name,category:c.category,ref:c.ref,qty:1,unit:c.unit,
    baseUnit:c.unit,price:c.price,lastPrice:c.price,
    predictedCents:c.price!=null?Math.round(c.price*100):0,
    missing:c.price==null,added:true,free:false,done:false});
  save();render();renderResults();
  toast(c.name+' incluído'+(c.price!=null?' · '+brl(c.price)+'/'+c.unit:''));
}
function addFree(){
  var name=document.getElementById('fname').value.trim();
  if(!name)return;
  var unit=document.getElementById('funit').value;
  var priceText=document.getElementById('fprice').value.trim();
  state.rows.push({id:null,name:name,
    category:document.getElementById('fcat').value||'Sem categoria',
    ref:'item escrito no mercado',
    qty:num(document.getElementById('fqty').value)||1,unit:unit,baseUnit:unit,
    price:priceText===''?null:num(priceText),lastPrice:null,predictedCents:0,missing:false,
    added:true,free:true,done:false});
  save();closeSheet();setView('comprar');
  window.scrollTo(0,document.body.scrollHeight);
}
save();render();
</script></body></html>`;
}
