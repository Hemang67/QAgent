import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';
import { isFullScan, looksBlocked, rateFor, SafeClient, ScanBlocked } from '../src/engine/security/client';
import { checkSecrets, mask } from '../src/engine/security/project';
import { BUILD_ASSET, checkJsSecrets, checkJwt, gradeCsp, parseJwt } from '../src/engine/security/passive';
import { checkCors, checkSsti } from '../src/engine/security/active';
import { buildPlan, inspectProject } from '../src/planner/plan';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qagent-sec-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const fake = (status: number, headers: Record<string, string> = {}, body = 'ok') => {
  const calls: string[] = [];
  const request = { get: async (url: string) => (calls.push(url), { status: () => status, headers: () => headers, text: async () => body }) };
  return { request: request as any, calls };
};
const OWN = ['https://app.example.com'];

describe('safe client', () => {
  it('never sends requests to other domains or blocked endpoints', async () => {
    const f = fake(200);
    const c = new SafeClient(f.request, OWN, ['/api/email/send'], 1000);
    expect(await c.get('https://other.example.org/x')).toBeNull();
    expect(await c.get('https://app.example.com/api/email/send')).toBeNull();
    expect(f.calls).toEqual([]);
    expect(await c.get('https://app.example.com/ok')).not.toBeNull();
    expect(f.calls).toHaveLength(1);
  });

  it('stops every later request after the first sign of a firewall', async () => {
    const f = fake(429);
    const c = new SafeClient(f.request, OWN, [], 1000);
    await expect(c.get('https://app.example.com/a')).rejects.toBeInstanceOf(ScanBlocked);
    await expect(c.get('https://app.example.com/b')).rejects.toBeInstanceOf(ScanBlocked);
    expect(f.calls).toHaveLength(1);
  });

  it('spaces requests out', async () => {
    const c = new SafeClient(fake(200).request, OWN, [], 20);
    const t = Date.now();
    for (let i = 0; i < 3; i++) await c.get('https://app.example.com/x');
    expect(Date.now() - t).toBeGreaterThanOrEqual(90);
  });

  it('tells a firewall from an ordinary denied page', () => {
    expect(looksBlocked(429, {}, '')).toBe(true);
    expect(looksBlocked(403, { 'cf-mitigated': 'challenge' }, '')).toBe(true);
    expect(looksBlocked(403, {}, 'Attack detected')).toBe(true);
    expect(looksBlocked(403, {}, 'You may not open this page')).toBe(false);
    expect(looksBlocked(404, {}, 'captcha')).toBe(false);
  });

  it('is gentlest on Live, and full scans are Local and Dev only', () => {
    expect(rateFor('live')).toBe(2);
    expect(['local', 'dev', 'test', 'live'].filter((e) => isFullScan(e as any))).toEqual(['local', 'dev']);
  });
});

describe('secrets in code', () => {
  it('finds keys, masks values, skips placeholders and environment lookups', async () => {
    const root = path.join(dir, 'p');
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'a.js'), `const password = "hunter2-real-value";\nconst token = "ghp_${'a'.repeat(36)}";`);
    fs.writeFileSync(path.join(root, 'src', 'b.js'), 'const password = "your-password-here";\nconst apiKey = process.env.KEY;\nconst secret = "${SECRET_VALUE}";');
    fs.writeFileSync(path.join(root, '.env'), 'API_SECRET=real-env-value-1\nAPP_NAME=shop\nDB_PASSWORD=changeme\n');
    const found = await checkSecrets(root);
    expect(found.map((f) => f.url).sort()).toEqual(['.env:1', 'src/a.js:1', 'src/a.js:2']);
    expect(JSON.stringify(found)).not.toMatch(/hunter2-real-value|real-env-value-1|aaaaaaaaaa/);
    expect(mask('abcdefghijkl')).toBe('abcd********');
  });
});

describe('planning the scan', () => {
  const info = inspectProject(path.resolve(__dirname, '..', 'fixtures', 'react-router-app'));
  const live = { ...info, urls: { ...info.urls, live: { url: 'https://app.example.com' } } };

  it('refuses Live without LIVE SECURITY typed', () => {
    expect(() => buildPlan(live, { envs: ['live'], types: ['security'], logins: {} })).toThrow(/LIVE SECURITY/);
    expect(() => buildPlan(live, { envs: ['live'], types: ['security'], logins: {}, confirmLiveSecurity: 'LIVE' })).toThrow(/LIVE SECURITY/);
    expect(buildPlan(live, { envs: ['live'], types: ['security'], logins: {}, confirmLiveSecurity: 'LIVE SECURITY' }).jobs).toHaveLength(1);
  });
});

