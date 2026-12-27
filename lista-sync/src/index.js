// Lista de compras por link sincronizado — Worker separado, gratuito.
//
// O app sobe a página da lista já criptografada (AES-256-GCM) e gera
// um link curto secreto: /#<segredo>. O segredo fica no fragmento,
// que o navegador nunca envia ao servidor; dele a página deriva o
// endereço da gaveta e a chave. Aqui só existem pacotes fechados:
//   doc:<id>   página da lista criptografada (criada uma vez)
//   state:<id> andamento criptografado (marcação, preços de hoje)
// Validade da lista: 3 dias da criação. Passou disso, acabou — quem
// clicar vê "Lista expirada" e pede uma lista nova. Sem renovação:
// salvar o andamento não estica a validade da lista.

const TTL_SECONDS = 3 * 24 * 60 * 60;
const MAX_DOC_BYTES = 1024 * 1024;
const MAX_STATE_BYTES = 256 * 1024;
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

// Página de abertura: baixa o pacote, abre com a chave do fragmento,
// carrega o andamento salvo e mostra a lista. Sem a chave certa (ou
// com o link expirado), não mostra nada da lista.
const SHELL = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lista de compras</title>
<meta name="description" content="Toque para abrir, marcar e ajustar preços. Salva sozinha.">
<meta property="og:title" content="Lista de compras">
<meta property="og:description" content="Toque para abrir, marcar e ajustar preços. Salva sozinha.">
<meta property="og:type" content="website">
<meta property="og:image" content="https://lista.tiagoj-moraes.workers.dev/og.svg">
<style>body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#edf2ee;color:#1b2a20;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px;box-sizing:border-box}
.box{background:#fff;border-radius:20px;padding:28px 24px;max-width:360px;text-align:center;box-shadow:0 4px 24px rgba(7,61,43,.12)}
.box h1{font-size:20px;margin:0 0 8px}.box p{color:#66766b;font-size:14.5px;line-height:1.45;margin:0}
.spin{width:34px;height:34px;border:4px solid #dfe9e1;border-top-color:#0a5c40;border-radius:50%;margin:0 auto 16px;animation:g 0.9s linear infinite}
@keyframes g{to{transform:rotate(360deg)}}</style></head><body>
<div class="box" id="box"><div class="spin"></div><h1>Abrindo a lista…</h1></div>
<script>
function b64ToBytes(t){var bin=atob(t),out=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);return out}
function b64urlToBytes(t){t=t.replace(/-/g,'+').replace(/_/g,'/');while(t.length%4)t+='=';return b64ToBytes(t)}
async function openBlob(text,key){
  var blob=b64ToBytes(text.trim());
  var plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:blob.slice(0,12)},key,blob.slice(12));
  return new TextDecoder().decode(plain);
}
function fail(msg,title){
  document.getElementById('box').innerHTML='<h1>'+(title||'Não consegui abrir')+'</h1><p>'+msg+'</p>';
}
async function deriveAll(){
  // Link curto: um segredo só deriva gaveta e chave, com separação.
  // Link antigo /l/<id>#<chave> continua valendo até expirar.
  var secret=b64urlToBytes(location.hash.slice(1));
  var oldId=(location.pathname.match(/^\\/l\\/([A-Za-z0-9_-]+)$/)||[])[1];
  if(oldId){
    return {id:oldId,key:await crypto.subtle.importKey('raw',secret,'AES-GCM',false,['decrypt'])};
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
  return {id:id,key:await crypto.subtle.importKey('raw',await derive('key'),'AES-GCM',false,['decrypt'])};
}
(async function(){
  if(!location.hash){fail('Este link está incompleto. Peça um link novo da lista.');return}
  try{
    var derived=await deriveAll();
    var id=derived.id,key=derived.key;
    var docRes=await fetch('/api/'+id+'/doc');
    if(docRes.status===404){fail('Este link passou da validade de 3 dias. Peça uma lista nova.','Lista expirada');return}
    if(!docRes.ok)throw new Error('doc '+docRes.status);
    var doc=JSON.parse(await openBlob(await docRes.text(),key));
    // Andamento salvo: sair e voltar continua de onde parou, em
    // qualquer aparelho. Sem andamento ainda, a lista nasce limpa.
    try{
      var stRes=await fetch('/api/'+id+'/state');
      if(stRes.ok){
        var state=await openBlob(await stRes.text(),key);
        JSON.parse(state);
        localStorage.setItem(doc.storageKey,state);
      }
    }catch(e){}
    // Mostra a lista sem sair deste endereço (o andamento sincroniza
    // pelo id da URL): troca o documento e executa o script da página.
    var parsed=new DOMParser().parseFromString(doc.html,'text/html');
    document.head.innerHTML=parsed.head.innerHTML;
    document.body.innerHTML=parsed.body.innerHTML;
    parsed.querySelectorAll('script').forEach(function(old){
      var sc=document.createElement('script');
      sc.textContent=old.textContent;
      document.body.appendChild(sc);
    });
  }catch(e){
    fail('Confira a conexão e abra o link de novo. Se continuar, peça um link novo da lista.');
  }
})();
</script></body></html>`;

function text(body, status = 200, type = 'text/plain; charset=utf-8') {
  return new Response(body, {
    status,
    headers: { 'content-type': type, 'cache-control': 'no-store' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);

    // Raiz é o link curto novo; /l/<id> mantém links antigos até
    // expirarem (3 dias). A prévia (Open Graph) vai na página.
    if (request.method === 'GET' && parts.length === 0) {
      return text(SHELL, 200, 'text/html; charset=utf-8');
    }
    if (request.method === 'GET' && parts[0] === 'l' && ID_RE.test(parts[1] ?? '')) {
      return text(SHELL, 200, 'text/html; charset=utf-8');
    }
    if (request.method === 'GET' && parts[0] === 'og.svg' && parts.length === 1) {
      return text(
        '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512">'
        + '<rect width="512" height="512" rx="96" fill="#0a5c40"/>'
        + '<text x="256" y="330" font-size="240" text-anchor="middle">🛒</text></svg>',
        200, 'image/svg+xml; charset=utf-8',
      );
    }

    if (parts[0] !== 'api' || !ID_RE.test(parts[1] ?? '')) {
      return text('não encontrado', 404);
    }
    const [, id, kind] = parts;
    if (kind !== 'doc' && kind !== 'state') return text('não encontrado', 404);
    const kvKey = `${kind}:${id}`;

    if (request.method === 'GET') {
      const value = await env.LISTAS.get(kvKey);
      return value == null ? text('expirado', 404) : text(value);
    }

    if (request.method === 'PUT') {
      const body = await request.text();
      const max = kind === 'doc' ? MAX_DOC_BYTES : MAX_STATE_BYTES;
      if (!body || body.length > max) return text('tamanho inválido', 413);
      if (kind === 'doc') {
        // Página nasce uma vez: id já usado não é sobrescrito.
        if ((await env.LISTAS.get(kvKey)) != null) return text('já existe', 409);
      } else if ((await env.LISTAS.get(`doc:${id}`)) == null) {
        // Andamento só para lista que existe (e ainda não expirou).
        return text('expirado', 404);
      }
      await env.LISTAS.put(kvKey, body, { expirationTtl: TTL_SECONDS });
      return text('ok');
    }

    return text('método não permitido', 405);
  },
};
