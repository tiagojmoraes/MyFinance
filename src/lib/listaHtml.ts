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
  predictedCents: number;
  missing: boolean;
}

interface HtmlCatalogEntry {
  id: string;
  name: string;
  category: string;
  unit: HtmlUnit;
  /** Último preço no estabelecimento escolhido; null = sem preço ali. */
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
  return p.parentCategoryName
    ? `${p.parentCategoryName} ▸ ${p.categoryName}`
    : p.categoryName ?? 'Sem categoria';
}

const offerStoreKey = (o: ListaCompraOffer) => `${o.cnpj ?? '_'}::${o.storeName}`;

function toHtmlItem(item: CestaItem, storeName: string | null): HtmlItem {
  const p = item.product;
  const unit = unitOf(p);
  const qty = unit === 'un' ? p.qtyBase : p.qtyBase / 1000;
  const offer = item.offer;
  let ref: string;
  if (offer) {
    ref = `última compra${storeName ? ` no ${storeName}` : ''}${offer.date ? ` · ${ymdToBr(offer.date)}` : ''}`;
  } else if (item.reference) {
    const r = item.reference;
    ref = `última no ${r.storeName}: R$ ${priceOf(r, unit).toFixed(2).replace('.', ',')}/${unit}`;
  } else {
    ref = 'preencher na loja';
  }
  return {
    id: p.productId,
    name: displayProductName(p.name),
    category: categoryOf(p),
    ref,
    qty,
    unit,
    price: offer ? priceOf(offer, unit) : null,
    predictedCents: Math.round(item.subtotalCents),
    missing: !offer,
  };
}

/**
 * HTML único e offline da lista, em duas visões:
 * - Comprar: itens agrupados por categoria, marcar ao pegar, editar
 *   quantidade/preço NA LINHA (kg/L/un, conversão g/ml na hora), adicionar
 *   item do catálogo inteiro embutido ou item livre. Previsto da lista é
 *   congelado; incluídos no mercado aparecem separados no rodapé.
 * - Por estabelecimento: cada item agrupado no lugar onde a última
 *   compra foi mais barata, com "Usar preço" levando o valor para Comprar.
 *   Item sem última compra em lugar nenhum simplesmente não aparece.
 * Estado salvo no aparelho de quem compra (localStorage).
 */
