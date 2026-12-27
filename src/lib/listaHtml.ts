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
  ref: string;
  qty: number;
  unit: 'kg' | 'L' | 'un';
  /** Preço por kg/L/un em reais; null = preencher na loja. */
  price: number | null;
  predictedCents: number;
  missing: boolean;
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
  const ranking = cesta.ranking.map((r) => ({
    storeName: r.storeName,
    covered: r.covered,
    totalItems: r.totalItems,
    totalCents: Math.round(r.totalCents),
  }));
  const title = storeName ? `Comprar no ${storeName}` : input.listName;
  const dateLabel = input.updatedAt ? ymdToBr(input.updatedAt.slice(0, 10)) : '';
  const payload = JSON.stringify({ items, ranking, storeName, listName: input.listName })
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
.rank{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid #edf1ee;font-size:14px}
.rank:last-child{border:0}.rank b{font-size:15px}.win{color:#047857}.badge{background:#d1fae5;color:#065f46;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:800;white-space:nowrap}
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
.bar{position:fixed;left:0;right:0;bottom:0;background:#0f2e25;color:#fff;padding:13px 18px 18px;border-radius:22px 22px 0 0;box-shadow:0 -4px 18px #0003}
.bar .row{max-width:560px;margin:auto;display:flex;justify-content:space-between;align-items:end;gap:12px}
.bar small{opacity:.75}.total{font-size:27px;font-weight:900;line-height:1.1}.pred-total{font-size:13px;opacity:.85}.cart{color:#6ee7b7;font-weight:800;font-size:13px}
button.share{background:#f59e0b;border:0;border-radius:13px;padding:12px 14px;font-weight:900;color:#451a03;cursor:pointer}
.note{font-size:12px;color:#64748b;text-align:center}
</style></head><body>
<header class="hero"><small>LISTA DE COMPRA${dateLabel ? ` · ${dateLabel}` : ''}</small><h1>${escapeHtml(title)}</h1>
<p>${storeName ? 'Estabelecimento mais barato para a cesta inteira · uma opção de cada item' : 'Quantidade e preço editáveis na linha'}</p></header>
<main class="wrap">
<section class="card" id="rankCard"><h2>Comparação da cesta</h2><div id="ranking"></div>
<p class="note">Loja que falta item não ganha só por somar menos: primeiro cobre mais itens, depois menor total.</p></section>
<section class="card"><h2>Itens · toque no quadrado ao pegar</h2><div id="items"></div></section>
<section class="card missing" id="missingCard"><h2>Sem preço aqui</h2><div id="missing"></div>
<p class="note">Fica fora do previsto até preencher o preço na loja.</p></section>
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
function render(){
  var rank=document.getElementById('ranking');
  if(!DATA.ranking.length){document.getElementById('rankCard').style.display='none'}
  else rank.innerHTML=DATA.ranking.map(function(r,i){
    return '<div class="rank"><span><b>'+esc(r.storeName)+'</b>'+(i===0?' <span class="badge">mais barato</span>':'')
      +'<br><small>'+r.covered+' de '+r.totalItems+' itens com preço</small></span>'
      +'<b class="'+(i===0?'win':'')+'">'+brl(r.totalCents/100)+'</b></div>';
  }).join('');
  var html='',missingHtml='';
  DATA.items.forEach(function(it,i){
    var row=state.rows[i];
    var opts=unitOptions(it).map(function(u){
      return '<option value="'+u+'"'+(row.unit===u?' selected':'')+'>'+u+'</option>';
    }).join('');
    var line='<div class="item'+(row.done?' done':'')+'" data-i="'+i+'">'
      +'<button class="check" onclick="toggle('+i+')" aria-label="Marcar comprado">✓</button>'
      +'<div><div class="name">'+esc(it.name)+'</div><div class="ref">'+esc(it.ref)+'</div>'
      +'<div class="edit"><label>Qtd <input inputmode="decimal" value="'+fmtQty(row.qty)+'" oninput="setQty('+i+',this.value)"></label>'
      +'<select onchange="setUnit('+i+',this.value)" aria-label="Unidade">'+opts+'</select><span>×</span>'
      +'<label>R$ <input class="price" inputmode="decimal" placeholder="0,00" value="'
      +(row.price==null?'':fmtQty(row.price))+'" oninput="setPrice('+i+',this.value)"></label>'
      +'<span>/'+it.unit+'</span></div></div>'
      +'<div class="sub"><span class="now">R$ 0,00</span><span class="pred"></span></div></div>';
    if(it.missing)missingHtml+=line;else html+=line;
  });
  document.getElementById('items').innerHTML=html||'<p class="note">Nenhum item com preço aqui.</p>';
  document.getElementById('missing').innerHTML=missingHtml;
  if(!missingHtml)document.getElementById('missingCard').style.display='none';
  calc();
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
  var total=0,pred=0,cart=0,done=0;
  document.querySelectorAll('.item').forEach(function(el){
    var i=+el.getAttribute('data-i'),it=DATA.items[i],row=state.rows[i];
    var v=qtyInBaseUnit(row,it)*(row.price||0);
    el.querySelector('.now').textContent=brl(v);
    el.querySelector('.pred').textContent=it.predictedCents>0?'previsto '+brl(it.predictedCents/100):'sem previsto';
    total+=v;pred+=it.predictedCents/100;
    if(row.done){cart+=v;done++}
  });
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
