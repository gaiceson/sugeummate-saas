// Stand-in for Google and Kakao in the E2E tests: a consent page that asks who you are, then a token
// exchange that checks client, redirect URI, one-time code and PKCE the way the real services do.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

const codes = new Map();
const tokens = new Map();
const attr = (s) => String(s ?? '').replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);

async function form(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return new URLSearchParams(body);
}

export function startOAuthMock(port) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const [, provider, step] = url.pathname.split('/');
    const json = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (step === 'authorize') {
      const q = Object.fromEntries(url.searchParams);
      const back = new URL(q.redirect_uri);
      back.searchParams.set('state', q.state);
      if (q.cancel) back.searchParams.set('error', 'access_denied');
      else if (q.email) {
        const code = randomBytes(16).toString('hex');
        codes.set(code, { provider, ...q });
        back.searchParams.set('code', code);
      } else {
        const hidden = Object.entries(q).map(([k, v]) => `<input type="hidden" name="${attr(k)}" value="${attr(v)}">`).join('');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(`<h1>${attr(provider)} mock</h1><form>${hidden}<label>email <input name="email"></label><label>name <input name="name"></label><label><input type="checkbox" name="unverified" value="1"> unverified</label><button>agree</button><button name="cancel" value="1">cancel</button></form>`);
      }
      return res.writeHead(302, { Location: back.toString() }).end();
    }
    if (step === 'token' && req.method === 'POST') {
      const f = await form(req);
      const grant = codes.get(f.get('code'));
      codes.delete(f.get('code'));
      const ok = grant && grant.provider === provider && f.get('grant_type') === 'authorization_code' && f.get('client_id') === grant.client_id && f.get('client_secret') === `${provider}-e2e-secret`
        && f.get('redirect_uri') === grant.redirect_uri && grant.code_challenge_method === 'S256' && createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url') === grant.code_challenge;
      if (!ok) return json(400, { error: 'invalid_grant' });
      const access_token = randomBytes(16).toString('hex');
      tokens.set(access_token, grant);
      return json(200, { access_token, token_type: 'bearer', expires_in: 3600 });
    }
    const who = step === 'profile' && tokens.get((req.headers.authorization ?? '').replace('Bearer ', ''));
    if (!who || who.provider !== provider) return json(401, { error: 'invalid_token' });
    const id = parseInt(createHash('sha256').update(who.email).digest('hex').slice(0, 10), 16);
    const verified = !who.unverified;
    return json(200, provider === 'google'
      ? { sub: String(id), email: who.email, email_verified: verified, name: who.name }
      : { id, kakao_account: { email: who.email, is_email_valid: true, is_email_verified: verified, profile: { nickname: who.name } } });
  });
  server.listen(port, '127.0.0.1');
  return server;
}