describe('secrets in served JS bundles', () => {
  const surveyWith = (scripts: string[]) => ({ pages: [{ scripts } as any], apis: new Map() }) as any;

  it('finds a leaked cloud key in a bundle, masks it, and never follows other domains', async () => {
    const key = `AKIA${'A'.repeat(16)}`;
    const f = fake(200, { 'content-type': 'application/javascript' }, `var x="${key}";`);
    const client = new SafeClient(f.request, OWN, [], 1000);
    const found = await checkJsSecrets(surveyWith(['https://app.example.com/app.js', 'https://cdn.other.org/evil.js']), client);
    expect(found).toHaveLength(1);
    expect(found[0].evidence).toContain('AKIA');
    expect(found[0].evidence).not.toContain(key); // masked, not the full value
    // The off-domain script was refused by SafeClient
    expect(f.calls).toEqual(['https://app.example.com/app.js']);
  });

  it('ignores a bundle with no token-shaped secret', async () => {
    const f = fake(200, {}, 'const greeting = "hello world";');
    const client = new SafeClient(f.request, OWN, [], 1000);
    expect(await checkJsSecrets(surveyWith(['https://app.example.com/app.js']), client)).toEqual([]);
  });
});

describe('CORS misconfiguration', () => {
  it('flags a server that reflects any Origin with credentials', async () => {
    const request = {
      get: async (_url: string, opts: any) => ({
        status: () => 200,
        headers: () => ({ 'access-control-allow-origin': opts?.headers?.origin, 'access-control-allow-credentials': 'true' }),
        text: async () => 'ok',
      }),
    };
    const client = new SafeClient(request as any, OWN, [], 1000);
    const s = { pages: [], apis: new Map([['https://app.example.com/api/me', {}]]) } as any;
    const found = await checkCors(client, s, 'https://app.example.com');
    expect(found).toHaveLength(1);
    expect(found[0].severity).toBe('High');
  });

  it('does not flag a server that echoes only its own fixed origin', async () => {
    const request = {
      get: async () => ({ status: () => 200, headers: () => ({ 'access-control-allow-origin': 'https://app.example.com' }), text: async () => 'ok' }),
    };
    const client = new SafeClient(request as any, OWN, [], 1000);
    const s = { pages: [], apis: new Map([['https://app.example.com/api/me', {}]]) } as any;
    expect(await checkCors(client, s, 'https://app.example.com')).toEqual([]);
  });
});