export function buildListaHtml(input: ListaHtmlInput): string {
  const { cesta } = input;
  const storeName = cesta.chosen?.storeName ?? null;
  const chosenKey = cesta.chosen?.key ?? null;
  const items: HtmlItem[] = cesta.chosen
    ? cesta.chosen.items.map((i) => toHtmlItem(i, storeName))
    : cesta.missing.map((i) => toHtmlItem(i, null));
  const title = storeName ? `Comprar no ${storeName}` : input.listName;
  const dateLabel = input.updatedAt ? ymdToBr(input.updatedAt.slice(0, 10)) : '';

  const catalogProducts = input.catalog ?? [];
  const catalog: HtmlCatalogEntry[] = catalogProducts.map((p) => {
    const unit = unitOf(p);
    const offer = chosenKey
      ? p.offers.find((o) => offerStoreKey(o) === chosenKey) ?? null
      : null;
    const latest = p.offers.slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0] ?? null;
    return {
      id: p.productId,
      name: displayProductName(p.name),
      category: categoryOf(p),
      unit,
      price: offer ? priceOf(offer, unit) : null,
      ref: offer
        ? `último aqui${offer.date ? ` · ${ymdToBr(offer.date)}` : ''}`
        : latest
          ? `última no ${latest.storeName}`
          : 'preencher na loja',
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
        ? `${loja.storeName} (${seen})`
        : loja.storeName,
      chosen: chosenKey === loja.key,
      prices,
    };
  });

  const categories = [...new Set([
    ...items.map((i) => i.category),
    ...catalog.map((c) => c.category),
  ])].sort((a, b) => a.localeCompare(b, 'pt-BR'));

  const payload = JSON.stringify({ items, catalog, stores, categories, storeName, listName: input.listName })
    .replace(/</g, '\\u003c');
  const storageKey = `myfinance-lista-${input.listId}-${input.updatedAt}`;

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(input.listName)}${storeName ? ` — ${escapeHtml(storeName)}` : ''}</title>
<style>
*{box-sizing:border-box;margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
body{background:#eef1ee;color:#17211a;padding-bottom:118px}
header{background:#0b4f3a;color:#fff;padding:20px 18px 16px;border-radius:0 0 24px 24px}
header small{opacity:.75;font-weight:700;letter-spacing:.05em;font-size:11px}
header h1{font-size:24px;margin-top:2px}header p{opacity:.85;margin-top:4px;font-size:14px}
.tabs{display:flex;background:#fff;margin:14px;border-radius:999px;padding:4px;box-shadow:0 1px 6px #0001}
.tabs button{flex:1;border:0;background:transparent;padding:12px 6px;border-radius:999px;font-size:16px;font-weight:600;color:#5b6b60;cursor:pointer}
.tabs button.on{background:#0b4f3a;color:#fff}
main{padding:0 14px;max-width:620px;margin:auto}
h2{font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#68766c;margin:18px 4px 8px}
.card{background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 1px 6px #0001}
.item{display:flex;gap:12px;padding:14px;border-bottom:1px solid #edf0ed;align-items:flex-start}
.item:last-child{border-bottom:0}
.check{width:30px;height:30px;border:2px solid #b9c6bc;border-radius:9px;flex:none;margin-top:2px;display:grid;place-items:center;color:#fff;font-weight:800;cursor:pointer;background:#fff;padding:0;font-size:16px}
.done .check{background:#15965c;border-color:#15965c}.done .name{text-decoration:line-through;color:#8a968d}
.body{flex:1;min-width:0}.name{font-weight:700;font-size:16px}
.tag{display:inline-block;background:#fff3d6;color:#8a5a00;font-size:11px;font-weight:700;border-radius:999px;padding:2px 8px;margin-left:6px;vertical-align:2px}
.ref{font-size:12px;color:#7c8a80;margin-top:2px}
.row{display:flex;gap:6px;margin-top:9px;align-items:center;flex-wrap:wrap}
.field{display:flex;align-items:center;gap:5px;background:#f3f6f3;border-radius:10px;padding:7px;font-size:14px;white-space:nowrap}
.field input{width:52px;border:0;background:transparent;font-size:15px;font-weight:700;text-align:right;outline:0;color:#17211a}
.step{width:34px;height:34px;border:0;border-radius:9px;background:#dff3e7;color:#0b4f3a;font-size:20px;font-weight:800;line-height:1;cursor:pointer;flex:none;padding:0}
.step:active{background:#bfe6cf}
.field input.price{width:66px}
.field select{border:0;background:transparent;font-size:14px;font-weight:700;outline:0;color:#17211a;padding:0}
.sub{text-align:right;white-space:nowrap}.sub b{font-size:17px}.sub span{display:block;color:#8a968d;font-size:12px;margin-top:3px}
.remove{border:0;background:transparent;color:#b91c1c;font-weight:700;font-size:12px;cursor:pointer;padding:4px 0 0}
.add{width:100%;margin-top:16px;border:2px dashed #15965c;background:#eefaf2;color:#0b4f3a;font-size:17px;font-weight:800;border-radius:18px;padding:16px;cursor:pointer}
.note{color:#68766c;font-size:13px;margin:10px 4px}
.refitem{display:flex;justify-content:space-between;gap:10px;padding:14px;border-bottom:1px solid #edf0ed;align-items:center}
.refitem:last-child{border-bottom:0}.refitem small{color:#7c8a80;display:block;margin-top:3px}
.refprice{text-align:right;white-space:nowrap}.refprice b{font-size:16px}
.use{border:0;background:#e7f4ec;color:#0b4f3a;font-weight:700;border-radius:999px;padding:9px 12px;cursor:pointer;margin-top:6px}
.use:disabled{opacity:.45;cursor:default}
footer{position:fixed;left:12px;right:12px;bottom:12px;background:#10251d;color:#fff;border-radius:20px;padding:14px 16px;display:flex;justify-content:space-between;align-items:center;gap:12px;box-shadow:0 8px 24px #0003;z-index:5;max-width:596px;margin:auto}
footer small{opacity:.75;display:block}footer .total{font-size:22px;font-weight:900}
footer .side{text-align:right}footer .side small{font-size:12px}
button.share{background:#f59e0b;border:0;border-radius:12px;padding:10px 12px;font-weight:900;color:#451a03;cursor:pointer;margin-top:6px}
.sheet{position:fixed;inset:0;background:#0008;z-index:10;display:none}
.sheet.open{display:block}
.panel{position:absolute;left:0;right:0;bottom:0;top:56px;background:#f7f9f7;border-radius:24px 24px 0 0;padding:18px 14px;overflow:auto;max-width:620px;margin:auto}
.panel h3{font-size:20px;margin:2px 4px 12px}
.search{width:100%;border:2px solid #cfd9d1;border-radius:14px;padding:14px;font-size:17px;outline:0;background:#fff;color:#17211a}
.result{display:flex;justify-content:space-between;gap:10px;background:#fff;border-radius:14px;padding:14px;margin-top:10px;align-items:center;box-shadow:0 1px 4px #0001}
.result small{color:#7c8a80;display:block;margin-top:3px}
.plus{border:0;background:#15965c;color:#fff;width:42px;height:42px;border-radius:50%;font-size:24px;font-weight:800;flex:none;cursor:pointer}
.free{margin-top:18px;background:#fff;border-radius:16px;padding:14px;box-shadow:0 1px 4px #0001}
.free b{font-size:16px}.free p{color:#7c8a80;font-size:13px;margin:4px 0 10px}
.free input,.free select{width:100%;border:1.5px solid #cfd9d1;border-radius:10px;padding:11px;font-size:16px;margin-top:8px;background:#fff;color:#17211a}
.free .grid{display:flex;gap:8px}.free .grid>*{flex:1;min-width:0}
.free button{width:100%;margin-top:12px;border:0;background:#0b4f3a;color:#fff;font-size:16px;font-weight:800;border-radius:12px;padding:13px;cursor:pointer}
.close{position:absolute;right:14px;top:14px;border:0;background:#e7eee8;width:38px;height:38px;border-radius:50%;font-size:18px;cursor:pointer}
.hidden{display:none}
</style></head><body>
<header><small>LISTA DE COMPRA${dateLabel ? ` · ${dateLabel}` : ''}</small><h1>${escapeHtml(title)}</h1>
<p>${storeName ? 'Cesta mais barata num lugar só · quantidade e preço editáveis na linha' : 'Quantidade e preço editáveis na linha'}</p></header>
<nav class="tabs" aria-label="Visão da lista">
<button id="tab-comprar" onclick="setView('comprar')">Comprar</button>
<button id="tab-precos" onclick="setView('precos')">Por estabelecimento</button>
</nav>
<main id="content"></main>
<footer><div><small>Vai ficando</small><div class="total" id="total">R$ 0,00</div><small id="cart"></small></div>
<div class="side"><small id="prevTotal"></small><small id="extraTotal"></small>
<button class="share" onclick="share()">Compartilhar resumo</button></div></footer>

<div class="sheet" id="sheet"><div class="panel">
<button class="close" onclick="closeSheet()" aria-label="Fechar">✕</button>
<h3>Adicionar item</h3>
<input class="search" id="q" placeholder="Buscar no catálogo…" oninput="renderResults()">
<div id="results"></div>
<div class="free"><b>Não achou? Escreve aqui</b>
<p>Item fora do catálogo entra sem previsto e vai marcado no resumo pra classificar depois.</p>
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
var esc=function(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')};
var norm=function(s){return String(s).normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').toLowerCase()};
function freshRows(){
  return DATA.items.map(function(it){
    return {id:it.id,name:it.name,category:it.category,ref:it.ref,qty:it.qty,unit:it.unit,
      baseUnit:it.unit,price:it.price,predictedCents:it.predictedCents,missing:it.missing,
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
function itemLine(row,i){
  var opts=unitOptions(row).map(function(u){
    return '<option value="'+u+'"'+(row.unit===u?' selected':'')+'>'+u+'</option>';
  }).join('');
  var pred=row.free||(row.missing&&!row.added)?'sem previsto'
    :'previsto '+brl((row.predictedCents||0)/100);
  return '<div class="item'+(row.done?' done':'')+'" data-i="'+i+'">'
    +'<button class="check" onclick="toggle('+i+')" aria-label="Marcar comprado">'+(row.done?'✓':'')+'</button>'
    +'<div class="body"><div class="name">'+esc(row.name)
    +(row.added&&!row.free?'<span class="tag">incluído</span>':'')
    +(row.free?'<span class="tag">fora do catálogo</span>':'')
    +'</div><div class="ref">'+esc(row.ref||'')+'</div>'
    +'<div class="row"><div class="field">'
    +'<button class="step" onclick="stepQty('+i+',-1)" aria-label="Diminuir quantidade">−</button>'
    +'<input class="qty" inputmode="decimal" value="'+fmtQty(row.qty)
    +'" oninput="setQty('+i+',this.value)" aria-label="Quantidade">'
    +'<select onchange="setUnit('+i+',this.value)" aria-label="Unidade">'+opts+'</select>'
    +'<button class="step" onclick="stepQty('+i+',1)" aria-label="Aumentar quantidade">＋</button></div>'
    +'<label class="field">R$ <input class="price" inputmode="decimal" placeholder="0,00" value="'
    +(row.price==null?'':fmtQty(row.price))+'" oninput="setPrice('+i+',this.value)" aria-label="Preço">'
    +' /'+row.baseUnit+'</label>'
    +(row.added?'<button class="remove" onclick="removeRow('+i+')">remover</button>':'')
    +'</div></div>'
    +'<div class="sub"><b class="now">R$ 0,00</b><span>'+pred+'</span></div></div>';
}
function renderComprar(){
  var cats=[];
  state.rows.forEach(function(r){if(cats.indexOf(r.category)<0)cats.push(r.category)});
  cats.sort(function(a,b){return a.localeCompare(b,'pt-BR')});
  var html=cats.map(function(cat){
    var lines='';
    state.rows.forEach(function(row,i){if(row.category===cat)lines+=itemLine(row,i)});
    return '<h2>'+esc(cat)+'</h2><section class="card">'+lines+'</section>';
  }).join('');
  return html
    +'<button class="add" onclick="openSheet()">＋ Adicionar item</button>'
    +'<p class="note">Faltou alguma coisa? Busca no catálogo ou escreve o item. Entra na conta na hora, sem mexer no previsto da lista.</p>';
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
    var others=places.slice(1).map(function(pl){
      return esc(pl.label)+' '+brl(pl.price)+'/'+row.baseUnit;
    }).join(' · ');
    groups[best.label].lines+='<div class="refitem"><div><b>'+esc(row.name)+'</b><small>'
      +'mais barato aqui'+(best.date?' · última compra em '+esc(best.date):'')
      +' · na qtd da lista: '+brl(qtyInBase(row)*best.price)
      +(others?'<br>outros lugares: '+others:'')
      +'</small></div>'
      +'<div class="refprice"><b>'+brl(best.price)+'/'+row.baseUnit+'</b>'
      +'<button class="use" onclick="useBestPrice('+i+')"'
      +(row.price!=null&&Math.abs(row.price-best.price)<0.000001?' disabled':'')
      +'>Usar preço</button></div></div>';
  });
  if(!order.length){
    return '<section class="card"><div class="refitem"><div><b>Nada pra comparar ainda</b>'
      +'<small>Nenhum item da lista tem última compra em notas lidas.</small></div></div></section>';
  }
  order.sort(function(a,b){
    return (groups[b].chosen-groups[a].chosen)||a.localeCompare(b,'pt-BR');
  });
  return order.map(function(label){
    return '<h2>Melhor no '+esc(label)+(groups[label].chosen?' · cesta da lista':'')+'</h2>'
      +'<section class="card">'+groups[label].lines+'</section>';
  }).join('')
    +'<p class="note">Item por item, onde a última compra foi mais barata. “Usar preço” leva o valor pra aba Comprar.</p>';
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
  if(!places.length)return;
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
  var el=document.querySelector('.item[data-i="'+i+'"] .qty');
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
  });
  document.getElementById('total').textContent=brl(total);
  document.getElementById('prevTotal').textContent='Previsto da lista '+brl(pred);
  document.getElementById('extraTotal').textContent=extra>0?'incluídos no mercado +'+brl(extra):'';
  document.getElementById('cart').textContent=done+' de '+state.rows.length+' no carrinho · '+brl(cart);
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
    found.qty+=(found.unit==='g'||found.unit==='ml')?1000:1;
  }else{
    state.rows.push({id:c.id,name:c.name,category:c.category,ref:c.ref,qty:1,unit:c.unit,
      baseUnit:c.unit,price:c.price,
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
    price:priceText===''?null:num(priceText),predictedCents:0,missing:false,
    added:true,free:true,done:false});
  save();closeSheet();setView('comprar');
  window.scrollTo(0,document.body.scrollHeight);
}
function share(){
  var pred=0,extra=0;
  var lines=state.rows.map(function(row){
    var v=subtotal(row);
    if(row.added)extra+=v;else pred+=(row.predictedCents||0)/100;
    return (row.done?'✓ ':'· ')+row.name
      +(row.added&&!row.free?' [incluído]':'')+(row.free?' [fora do catálogo]':'')
      +' — '+fmtQty(row.qty)+' '+row.unit+' × '+brl(row.price||0)+'/'+row.baseUnit+' = '+brl(v);
  });
  var t=(DATA.storeName?'Lista — '+DATA.storeName:'Lista de compra')
    +'\\nPrevisto da lista: '+brl(pred)
    +(extra>0?' · incluídos no mercado: +'+brl(extra):'')
    +' · Vai ficando: '+document.getElementById('total').textContent
    +'\\n'+document.getElementById('cart').textContent+'\\n\\n'+lines.join('\\n');
  if(navigator.share)navigator.share({text:t});else alert(t);
}
render();
</script></body></html>`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
