/**
 * pluggy-proxy — Cloudflare Worker (plano gratuito).
 *
 * Por que existe: a Pluggy exige que o CLIENT_SECRET nunca saia do servidor
 * (docs: "never expose your CLIENT_SECRET in client-side code"). O app
 * MyFinance não tem servidor próprio — este Worker é o pedacinho de servidor
 * que guarda o segredo e só entrega para o app o que é de vida curta:
 *   · POST /auth          -> apiKey válida por 2h (troca CLIENT_ID+SECRET)
 *   · POST /connect-token -> accessToken de 30 min para o widget Connect
 * O app chama https://api.pluggy.ai direto com a apiKey (padrão do Quick Start).
 *
 * Proteção: os dois endpoints exigem o cabeçalho X-Pluggy-Proxy-Key com a
 * senha PROXY_KEY (variável de ambiente). Sem ela, o Worker não responde
 * nada útil — mesmo quem descobrir a URL não lê os dados do banco.
 * Nenhum segredo aparece em log, resposta de erro ou neste arquivo.
 *
 * Variáveis de ambiente (nunca commitar valores — usar `wrangler secret put`):
 *   PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET, PROXY_KEY
 */

const PLUGGY_API = 'https://api.pluggy.ai';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
    },
  });
}

function corsPreflight() {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-Pluggy-Proxy-Key',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    },
  });
}

async function pluggyAuth(env) {
  const res = await fetch(`${PLUGGY_API}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientId: env.PLUGGY_CLIENT_ID,
      clientSecret: env.PLUGGY_CLIENT_SECRET,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, status: res.status };
  return { ok: true, apiKey: data.apiKey };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return corsPreflight();
    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true });
    }
    if (request.method !== 'POST') return json({ error: 'rota_nao_encontrada' }, 404);

    // Chave do proxy: sem ela, nenhum endpoint responde.
    if (!env.PROXY_KEY || request.headers.get('X-Pluggy-Proxy-Key') !== env.PROXY_KEY) {
      return json({ error: 'proxy_key_invalida' }, 401);
    }
    if (!env.PLUGGY_CLIENT_ID || !env.PLUGGY_CLIENT_SECRET) {
      return json({ error: 'credenciais_nao_configuradas' }, 500);
    }

    try {
      if (url.pathname === '/auth') {
        const auth = await pluggyAuth(env);
        if (!auth.ok) return json({ error: 'pluggy_auth_falhou' }, auth.status);
        return json({ apiKey: auth.apiKey });
      }

      if (url.pathname === '/connect-token') {
        const auth = await pluggyAuth(env);
        if (!auth.ok) return json({ error: 'pluggy_auth_falhou' }, auth.status);
        const body = await request.json().catch(() => ({}));
        const res = await fetch(`${PLUGGY_API}/connect_token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-API-KEY': auth.apiKey },
          body: JSON.stringify({ options: body.options ?? { clientUserId: 'myfinance-1' } }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return json({ error: 'pluggy_connect_token_falhou' }, res.status);
        return json({ accessToken: data.accessToken });
      }

      return json({ error: 'rota_nao_encontrada' }, 404);
    } catch {
      return json({ error: 'proxy_falhou' }, 502);
    }
  },
};
