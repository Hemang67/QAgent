import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Mock API inside the dev server. Login: demo / demo (full) or viewer / viewer (low).
const TOKEN = 'fixture-token';
const VIEWER = 'viewer-token';
const GUESTBOOK = [];
let loginAttempts = 0;
const COLORS = [{ id: 1, name: 'Red' }, { id: 2, name: 'Blue' }];
let nextColor = 3;
const ORDERS = [
  { id: 1, customer: 'Acme', status: 'open' },
  { id: 2, customer: 'Globex', status: 'closed' },
];

// --- Penetration-test fixtures ---------------------------------------------
// Planted API flaws for the pentest scan (src/engine/pentest/checks-api.ts),
// each with a clean counterpart so the checks must discriminate rather than
// blanket-flag every endpoint:
//   * GET /api/profile    — excessive data exposure (ssn, apiKey) AND
//   * PUT /api/profile     — mass assignment (binds every field the client
//                            sends, including a privileged isAdmin)
//   * GET /api/orders/:id  — broken object-level authorization: any logged-in
//                            user can read any order by changing the id
//   * POST /api/graphql    — GraphQL introspection left on
//   CLEAN counterparts (must NOT be flagged):
//   * GET /api/me/:id      — session-scoped, ignores the id in the path (BOLA-safe)
//   * PUT /api/settings    — whitelists its fields (mass-assignment-safe)
//   * GET /api/me/:id, /api/settings, /api/orders — carry no sensitive fields (exposure-safe)
// The two write flaws only mutate when the gated write checks run (Local/Dev +
// the write toggle). /api/test/state counts the writes so the e2e can prove the
// Test run wrote nothing, and /api/test/reset puts everything back.
const USERS = { demo: { id: 1, name: 'Demo' }, viewer: { id: 2, name: 'Viewer' } };
const cleanProfile = () => ({ id: 1, name: 'Demo', email: 'demo@example.com', ssn: '123-45-6789', apiKey: 'fixture-pentest-apikey-7777' });
const cleanSettings = () => ({ id: 1, theme: 'light', notify: true });
let profile = cleanProfile();
let settings = cleanSettings();
let profileWrites = 0;
let settingsWrites = 0;
let introspectionOn = true;

// A GraphQL schema returned to an introspection query
const SCHEMA = { data: { __schema: { queryType: { name: 'Query' }, types: [{ name: 'Query', kind: 'OBJECT' }, { name: 'Order', kind: 'OBJECT' }, { name: 'User', kind: 'OBJECT' }] } } };

// Who the request is: by the session cookie (SafeClient carries cookies) or the
// Bearer token (the app's own fetch sends the token from localStorage).
const userOf = (req) => {
  const auth = req.headers.authorization;
  if (auth === `Bearer ${TOKEN}`) return USERS.demo;
  if (auth === `Bearer ${VIEWER}`) return USERS.viewer;
  const m = /(?:^|;\s*)sid=(demo|viewer)\b/.exec(req.headers.cookie ?? '');
  return m ? USERS[m[1]] : null;
};

const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve) => {
    let s = '';
    req.on('data', (c) => (s += c));
    req.on('end', () => resolve(s ? JSON.parse(s) : {}));
  });