describe('template injection signals', () => {
  const evaluate = (v: string) => v.replace(/\{\{7\*7\}\}|\$\{7\*7\}|<%=7\*7%>|#\{7\*7\}/g, '49');

  it('flags a parameter the server evaluates as a template', async () => {
    const request = {
      get: async (url: string) => ({ status: () => 200, headers: () => ({}), text: async () => evaluate(new URL(url).searchParams.get('q') ?? '') }),
    };
    const client = new SafeClient(request as any, OWN, [], 1000);
    const s = { pages: [{ queryLinks: ['https://app.example.com/search?q=hello'] } as any], apis: new Map() } as any;
    const found = await checkSsti(client, s);
    expect(found).toHaveLength(1);
    expect(found[0].evidence).toMatch(/49/);
  });

  it('does not flag a parameter that only reflects the raw text', async () => {
    const request = {
      get: async (url: string) => ({ status: () => 200, headers: () => ({}), text: async () => `you said: ${new URL(url).searchParams.get('q') ?? ''}` }),
    };
    const client = new SafeClient(request as any, OWN, [], 1000);
    const s = { pages: [{ queryLinks: ['https://app.example.com/search?q=hello'] } as any], apis: new Map() } as any;
    expect(await checkSsti(client, s)).toEqual([]);
  });
});

describe('CSP quality grading', () => {
  it('flags weak sources but passes a strict policy', () => {
    expect(gradeCsp("default-src 'self'; script-src 'self'")).toEqual([]);
    expect(gradeCsp("script-src 'self' 'unsafe-inline'")).toContain("script-src allows 'unsafe-inline'");
    expect(gradeCsp("script-src 'self' 'unsafe-eval'")).toContain("script-src allows 'unsafe-eval'");
    expect(gradeCsp('script-src *')).toContain('script-src allows any host');
    expect(gradeCsp("default-src 'self'; script-src https:")).toContain('script-src allows any host');
    // No script-src and no default-src means scripts are unrestricted
    expect(gradeCsp("img-src 'self'")).toContain('no script-src or default-src directive');
  });
});

describe('JWT weaknesses', () => {
  const makeJwt = (header: object, payload: object) => {
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return `${enc(header)}.${enc(payload)}.signature`;
  };

  it('decodes a well-formed token and ignores non-tokens', () => {
    expect(parseJwt('not.a.jwt')).toBeNull();
    expect(parseJwt('abc')).toBeNull();
    const t = makeJwt({ alg: 'HS256', typ: 'JWT' }, { sub: '1', exp: 9999999999 });
    expect(parseJwt(t)?.header.alg).toBe('HS256');
  });

  it('flags alg:none and missing expiry, and masks nothing it should not', () => {
    const none = makeJwt({ alg: 'none' }, { sub: 'admin' });
    const noExp = makeJwt({ alg: 'HS256' }, { sub: '1' });
    const good = makeJwt({ alg: 'HS256' }, { sub: '1', exp: 9999999999 });
    const f = checkJwt([
      { where: 'localStorage "jwt"', value: none },
      { where: 'cookie "session"', value: noExp },
      { where: 'localStorage "ok"', value: good },
    ]);
    const checks = f.map((x) => x.evidence);
    expect(checks.some((e) => /alg.*none/i.test(e))).toBe(true);
    expect(checks.some((e) => /never expires|no .*exp/i.test(e))).toBe(true);
    // The good token produces no finding
    expect(f.every((x) => !x.url.includes('"ok"'))).toBe(true);
  });
});

describe('logged-out access', () => {
  it('does not treat framework and build files as app data', () => {
    for (const p of ['/_next/static/development/_devPagesManifest.json', '/_next/static/webpack/abc.webpack.hot-update.json', '/@vite/client', '/node_modules/.vite/deps/react.js', '/assets/index-abc.js', '/manifest.json'])
      expect(BUILD_ASSET.test(p), p).toBe(true);
    for (const p of ['/api/items', '/api/orders/1', '/graphql', '/data/manifests']) expect(BUILD_ASSET.test(p), p).toBe(false);
  });
});

describe('SafeClient.send', () => {
  const stub = (status: number, body = 'ok') => {
    const calls: { method: string; url: string; options: any }[] = [];
    const verb = (method: string) => async (url: string, options: any) =>
      (calls.push({ method, url, options }), { status: () => status, headers: () => ({}), text: async () => body });
    const request = { get: verb('GET'), post: verb('POST'), put: verb('PUT'), patch: verb('PATCH') };
    return { request: request as any, calls };
  };

  it('refuses a non-GET to a foreign origin (returns null, no request made)', async () => {
    const f = stub(200);
    const c = new SafeClient(f.request, OWN, [], 1000);
    expect(await c.send('POST', 'https://evil.example.org/x', {})).toBeNull();
    expect(f.calls).toEqual([]);
  });

  it('sends a non-GET to an own-origin URL and returns the body', async () => {
    const f = stub(200, '{"ok":true}');
    const c = new SafeClient(f.request, OWN, [], 1000);
    for (const method of ['POST', 'PUT', 'PATCH'] as const) {
      const out = await c.send(method, 'https://app.example.com/api', { a: 1 }, { 'x-test': '1' });
      expect(out?.body).toBe('{"ok":true}');
    }
    expect(f.calls.map((call) => call.method)).toEqual(['POST', 'PUT', 'PATCH']);
    expect(f.calls[0].options).toEqual({ maxRedirects: 0, timeout: 15_000, failOnStatusCode: false, data: { a: 1 }, headers: { 'x-test': '1' } });
    expect(c.requests).toBe(3);
  });

  it('throws ScanBlocked when the answer looks like a firewall', async () => {
    const f = stub(429);
    const owner = new SafeClient(f.request, OWN, [], 1000);
    const c = new SafeClient(f.request, OWN, [], 1000, owner);
    await expect(c.send('POST', 'https://app.example.com/a', {})).rejects.toBeInstanceOf(ScanBlocked);
    // the block is shared: no later request of either method leaves
    await expect(owner.send('PUT', 'https://app.example.com/b', {})).rejects.toBeInstanceOf(ScanBlocked);
    await expect(owner.get('https://app.example.com/c')).rejects.toBeInstanceOf(ScanBlocked);
    expect(f.calls).toHaveLength(1);
    expect(owner.requests).toBe(1);
  });

  it('refuses a blocked endpoint', async () => {
    const f = stub(200);
    const c = new SafeClient(f.request, OWN, ['/admin'], 1000);
    expect(await c.send('POST', 'https://app.example.com/admin', {})).toBeNull();
    expect(f.calls).toEqual([]);
  });
});
