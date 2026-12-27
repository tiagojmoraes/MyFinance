import { displayProductName } from './productName';
import { ymdToBr } from './dates';
import type { CestaEscolhida, CestaItem } from './listaCesta';
import type { ListaCompraOffer, ListaCompraProduct } from '../services/PantryService';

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
 *   Item marcado fica riscado e travado; desmarcar libera a edição.
 *   Previsto da lista é congelado; incluídos aparecem separados.
 * - Por estabelecimento: cada item agrupado no lugar onde a última
 *   compra foi mais barata, com "Usar preço" levando o valor para Lista.
 *   Item sem última compra em lugar nenhum simplesmente não aparece.
 * Estado salvo no aparelho de quem compra (localStorage).
 */
export function buildListaHtml(input: ListaHtmlInput): string {
  const { cesta } = input;
  const chosenKey = cesta.chosen?.key ?? null;
  const items: HtmlItem[] = cesta.chosen
    ? cesta.chosen.items.map(toHtmlItem)
    : cesta.missing.map(toHtmlItem);
  const predictedCents = items.reduce((a, i) => a + i.predictedCents, 0);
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
        ? `última no ${shortStore(lowest.storeName)}`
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
  const storageKey = `myfinance-lista-${input.listId}-${input.updatedAt}`;

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lista</title>
<style>
*{box-sizing:border-box;margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-tap-highlight-color:transparent}
body{background:#edf2ee;color:#1b2a20;padding-bottom:92px}
header{background:linear-gradient(160deg,#0a5c40,#073d2b);color:#fff;padding:20px 20px 30px;border-radius:0 0 26px 26px}
header h1{font-size:23px;font-weight:800;letter-spacing:-.01em}
header h1 span{font-weight:600;opacity:.85}
.tabs{display:flex;background:#fff;margin:-14px 16px 4px;border-radius:999px;padding:4px;box-shadow:0 4px 18px rgba(7,61,43,.14);position:relative;max-width:588px;margin-left:auto;margin-right:auto}
.tabs button{flex:1;border:0;background:transparent;padding:9px 4px;border-radius:999px;font-size:14px;font-weight:650;color:#66766b;cursor:pointer}
.tabs button.on{background:#0a5c40;color:#fff;box-shadow:0 2px 8px rgba(10,92,64,.35)}
main{padding:2px 16px;max-width:620px;margin:auto}
h2{font-size:11.5px;letter-spacing:.1em;text-transform:uppercase;color:#77867b;margin:18px 6px 8px;font-weight:750}
.card{background:#fff;border-radius:20px;box-shadow:0 2px 12px rgba(27,42,32,.06);overflow:hidden}
.item{display:flex;gap:12px;padding:14px 16px;border-bottom:1px solid #eef2ee;align-items:flex-start}
.item:last-child{border-bottom:0}
.check{width:25px;height:25px;border:2px solid #c3d2c7;border-radius:8px;flex:none;margin-top:2px;background:#fff;color:#fff;font-size:15px;font-weight:800;line-height:1;cursor:pointer;padding:0}
.done .check{background:#15965c;border-color:#15965c}
.body{flex:1;min-width:0}.name{font-weight:700;font-size:15.5px;letter-spacing:-.01em}
.done .name{color:#9aa79e;text-decoration:line-through}
.tag{display:inline-block;background:#fff3d6;color:#8a5a00;font-size:11px;font-weight:700;border-radius:999px;padding:2px 8px;margin-left:6px;vertical-align:2px}
.ref{font-size:12.5px;color:#84938a;margin-top:2px}
.row{display:flex;gap:8px;margin-top:10px;align-items:center;flex-wrap:nowrap}
.qty{display:flex;align-items:center;gap:2px;background:#f2f6f2;border-radius:999px;padding:3px}
.qty input{width:34px;border:0;background:transparent;text-align:right;font-size:14px;font-weight:700;outline:0;color:#1b2a20;padding:0}
.qty select{border:0;background:transparent;font-size:13px;font-weight:650;outline:0;color:#44554a;padding:0}
.step{width:29px;height:29px;border:0;border-radius:999px;background:#fff;color:#0a5c40;font-size:18px;font-weight:800;line-height:1;box-shadow:0 1px 4px rgba(27,42,32,.12);cursor:pointer;padding:0;flex:none}
.step:active{background:#dff3e7}
.price{display:flex;align-items:center;gap:3px;background:#fff;border:1.5px solid #15965c;border-radius:12px;padding:5px 8px 5px 10px;font-size:13px;color:#66766b;box-shadow:inset 0 1px 3px rgba(7,61,43,.08)}
.price.adjusted{border-color:#e8a33d;background:#fff8ec}
.price input{width:52px;border:0;outline:0;background:transparent;font:inherit;font-size:15px;font-weight:750;color:#1b2a20;text-align:right;padding:2px 0}
.price .pen{color:#15965c;flex:none;margin-left:2px}
.hint{font-size:11.5px;color:#84938a;margin-top:6px}
.locked{margin-top:7px;color:#9aa79e;font-size:13.5px;font-weight:650}
.locked small{display:block;margin-top:3px;font-size:11.5px;font-weight:550;color:#a7b3aa}
.item.done{background:#f7faf7}.sub.done{color:#9aa79e}
.sub{text-align:right;white-space:nowrap}.sub b{font-size:16px;letter-spacing:-.01em}
.remove{border:0;background:transparent;color:#b91c1c;font-weight:700;font-size:12px;cursor:pointer;padding:4px 0}
.add{width:100%;margin:12px 0 2px;border:1.5px dashed #9fc9ae;background:transparent;color:#0a5c40;font-size:14.5px;font-weight:750;border-radius:18px;padding:13px;cursor:pointer}
.note{color:#77867b;font-size:12.5px;margin:10px 6px}
.refitem{display:flex;justify-content:space-between;gap:10px;padding:13px 16px;border-bottom:1px solid #eef2ee;align-items:center}
.refitem:last-child{border-bottom:0}.refitem small{color:#84938a;display:block;margin-top:2px;font-size:12px}
.refprice{text-align:right;white-space:nowrap}.refprice b{font-size:15.5px}
.use{border:0;background:#e7f4ec;color:#0a5c40;font-weight:700;font-size:13px;border-radius:999px;padding:7px 12px;cursor:pointer;margin-top:5px}
.use:disabled{opacity:.45;cursor:default}
footer{position:fixed;left:14px;right:14px;bottom:12px;max-width:592px;margin:auto;background:rgba(255,255,255,.97);border:1px solid #e2eae3;border-radius:20px;padding:12px 18px;display:flex;justify-content:space-between;align-items:center;box-shadow:0 10px 30px rgba(7,61,43,.16);z-index:5}
footer small{display:block;font-size:11.5px;color:#84938a;font-weight:650;letter-spacing:.04em}
footer .total{font-size:21px;font-weight:850;color:#073d2b;letter-spacing:-.01em;margin-top:1px}
footer .side{text-align:right}footer .side b{font-size:15px;color:#44554a}footer .side small{margin-top:2px}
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
.close{position:absolute;right:14px;top:14px;border:0;background:#e7eee8;width:36px;height:36px;border-radius:50%;font-size:17px;cursor:pointer}
</style></head><body>
<header><h1>Lista <span>• <span id="headCount">${items.length} ${items.length === 1 ? 'item' : 'itens'}</span> • <span id="headTotal">${predictedLabel}</span></span></h1></header>
<nav class="tabs" aria-label="Visão da lista">
<button id="tab-comprar" onclick="setView('comprar')">Lista</button>
<button id="tab-precos" onclick="setView('precos')">Por estabelecimento</button>
</nav>
<main id="content"></main>
<footer><div><small>VAI FICANDO</small><div class="total" id="total">R$ 0,00</div></div>
<div class="side"><small>PREVISTO</small><b id="prevTotal"></b><small id="cart"></small><small id="extraTotal"></small></div></footer>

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
<input id="fprice" inputmode="decimal" placeholder="R$"></div>
<select id="fcat"></select>
<button onclick="addFree()">Adicionar à lista</button></div>
</div></div>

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
if(!state||!Array.isArray(state.rows)||!state.rows.length||typeof state.rows[0].name!=='string'){
  // Estado antigo (só qty/preço por posição) migra sem perder marcação.
  var old=state&&Array.isArray(state.rows)?state.rows:[];
  state={rows:freshRows(),view:'comprar'};
  if(old.length===state.rows.length){
    old.forEach(function(r,i){
      if(typeof r.qty==='number')state.rows[i].qty=r.qty;
      if(typeof r.unit==='string')state.rows[i].unit=r.unit;
      if(r.price!==undefined)state.rows[i].price=r.price;
      state.rows[i].done=!!r.done;
    });
  }
}
if(state.view!=='precos')state.view='comprar';
// HTML antigo podia ter preço zerado: completa com a última compra.
state.rows.forEach(function(row){
  if(row.added)return;
  DATA.items.forEach(function(it){
    if(it.id!==row.id)return;
    if(row.price==null||row.price===row.lastPrice)row.price=it.price;
    row.ref=it.ref;row.lastPrice=it.lastPrice;row.missing=it.missing;
    row.predictedCents=it.predictedCents;
  });
});
function save(){try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){}}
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
    +'<div class="body"><div class="name">'+esc(row.name)+tags+'</div>';
  if(row.done){
    return head+'<div class="locked">'+lockedQty(row)+'&nbsp;&nbsp;•&nbsp;&nbsp;'
      +(row.price==null?'preço não preenchido':brl(row.price)+'/'+row.baseUnit)
      +'<small>Desmarque para alterar</small></div></div>'
      +'<div class="sub done"><b class="now">R$ 0,00</b></div></div>';
  }
  var opts=unitOptions(row).map(function(u){
    return '<option value="'+u+'"'+(row.unit===u?' selected':'')+'>'+u+'</option>';
  }).join('');
  var adjusted=row.price!=null&&row.lastPrice!=null&&Math.abs(row.price-row.lastPrice)>0.004;
  return head
    +'<div class="row"><div class="qty">'
    +'<button class="step" onclick="stepQty('+i+',-1)" aria-label="Diminuir quantidade">−</button>'
    +'<input class="qtyinput" inputmode="decimal" value="'+fmtQty(row.qty)
    +'" oninput="setQty('+i+',this.value)" aria-label="Quantidade">'
    +'<select onchange="setUnit('+i+',this.value)" aria-label="Unidade">'+opts+'</select>'
    +'<button class="step" onclick="stepQty('+i+',1)" aria-label="Aumentar quantidade">＋</button></div>'
    +'<label class="price'+(adjusted?' adjusted':'')+'" title="Preço de hoje">R$ <input inputmode="decimal" placeholder="0,00" value="'
    +(row.price==null?'':fmtPrice(row.price))+'" oninput="setPrice('+i+',this.value)" aria-label="Preço de hoje">'
    +' /'+row.baseUnit
    +'<svg class="pen" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg></label>'
    +(row.added?'<button class="remove" onclick="removeRow('+i+')">remover</button>':'')
    +'</div>'+(first?'<div class="hint">Toque no preço pra ajustar</div>':'')+'</div>'
    +'<div class="sub"><b class="now">R$ 0,00</b></div></div>';
}
function renderComprar(){
  var cats=[];
  state.rows.forEach(function(r){if(cats.indexOf(r.category)<0)cats.push(r.category)});
  cats.sort(function(a,b){return catLabel(a).localeCompare(catLabel(b),'pt-BR')});
  var first=true;
  var html=cats.map(function(cat){
    var lines='';
    state.rows.forEach(function(row,i){
      if(row.category!==cat)return;
      lines+=itemLine(row,i,first);first=false;
    });
    return '<h2>'+esc(catLabel(cat))+'</h2><section class="card">'+lines+'</section>';
  }).join('');
  return '<button class="add" onclick="openSheet()">＋&nbsp; Adicionar item</button>'+html;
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
  // Cada item entra uma vez só, no estabelecimento onde ele é mais
  // barato. Item sem última compra em lugar nenhum não aparece.
  var groups={},order=[];
  state.rows.forEach(function(row,i){
    var places=pricedPlaces(row);
    if(!places.length)return;
    var best=places[0];
    if(!groups[best.label]){groups[best.label]={chosen:best.chosen,lines:''};order.push(best.label)}
    groups[best.label].lines+='<div class="refitem"><div><b>'+esc(row.name)+'</b></div>'
      +'<div class="refprice"><b>'+brl(best.price)+'/'+row.baseUnit+'</b>'
      +'<button class="use" onclick="useBestPrice('+i+')"'
      +(row.done||(row.price!=null&&Math.abs(row.price-best.price)<0.000001)?' disabled':'')
      +'>Usar preço</button></div></div>';
  });
  if(!order.length){
    return '<section class="card"><div class="refitem"><div><b>Nada pra comparar ainda</b>'
      +'<small>Nenhum item da lista tem última compra em notas lidas.</small></div></div></section>';
  }
  return order.map(function(label){
    return '<h2>'+esc(label)+'</h2>'
      +'<section class="card">'+groups[label].lines+'</section>';
  }).join('');
}
function render(){
  document.getElementById('tab-comprar').className=state.view==='comprar'?'on':'';
  document.getElementById('tab-precos').className=state.view==='precos'?'on':'';
  document.getElementById('content').innerHTML=
    state.view==='precos'?renderPrecos():renderComprar();
  calc();
}
function setView(view){state.view=view;save();render()}
function useBestPrice(i){
  var row=state.rows[i],places=pricedPlaces(row);
  if(row.done||!places.length)return;
  row.price=places[0].price;save();render();
}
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
function setPrice(i,v){state.rows[i].price=v.trim()===''?null:num(v);save();calc()}
function setUnit(i,u){
  var row=state.rows[i],base=qtyInBase(row);
  row.unit=u;
  row.qty=(u==='g'||u==='ml')?base*1000:base;
  save();render();
}
function removeRow(i){state.rows.splice(i,1);save();render()}
function calc(){
  var total=0,pred=0,extra=0,cart=0,done=0;
  state.rows.forEach(function(row){
    var v=subtotal(row);
    total+=v;
    if(row.added)extra+=v;else pred+=(row.predictedCents||0)/100;
    if(row.done){cart+=v;done++}
  });
  document.querySelectorAll('.item').forEach(function(el){
    var row=state.rows[+el.getAttribute('data-i')];
    el.querySelector('.now').textContent=brl(subtotal(row));
    var priceEl=el.querySelector('.price');
    if(priceEl)priceEl.classList.toggle('adjusted',
      row.price!=null&&row.lastPrice!=null&&Math.abs(row.price-row.lastPrice)>0.004);
  });
  document.getElementById('total').textContent=brl(total);
  document.getElementById('prevTotal').textContent=brl(pred);
  document.getElementById('extraTotal').textContent=extra>0?'incluídos no mercado +'+brl(extra):'';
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
    var already=state.rows.some(function(r){return r.id===c.id});
    return '<div class="result"><div><b>'+esc(c.name)+'</b><small>'+esc(c.category)+' · '
      +(c.price!=null?esc(c.ref)+' '+brl(c.price)+'/'+c.unit:esc(c.ref))
      +(already?' · já está na lista':'')+'</small></div>'
      +'<button class="plus" onclick="addCatalog(\\''+c.id.replace(/'/g,"\\\\'")+'\\')" aria-label="Adicionar">＋</button></div>';
  }).join('')||'<p class="note">Nada no catálogo com esse nome. Escreve abaixo.</p>';
}
function addCatalog(id){
  var c=null;
  DATA.catalog.forEach(function(x){if(x.id===id)c=x});
  if(!c)return;
  var found=null;
  state.rows.forEach(function(r){if(r.id===id)found=r});
  if(found){
    // Já está na lista: não duplica, soma 1 na quantidade.
    found.qty+=(found.unit==='g'||found.unit==='ml')?1000:1;found.done=false;
  }else{
    state.rows.push({id:c.id,name:c.name,category:c.category,ref:c.ref,qty:1,unit:c.unit,
      baseUnit:c.unit,price:c.price,lastPrice:c.price,
      predictedCents:c.price!=null?Math.round(c.price*100):0,
      missing:c.price==null,added:true,free:false,done:false});
  }
  save();closeSheet();setView('comprar');
  window.scrollTo(0,document.body.scrollHeight);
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
render();
</script></body></html>`;
}
