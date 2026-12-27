import { displayProductName } from './productName';
import { ymdToBr } from './dates';
import type { CestaEscolhida, CestaItem } from './listaCesta';

export interface ListaHtmlInput {
  listId: string;
  listName: string;
  updatedAt: string;
  cesta: CestaEscolhida;
}

interface HtmlItem {
  name: string;
  category: string;
  ref: string;
  qty: number;
  unit: 'kg' | 'L' | 'un';
  /** Preço por kg/L/un em reais; null = preencher na loja. */
  price: number | null;
  predictedCents: number;
  missing: boolean;
}

interface HtmlStoreEntry {
  /** Preço por kg/L/un em reais na última compra naquele lugar. */
  price: number;
  date: string;
}

interface HtmlStore {
  label: string;
  chosen: boolean;
  covered: number;
  totalItems: number;
  /** Alinhado com `items`; null = sem última compra daquele item ali. */
  entries: Array<HtmlStoreEntry | null>;
}

function toHtmlItem(item: CestaItem, storeName: string | null): HtmlItem {
  const p = item.product;
  const dim = p.baseUnit ?? p.dim ?? 'UN';
  const unit = dim === 'G' ? 'kg' : dim === 'ML' ? 'L' : 'un';
  const qty = dim === 'UN' ? p.qtyBase : p.qtyBase / 1000;
  const offer = item.offer;
  const price = offer
    ? (dim === 'UN' ? offer.unitPriceBaseCents : offer.unitPriceBaseCents * 1000) / 100
    : null;
  let ref: string;
  if (offer) {
    ref = `última compra${storeName ? ` no ${storeName}` : ''}${offer.date ? ` · ${ymdToBr(offer.date)}` : ''}`;
  } else if (item.reference) {
    const r = item.reference;
    const rp = (dim === 'UN' ? r.unitPriceBaseCents : r.unitPriceBaseCents * 1000) / 100;
    ref = `sem preço aqui · última no ${r.storeName}: R$ ${rp.toFixed(2).replace('.', ',')}/${unit}`;
  } else {
    ref = 'sem preço em notas lidas · preencher na loja';
  }
  return {
    name: displayProductName(p.name),
    category: p.parentCategoryName
      ? `${p.parentCategoryName} ▸ ${p.categoryName}`
      : p.categoryName ?? 'Sem categoria',
    ref,
    qty,
    unit,
    price,
    predictedCents: Math.round(item.subtotalCents),
    missing: !offer,
  };
}

/**
 * HTML único e offline da lista: esposa abre no navegador, marca ao pegar,
 * edita quantidade e preço NA LINHA (kg/L/un — conversão na hora) e vê
 * previsto × vai ficando. Estado salvo no aparelho dela (localStorage).
 */