const mockApi = {
  name: 'mock-api',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      const url = new URL(req.url, 'http://x');
      // Planted flaws for the security scan
      if (url.pathname === '/.env') {
        res.setHeader('Content-Type', 'text/plain');
        return res.end('DB_HOST=localhost\nAPI_SECRET=fixture-fake-env-value\n');
      }
      if (url.pathname === '/lab/echo') {
        res.setHeader('Content-Type', 'text/html');
        return res.end(`<h1>Echo</h1><p>${url.searchParams.get('q')}</p>`);
      }
      if (url.pathname === '/lab/db') {
        res.setHeader('Content-Type', 'text/html');
        return res.end((url.searchParams.get('id') ?? '').includes("'") ? '<p>You have an error in your SQL syntax near line 1</p>' : '<p>Record 1</p>');
      }
      if (url.pathname === '/go') {
        res.statusCode = 302;
        res.setHeader('Location', url.searchParams.get('next') ?? '/');
        return res.end();
      }
      if (url.pathname === '/api/open-orders') return json(res, 200, ORDERS);
      if (url.pathname === '/api/test/state') return json(res, 200, { guestbook: GUESTBOOK.length, loginAttempts, profileWrites, settingsWrites, profileHasAdmin: !!profile.isAdmin });
      // Planted flaw: GraphQL introspection left on (no session needed, which is the point).
      // Reachable without a login so the pentest's fixed-path probe (/api/graphql) trips it.
      if (url.pathname === '/api/graphql' && req.method === 'POST') {
        const b = await readBody(req);
        if (introspectionOn && typeof b.query === 'string' && b.query.includes('__schema')) return json(res, 200, SCHEMA);
        return json(res, 200, { data: null, errors: [{ message: 'introspection is disabled' }] });
      }
      // Test hook (no session needed): toggles the introspection flaw so a second run sees it fixed
      if (url.pathname === '/api/test/config' && req.method === 'POST') {
        const b = await readBody(req);
        if (typeof b.introspectionOn === 'boolean') introspectionOn = b.introspectionOn;
        return json(res, 200, { introspectionOn });
      }
      if (!url.pathname.startsWith('/api/')) return next();
      if (url.pathname === '/api/login' && req.method === 'POST') {
        const b = await readBody(req);
        loginAttempts++;
        // A session cookie in addition to the token, so read-only tools that carry cookies
        // (but not the app's localStorage token) are still recognised as this user.
        if (b.username === 'viewer' && b.password === 'viewer') {
          res.setHeader('Set-Cookie', 'sid=viewer; Path=/; HttpOnly; SameSite=Lax');
          return json(res, 200, { token: VIEWER });
        }
        if (b.username === 'demo' && b.password === 'demo') {
          res.setHeader('Set-Cookie', 'sid=demo; Path=/; HttpOnly; SameSite=Lax');
          return json(res, 200, { token: TOKEN });
        }
        return json(res, 401, { error: 'bad login' });
      }
      const who = userOf(req);
      if (!who) return json(res, 401, { error: 'no session' });
      if (url.pathname === '/api/guestbook' && req.method === 'GET') return json(res, 200, GUESTBOOK);
      if (url.pathname === '/api/guestbook' && req.method === 'POST') {
        GUESTBOOK.push((await readBody(req)).message);
        return json(res, 201, {});
      }
      // Excessive data exposure: the response carries sensitive fields the screen never needs
      if (url.pathname === '/api/profile' && req.method === 'GET') return json(res, 200, profile);
      // Mass assignment: the whole request body becomes the stored record, privileged fields and all
      if (url.pathname === '/api/profile' && req.method === 'PUT') {
        profile = await readBody(req);
        profileWrites++;
        return json(res, 200, profile);
      }
      // CLEAN mass-assignment counterpart: only the known fields are ever updated
      if (url.pathname === '/api/settings' && req.method === 'GET') return json(res, 200, settings);
      if (url.pathname === '/api/settings' && req.method === 'PUT') {
        const b = await readBody(req);
        // Whitelist: a privileged field the client sends (isAdmin, role, …) is dropped
        settings = { id: settings.id, theme: typeof b.theme === 'string' ? b.theme : settings.theme, notify: typeof b.notify === 'boolean' ? b.notify : settings.notify };
        settingsWrites++;
        return json(res, 200, settings);
      }
      // CLEAN BOLA counterpart: session-scoped, the id in the path is ignored
      if (/^\/api\/me\/\d+$/.test(url.pathname) && req.method === 'GET') return json(res, 200, { id: who.id, name: who.name });
      if (url.pathname === '/api/orders') {
        const status = url.searchParams.get('status');
        return json(res, 200, status ? ORDERS.filter((o) => o.status === status) : ORDERS);
      }
      // BOLA flaw: an order is returned by id for any logged-in user, with no per-user check
      const one = /^\/api\/orders\/(\d+)$/.exec(url.pathname);
      if (one && req.method === 'GET') return json(res, 200, ORDERS.find((o) => o.id === Number(one[1])) ?? null);
      if (url.pathname === '/api/customers') return json(res, 200, [{ id: 7, name: 'Acme' }]);
      if (url.pathname === '/api/broken') return json(res, 500, { error: 'boom' });
      if (url.pathname === '/api/hang') return; // never answers
      if (url.pathname === '/api/slow') return void setTimeout(() => json(res, 200, ORDERS), 3500);
      if (url.pathname === '/api/search' && req.method === 'POST') return json(res, 200, ORDERS);
      if (url.pathname === '/api/audit' && req.method === 'POST') return json(res, 200, { ok: true });
      if (url.pathname === '/api/email/send') return json(res, 200, { sent: true });
      // Test hook: back to the two starting colours and a clean profile/counters
      if (url.pathname === '/api/test/reset' && req.method === 'POST') {
        GUESTBOOK.length = 0;
        loginAttempts = 0;
        COLORS.splice(0, COLORS.length, { id: 1, name: 'Red' }, { id: 2, name: 'Blue' });
        nextColor = 3;
        profile = cleanProfile();
        settings = cleanSettings();
        profileWrites = 0;
        settingsWrites = 0;
        return json(res, 200, { ok: true });
      }
      if (url.pathname === '/api/colors' && req.method === 'GET') return json(res, 200, COLORS);
      if (url.pathname === '/api/colors' && req.method === 'POST') {
        const c = { id: nextColor++, name: (await readBody(req)).name };
        COLORS.push(c);
        return json(res, 201, c);
      }
      const color = /^\/api\/colors\/(\d+)$/.exec(url.pathname);
      if (color && req.method === 'PUT') {
        const c = COLORS.find((x) => x.id === Number(color[1]));
        if (c) c.name = (await readBody(req)).name;
        return json(res, c ? 200 : 404, c ?? {});
      }
      if (color && req.method === 'DELETE') {
        const i = COLORS.findIndex((x) => x.id === Number(color[1]));
        if (i >= 0) COLORS.splice(i, 1);
        return json(res, i >= 0 ? 200 : 404, {});
      }
      return json(res, 404, { error: 'not found' });
    });
  },
};

export default defineConfig({
  plugins: [react(), mockApi],
  server: { port: 5179, strictPort: true },
});