export function buildListaHtml(input: ListaHtmlInput): string {
  const { cesta } = input;
  const storeName = cesta.chosen?.storeName ?? null;
  const items: HtmlItem[] = cesta.chosen
    ? cesta.chosen.items.map((i) => toHtmlItem(i, storeName))
    : cesta.missing.map((i) => toHtmlItem(i, null));
  const title = storeName ? `Comprar no ${storeName}` : input.listName;
  const dateLabel = input.updatedAt ? ymdToBr(input.updatedAt.slice(0, 10)) : '';
  // Visão por estabelecimento só no HTML: última compra de cada item em
  // cada lugar, para consultar/filtrar. Não soma lojas nem repete o total
  // da cesta — previsto/vai ficando continuam sendo da lista escolhida.
  const nameCount = new Map<string, number>();
  for (const loja of cesta.ranking) {
    nameCount.set(loja.storeName, (nameCount.get(loja.storeName) ?? 0) + 1);
  }
  const nameSeen = new Map<string, number>();
  const stores: HtmlStore[] = cesta.ranking.map((loja) => {
    const seen = (nameSeen.get(loja.storeName) ?? 0) + 1;
    nameSeen.set(loja.storeName, seen);
    return {
      label: (nameCount.get(loja.storeName) ?? 0) > 1
        ? `${loja.storeName} (${seen})`
        : loja.storeName,
      chosen: cesta.chosen?.key === loja.key,
      covered: loja.covered,
      totalItems: loja.totalItems,
      entries: loja.items.map((item) => {
        if (!item.offer) return null;
        const dim = item.product.baseUnit ?? item.product.dim ?? 'UN';
        return {
          price: (dim === 'UN'
            ? item.offer.unitPriceBaseCents
            : item.offer.unitPriceBaseCents * 1000) / 100,
          date: item.offer.date ? ymdToBr(item.offer.date) : '',
        };
      }),
    };
  });
  const payload = JSON.stringify({ items, stores, storeName, listName: input.listName })
    .replace(/</g, '\\u003c');
  const storageKey = `myfinance-lista-${input.listId}-${input.updatedAt}`;

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(input.listName)}${storeName ? ` — ${escapeHtml(storeName)}` : ''}</title>
<style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#eef2f0;color:#12211a}
.hero{background:#064e3b;color:#fff;padding:22px 18px 18px;border-radius:0 0 26px 26px}
.hero small{opacity:.75;font-weight:600;letter-spacing:.04em}.hero h1{margin:2px 0 4px;font-size:27px}.hero p{margin:0;opacity:.85;font-size:14px}
.wrap{max-width:560px;margin:auto;padding:14px 14px 132px}
.card{background:#fff;border-radius:18px;padding:14px;margin-bottom:12px;box-shadow:0 1px 4px #0001}
h2{font-size:15px;margin:4px 0 10px;color:#334155}
.item{display:grid;grid-template-columns:34px 1fr auto;gap:8px;align-items:start;padding:11px 0;border-bottom:1px solid #edf1ee}
.item:last-child{border:0}.check{width:28px;height:28px;border-radius:9px;border:2px solid #94a3b8;background:#fff;font-size:17px;color:#fff;cursor:pointer;padding:0}
.done .check{background:#059669;border-color:#059669}.done .name{text-decoration:line-through;color:#64748b}
.name{font-weight:700;font-size:15px}.ref{font-size:12px;color:#64748b;margin-top:2px}
.edit{display:flex;gap:6px;margin-top:8px;align-items:center;flex-wrap:wrap}
.edit label{font-size:11px;color:#64748b;font-weight:700}
input{width:72px;padding:8px;border:1px solid #cbd5e1;border-radius:10px;font-size:15px;text-align:center;background:#f8fafc}
input.price{width:92px}select{padding:8px 4px;border:1px solid #cbd5e1;border-radius:10px;font-size:14px;background:#f8fafc}
.sub{text-align:right;white-space:nowrap;padding-top:3px}.sub .now{font-weight:800}.sub .pred{display:block;font-size:11px;color:#64748b;font-weight:600}
.missing{background:#fffbeb;border:1px solid #fde68a}
.views{display:grid;grid-template-columns:1fr 1fr 1.25fr;gap:6px;background:#dce7e1;border-radius:15px;padding:5px;margin-bottom:12px}
.views button{border:0;border-radius:11px;padding:10px 4px;background:transparent;color:#335146;font-weight:800;font-size:13px;cursor:pointer}
.views button.active{background:#064e3b;color:#fff;box-shadow:0 2px 7px #064e3b33}
.chips{display:flex;gap:7px;overflow-x:auto;padding:2px 1px 10px;scrollbar-width:none}
.chips::-webkit-scrollbar{display:none}
.chip{flex:0 0 auto;border:1px solid #cbd5e1;background:#fff;color:#334155;border-radius:999px;padding:8px 12px;font-weight:700;font-size:13px;cursor:pointer;max-width:78vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chip.active{background:#064e3b;border-color:#064e3b;color:#fff}
.group-head{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
.group-total{text-align:right;white-space:nowrap;font-weight:800;color:#065f46}
.group-total small{display:block;color:#64748b;font-weight:600}
.store-meta{font-size:13px;color:#475569;margin:-4px 0 8px}
.ref-item{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:start;padding:11px 0;border-bottom:1px solid #edf1ee}
.ref-item:last-child{border:0}.ref-price{font-weight:800;text-align:right;white-space:nowrap}
.ref-price small{display:block;color:#64748b;font-weight:600;margin-top:2px}
.use{margin-top:7px;border:1px solid #a7f3d0;background:#ecfdf5;color:#065f46;border-radius:10px;padding:7px 10px;font-weight:800;cursor:pointer}
.use:disabled{opacity:.45;cursor:default}
.use-all{width:100%;border:0;background:#064e3b;color:#fff;border-radius:13px;padding:12px;font-weight:900;cursor:pointer;margin:2px 0 8px}
.badge{display:inline-block;background:#fef3c7;color:#92400e;border-radius:999px;padding:2px 7px;font-size:11px;font-weight:800;margin-left:5px;vertical-align:1px}
.bar{position:fixed;left:0;right:0;bottom:0;background:#0f2e25;color:#fff;padding:13px 18px 18px;border-radius:22px 22px 0 0;box-shadow:0 -4px 18px #0003}
.bar .row{max-width:560px;margin:auto;display:flex;justify-content:space-between;align-items:end;gap:12px}
.bar small{opacity:.75}.total{font-size:27px;font-weight:900;line-height:1.1}.pred-total{font-size:13px;opacity:.85}.cart{color:#6ee7b7;font-weight:800;font-size:13px}
button.share{background:#f59e0b;border:0;border-radius:13px;padding:12px 14px;font-weight:900;color:#451a03;cursor:pointer}
.note{font-size:12px;color:#64748b;text-align:center}
</style></head><body>
<header class="hero"><small>LISTA DE COMPRA${dateLabel ? ` · ${dateLabel}` : ''}</small><h1>${escapeHtml(title)}</h1>
<p>${storeName ? 'Estabelecimento mais barato para a cesta inteira · uma opção de cada item' : 'Quantidade e preço editáveis na linha'}</p></header>
<main class="wrap">
<nav class="views" aria-label="Visão da lista">
<button id="view-lista" onclick="setView('lista')">Lista</button>
<button id="view-categoria" onclick="setView('categoria')">Por categoria</button>
<button id="view-estabelecimento" onclick="setView('estabelecimento')">Por estabelecimento</button>
</nav>
<div id="content"></div>
<p class="note">Quantidade e preço editáveis na linha · cálculo na hora · funciona sem internet · fica salvo neste aparelho</p>
</main>
<footer class="bar"><div class="row"><div>
<small>Vai ficando</small><div class="total" id="total">R$ 0,00</div>
<div class="pred-total" id="predTotal"></div><span class="cart" id="cart"></span>
</div><button class="share" onclick="share()">Compartilhar resumo</button></div></footer>
<script>
var DATA=${payload};
var KEY=${JSON.stringify(storageKey)};
var brl=function(v){return v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})};
var num=function(s){var v=parseFloat(String(s).replace(/\\./g,'').replace(',','.'));return isFinite(v)?v:0};
var fmtQty=function(v){return String(Math.round(v*1000)/1000).replace('.',',')};
var state=null;
try{state=JSON.parse(localStorage.getItem(KEY)||'null')}catch(e){}
if(!state||!state.rows||state.rows.length!==DATA.items.length){
  state={rows:DATA.items.map(function(it){return{qty:it.qty,unit:it.unit,price:it.price,done:false}})};
}
if(['lista','categoria','estabelecimento'].indexOf(state.view)<0)state.view='lista';
if(typeof state.category!=='string')state.category='';
if(typeof state.store!=='number'||state.store<0||state.store>=DATA.stores.length)state.store=0;
function unitOptions(it){
  if(it.unit==='kg')return['kg','g'];
  if(it.unit==='L')return['L','ml'];
  return['un'];
}
function qtyInBaseUnit(row,it){
  if(it.unit==='kg'&&row.unit==='g')return row.qty/1000;
  if(it.unit==='L'&&row.unit==='ml')return row.qty/1000;
  return row.qty;
}
function itemLine(it,i){
  var row=state.rows[i];
  var opts=unitOptions(it).map(function(u){
    return '<option value="'+u+'"'+(row.unit===u?' selected':'')+'>'+u+'</option>';
  }).join('');
  return '<div class="item'+(row.done?' done':'')+'" data-i="'+i+'">'
    +'<button class="check" onclick="toggle('+i+')" aria-label="Marcar comprado">✓</button>'
    +'<div><div class="name">'+esc(it.name)
    +(state.view==='lista'?'<span class="badge">'+esc(it.category)+'</span>':'')
    +'</div><div class="ref">'+esc(it.ref)+'</div>'
    +'<div class="edit"><label>Qtd <input inputmode="decimal" value="'+fmtQty(row.qty)+'" oninput="setQty('+i+',this.value)"></label>'
    +'<select onchange="setUnit('+i+',this.value)" aria-label="Unidade">'+opts+'</select><span>×</span>'
    +'<label>R$ <input class="price" inputmode="decimal" placeholder="0,00" value="'
    +(row.price==null?'':fmtQty(row.price))+'" oninput="setPrice('+i+',this.value)"></label>'
    +'<span>/'+it.unit+'</span></div></div>'
    +'<div class="sub"><span class="now">R$ 0,00</span><span class="pred"></span></div></div>';
}
function categories(){
  var out=[];
  DATA.items.forEach(function(it){if(out.indexOf(it.category)<0)out.push(it.category)});
  return out.sort(function(a,b){return a.localeCompare(b,'pt-BR')});
}
function renderLista(){
  var html='',missingHtml='';
  DATA.items.forEach(function(it,i){
    if(it.missing)missingHtml+=itemLine(it,i);else html+=itemLine(it,i);
  });
  return '<section class="card"><h2>Itens · toque no quadrado ao pegar</h2>'
    +(html||'<p class="note">Nenhum item com preço aqui.</p>')+'</section>'
    +(missingHtml
      ?'<section class="card missing"><h2>Sem preço aqui</h2>'+missingHtml
        +'<p class="note">Fica fora do previsto até preencher o preço na loja.</p></section>'
      :'');
}
function renderCategoria(){
  var cats=categories();
  if(state.category&&cats.indexOf(state.category)<0)state.category='';
  var chips='<div class="chips"><button class="chip'+(!state.category?' active':'')
    +'" onclick="setCategory(\\'\\')">Todas</button>'
    +cats.map(function(cat){
      return '<button class="chip'+(state.category===cat?' active':'')
        +'" onclick="setCategory(this.getAttribute(\\'data-cat\\'))" data-cat="'+esc(cat)+'">'
        +esc(cat)+'</button>';
    }).join('')+'</div>';
  var groups=cats.filter(function(cat){return !state.category||state.category===cat})
    .map(function(cat){
      var lines='';
      DATA.items.forEach(function(it,i){if(it.category===cat)lines+=itemLine(it,i)});
      return '<section class="card"><div class="group-head"><h2>'+esc(cat)+'</h2>'
        +'<div class="group-total" data-cat-total="'+esc(cat)+'"></div></div>'+lines+'</section>';
    }).join('');
  return chips+(groups||'<section class="card"><p class="note">Nenhum item nesta categoria.</p></section>');
}
function renderEstabelecimento(){
  if(!DATA.stores.length){
    return '<section class="card"><h2>Por estabelecimento</h2>'
      +'<p class="note">Sem última compra em notas lidas para estes itens.</p></section>';
  }
  var store=DATA.stores[state.store];
  var chips='<div class="chips">'+DATA.stores.map(function(st,i){
    return '<button class="chip'+(i===state.store?' active':'')+'" onclick="setStore('+i+')">'
      +esc(st.label)+(st.chosen?' · mais barato':'')+'</button>';
  }).join('')+'</div>';
  var lines=DATA.items.map(function(it,i){
    var entry=store.entries[i],row=state.rows[i];
    var price=entry
      ?'<div class="ref-price">'+brl(entry.price)+'/'+it.unit
        +'<small data-store-est="'+i+'"></small>'
        +'<button class="use" onclick="useStorePrice('+i+')"'
        +(row.price!=null&&Math.abs(row.price-entry.price)<0.000001?' disabled':'')
        +'>Usar este preço</button></div>'
      :'<div class="ref-price">sem preço<small>sem última compra aqui</small></div>';
    return '<div class="ref-item"><div><div class="name">'+esc(it.name)+'</div>'
      +'<div class="ref">'+esc(it.category)
      +(entry&&entry.date?' · última compra em '+esc(entry.date):'')
      +' · qtd na lista: '+fmtQty(row.qty)+' '+esc(row.unit)+'</div></div>'+price+'</div>';
  }).join('');
  return chips+'<section class="card"><h2>'+esc(store.label)
    +(store.chosen?'<span class="badge">mais barato</span>':'')+'</h2>'
    +'<p class="store-meta">Última compra de cada item neste lugar · '
    +store.covered+' de '+store.totalItems+' item(ns) com preço aqui</p>'
    +'<button class="use-all" onclick="useAllStorePrices()">Usar preços deste lugar na lista</button>'
    +lines
    +'<p class="note">Consulta por estabelecimento: não soma lojas nem muda o previsto da cesta escolhida.</p></section>';
}
function render(){
  ['lista','categoria','estabelecimento'].forEach(function(view){
    var el=document.getElementById('view-'+view);
    el.className=state.view===view?'active':'';
    el.setAttribute('aria-pressed',state.view===view?'true':'false');
  });
  document.getElementById('content').innerHTML=
    state.view==='categoria'?renderCategoria()
    :state.view==='estabelecimento'?renderEstabelecimento()
    :renderLista();
  calc();
}
function setView(view){state.view=view;save();render()}
function setCategory(cat){state.category=cat;save();render()}
function setStore(i){state.store=i;save();render()}
function useStorePrice(i){
  var entry=DATA.stores[state.store].entries[i];
  if(!entry)return;
  state.rows[i].price=entry.price;save();render();
}
function useAllStorePrices(){
  DATA.stores[state.store].entries.forEach(function(entry,i){
    if(entry)state.rows[i].price=entry.price;
  });
  save();render();
}
function esc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function save(){try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){}}
function setQty(i,v){state.rows[i].qty=num(v);save();calc()}
function setPrice(i,v){state.rows[i].price=v.trim()===''?null:num(v);save();calc()}
function setUnit(i,u){
  var it=DATA.items[i],row=state.rows[i];
  var base=qtyInBaseUnit(row,it);
  row.unit=u;
  row.qty=(u==='g'||u==='ml')?base*1000:base;
  save();render();
}
function toggle(i){state.rows[i].done=!state.rows[i].done;save();render()}
function calc(){
  var total=0,pred=0,cart=0,done=0,byCategory={};
  DATA.items.forEach(function(it,i){
    var row=state.rows[i];
    var v=qtyInBaseUnit(row,it)*(row.price||0);
    total+=v;pred+=it.predictedCents/100;
    if(row.done){cart+=v;done++}
    if(!byCategory[it.category])byCategory[it.category]={now:0,pred:0};
    byCategory[it.category].now+=v;
    byCategory[it.category].pred+=it.predictedCents/100;
  });
  document.querySelectorAll('.item').forEach(function(el){
    var i=+el.getAttribute('data-i'),it=DATA.items[i],row=state.rows[i];
    var v=qtyInBaseUnit(row,it)*(row.price||0);
    el.querySelector('.now').textContent=brl(v);
    el.querySelector('.pred').textContent=it.predictedCents>0?'previsto '+brl(it.predictedCents/100):'sem previsto';
  });
  document.querySelectorAll('[data-cat-total]').forEach(function(el){
    var group=byCategory[el.getAttribute('data-cat-total')]||{now:0,pred:0};
    el.innerHTML=brl(group.now)+'<small>previsto '+brl(group.pred)+'</small>';
  });
  if(DATA.stores.length){
    var store=DATA.stores[state.store];
    document.querySelectorAll('[data-store-est]').forEach(function(el){
      var i=+el.getAttribute('data-store-est'),it=DATA.items[i],entry=store.entries[i];
      if(entry)el.textContent='na qtd da lista: '+brl(qtyInBaseUnit(state.rows[i],it)*entry.price);
    });
  }
  document.getElementById('total').textContent=brl(total);
  document.getElementById('predTotal').textContent='Previsto: '+brl(pred);
  document.getElementById('cart').textContent='No carrinho: '+brl(cart)+' · '+done+'/'+DATA.items.length;
}
function share(){
  var lines=DATA.items.map(function(it,i){
    var row=state.rows[i];
    var v=qtyInBaseUnit(row,it)*(row.price||0);
    return (row.done?'✓ ':'· ')+it.name+' — '+fmtQty(row.qty)+' '+row.unit+' × '+brl(row.price||0)+'/'+it.unit+' = '+brl(v);
  });
  var t=(DATA.storeName?'Lista — '+DATA.storeName:'Lista de compra')
    +'\\nPrevisto: '+document.getElementById('predTotal').textContent.replace('Previsto: ','')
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
