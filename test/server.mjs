import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function maskApiKey(key) {
  if (!key || typeof key !== 'string') return '';
  if (key.length <= 18) return key.startsWith('sk_live_') ? 'sk_live_••••' : 'sk_test_••••';
  return `${key.slice(0, 14)}••••${key.slice(-4)}`;
}

function loadTestEnv() {
  const envPath = join(dirname(fileURLToPath(import.meta.url)), '.env');
  if (!existsSync(envPath)) return;
  for (const rawLine of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1).trim();
    }
    if (key && (!(key in process.env) || process.env[key] === '')) {
      process.env[key] = val;
    }
  }
}
loadTestEnv();

const PORT = Number(process.env.TEST_APP_PORT ?? 5050);
const SAKURAPAY_API_BASE = (
  process.env.SAKURAPAY_API_BASE ?? 'https://api.sakurapay.site/api/v1'
).replace(/\/$/, '');
const CSRF_TOKEN = randomBytes(32).toString('hex');
const SCRIPT_NONCE = randomBytes(16).toString('base64');

const initialApiKey = (process.env.SAKURAPAY_API_KEY ?? '').trim();

const state = {
  apiKey: initialApiKey,
  webhookSecret: process.env.SAKURAPAY_WEBHOOK_SECRET ?? '',
  abaLinkUrl:
    process.env.SAKURAPAY_TEST_ABA_LINK ??
    'https://link.payway.com.kh/ABAPAYiW5910137',
  payments: [],
  webhooks: [],
  lastApiSpeed: null,
  apiSpeedSamples: [],
};

const ALLOWED_ORIGINS = new Set([
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`,
]);

function isTrustedHarnessControlRequest(req, requireJsonBody = false) {
  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(String(origin))) {
    return false;
  }
  const csrf = req.headers['x-test-csrf-token'];
  if (typeof csrf !== 'string' || csrf.length !== CSRF_TOKEN.length) {
    return false;
  }
  if (!timingSafeEqual(Buffer.from(csrf), Buffer.from(CSRF_TOKEN))) {
    return false;
  }
  if (requireJsonBody) {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    if (!contentType.startsWith('application/json')) {
      return false;
    }
  }
  return true;
}

function verifySignature(rawBody, signatureHeader, secret) {
  if (!secret || !signatureHeader) return false;
  const parts = String(signatureHeader).split(',');
  let ts;
  let v1;
  for (const part of parts) {
    const [k, v] = part.trim().split('=');
    if (k === 't') ts = v;
    if (k === 'v1') v1 = v;
  }
  if (!ts || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false;
  const expected = createHmac('sha256', secret)
    .update(`${ts}.${rawBody}`, 'utf8')
    .digest('hex');
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(v1, 'hex'));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  return { raw, json: raw ? JSON.parse(raw) : {} };
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data, null, 2));
}

function recordApiSpeed(action, durationMs, status, ok) {
  const entry = {
    action,
    durationMs,
    status,
    ok,
    measuredAt: new Date().toISOString(),
  };
  state.lastApiSpeed = entry;
  state.apiSpeedSamples.unshift(durationMs);
  if (state.apiSpeedSamples.length > 20) {
    state.apiSpeedSamples.length = 20;
  }
  return entry;
}

function getApiSpeedSummary() {
  const count = state.apiSpeedSamples.length;
  const avgMs = count
    ? Math.round(state.apiSpeedSamples.reduce((a, b) => a + b, 0) / count)
    : null;
  const minMs = count ? Math.min(...state.apiSpeedSamples) : null;
  return {
    last: state.lastApiSpeed,
    avgMs,
    minMs,
    count,
  };
}

async function callSakuraPay(path, options = {}) {
  const startedAt = performance.now();
  const res = await fetch(`${SAKURAPAY_API_BASE}${path}`, options);
  const text = await res.text();
  const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  return { ok: res.ok, status: res.status, body, durationMs };
}

const HTML_PAGE = `<!doctype html>
<html lang="km">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>SakuraPay · ផ្ទាំងតេស្តសម្រាប់ Developer (ពេលវេលាពិត)</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Kantumruy+Pro:ital,wght@0,300..700;1,300..700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #faf9ff;
      --primary: #7c3aed;
      --deep: #5b21b6;
      --lavender: #ede9fe;
      --soft: #f5f0ff;
      --text: #1f1735;
      --muted: #6f6689;
      --border: rgba(124, 58, 237, 0.14);
      --glass: rgba(255, 255, 255, 0.78);
      font-family: 'Kantumruy Pro', 'Plus Jakarta Sans', 'Noto Sans Khmer', 'Inter', ui-sans-serif, system-ui, sans-serif;
      color: var(--text);
    }
    input, select, button { font-family: inherit; }
    code, pre { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background-color: var(--bg);
      background-image:
        radial-gradient(circle at 8% 8%, rgba(221, 214, 254, 0.78) 0%, rgba(250, 249, 255, 0) 42%),
        radial-gradient(circle at 92% 10%, rgba(243, 232, 255, 0.9) 0%, rgba(250, 249, 255, 0) 46%),
        radial-gradient(circle at 50% 95%, rgba(252, 231, 243, 0.55) 0%, rgba(250, 249, 255, 0) 52%);
      background-attachment: fixed;
      -webkit-font-smoothing: antialiased;
    }
    .wrap { max-width: 1220px; margin: 0 auto; padding: 28px 18px 48px; }
    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
      margin-bottom: 22px; padding: 14px 20px; border-radius: 22px;
      background: var(--glass); border: 1px solid var(--border);
      backdrop-filter: blur(22px); -webkit-backdrop-filter: blur(22px);
      box-shadow: 0 12px 36px rgba(91, 33, 182, 0.06), inset 0 1px 0 rgba(255,255,255,0.9);
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo {
      width: 38px; height: 38px; border-radius: 13px; display: grid; place-items: center;
      background: linear-gradient(135deg, #8b5cf6 0%, #6d28d9 60%, #5b21b6 100%);
      color: #fff; font-weight: 800; font-size: 16px;
      box-shadow: 0 8px 20px rgba(109, 40, 217, 0.28);
    }
    .title { font-weight: 700; font-size: 17px; }
    .sub { color: var(--muted); font-size: 12.5px; margin-top: 2px; }
    .live-pill {
      display: inline-flex; align-items: center; gap: 8px; padding: 7px 13px; border-radius: 999px;
      font-size: 12px; font-weight: 600; color: var(--deep);
      background: linear-gradient(135deg, rgba(255,255,255,0.95), rgba(237,233,254,0.85));
      border: 1px solid rgba(124,58,237,0.18); box-shadow: 0 4px 14px rgba(124,58,237,0.08);
    }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: #94a3b8; transition: background .25s ease; }
    .dot.on { background: #16a34a; box-shadow: 0 0 0 4px rgba(22,163,74,0.18); animation: pulse 1.6s infinite; }
    @keyframes pulse { 0%,100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.22); opacity: 0.72; } }
    @keyframes sakuraRiseUp {
      from { opacity: 0; transform: translateY(34px); }
      to { opacity: 1; transform: none; }
    }
    .topbar { animation: sakuraRiseUp 0.88s cubic-bezier(0.16, 1, 0.3, 1) 0.05s both; }
    .bento > .card { animation: sakuraRiseUp 0.95s cubic-bezier(0.16, 1, 0.3, 1) both; will-change: transform, opacity; }
    .bento > .card:nth-child(1) { animation-delay: 0.18s; }
    .bento > .card:nth-child(2) { animation-delay: 0.32s; }
    .bento > .card:nth-child(3) { animation-delay: 0.46s; }
    .bento > .card:nth-child(4) { animation-delay: 0.6s; }
    @media (prefers-reduced-motion: reduce) {
      .topbar, .bento > .card { animation: none !important; opacity: 1 !important; transform: none !important; }
    }

    .bento { display: grid; grid-template-columns: repeat(12, 1fr); gap: 18px; }
    .col-5 { grid-column: span 5; }
    .col-7 { grid-column: span 7; }
    .col-6 { grid-column: span 6; }
    @media (max-width: 960px) { .col-5, .col-7, .col-6 { grid-column: span 12; } }

    .card {
      background: linear-gradient(155deg, rgba(255,255,255,0.90) 0%, rgba(250,247,255,0.76) 100%);
      border: 1px solid var(--border);
      border-radius: 26px; padding: 22px;
      backdrop-filter: blur(22px); -webkit-backdrop-filter: blur(22px);
      box-shadow: 0 14px 40px rgba(91, 33, 182, 0.06), inset 0 1px 0 rgba(255,255,255,0.92);
      transition: transform .25s cubic-bezier(.22,1,.36,1), box-shadow .25s ease, border-color .25s ease;
    }
    .card:hover { border-color: rgba(124, 58, 237, 0.24); box-shadow: 0 18px 46px rgba(91, 33, 182, 0.09), inset 0 1px 0 rgba(255,255,255,0.95); }
    .eyebrow { font-size: 11px; font-weight: 700; color: var(--primary); margin-bottom: 4px; }
    .card h2 { margin: 0 0 14px; font-size: 17px; font-weight: 700; }

    label { display: block; font-size: 12px; font-weight: 600; color: var(--muted); margin: 11px 0 5px; }
    input, select {
      width: 100%; padding: 10px 13px; border-radius: 13px; font-size: 13.5px; color: var(--text);
      background: rgba(255, 255, 255, 0.88); border: 1px solid rgba(124, 58, 237, 0.16);
      outline: none; transition: border-color .2s, box-shadow .2s;
    }
    input:focus, select:focus { border-color: var(--primary); box-shadow: 0 0 0 4px rgba(124, 58, 237, 0.12); }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }

    button {
      margin-top: 12px; padding: 11px 16px; border: 0; border-radius: 14px;
      font-weight: 600; cursor: pointer; font-size: 13px;
      transition: transform .18s ease, box-shadow .2s ease, opacity .2s ease;
    }
    button:active { transform: scale(0.985); }
    .btn-primary {
      width: 100%; color: #fff;
      background: linear-gradient(135deg, #8b5cf6 0%, #7c3aed 55%, #5b21b6 100%);
      box-shadow: 0 10px 24px rgba(124, 58, 237, 0.28);
    }
    .btn-primary:hover { box-shadow: 0 14px 30px rgba(124, 58, 237, 0.36); }
    .btn-soft {
      background: linear-gradient(135deg, #ffffff 0%, #ede9fe 100%);
      color: var(--deep); border: 1px solid rgba(124,58,237,0.16);
    }
    .btn-small { margin-top: 0; padding: 6px 12px; border-radius: 10px; font-size: 12px; }

    .status-banner {
      padding: 14px 16px; border-radius: 18px;
      background: rgba(255, 255, 255, 0.75); border: 1px solid var(--border);
      display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
    }
    .badge {
      display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border-radius: 999px;
      font-size: 11px; font-weight: 700;
      background: var(--lavender); color: var(--deep);
    }
    .badge.PAID { background: rgba(22, 163, 74, 0.14); color: #15803d; }
    .badge.FAILED { background: rgba(239, 68, 68, 0.14); color: #b91c1c; }
    .badge.EXPIRED { background: rgba(100, 116, 139, 0.15); color: #475569; }
    .badge.speed-fast { background: rgba(16, 185, 129, 0.14); color: #047857; }
    .badge.speed-med { background: rgba(245, 158, 11, 0.16); color: #b45309; }
    .badge.speed-slow { background: rgba(239, 68, 68, 0.14); color: #b91c1c; }
    .speed-grid {
      display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px;
      margin-bottom: 12px;
    }
    .speed-box {
      padding: 10px 12px; border-radius: 14px;
      background: rgba(255, 255, 255, 0.72); border: 1px solid var(--border);
    }
    .speed-val { font-size: 15px; font-weight: 700; color: var(--deep); margin-top: 2px; font-family: 'JetBrains Mono', monospace; }
    @media (max-width: 640px) { .speed-grid { grid-template-columns: 1fr; } }

    .qr-card {
      margin-top: 14px; padding: 16px; border-radius: 20px; text-align: center;
      background: linear-gradient(160deg, rgba(255,255,255,0.95), rgba(245,240,255,0.85));
      border: 1px solid var(--border);
    }
    .qr-card img { max-width: 196px; border-radius: 14px; box-shadow: 0 10px 24px rgba(91,33,182,0.10); }
    pre {
      margin: 10px 0 0; background: #19132b; color: #e9e4ff; padding: 14px;
      border-radius: 16px; overflow: auto; font-size: 12px; max-height: 290px;
      border: 1px solid rgba(139, 92, 246, 0.25);
    }
    .item {
      border-radius: 16px; padding: 12px 14px; margin-bottom: 10px; font-size: 13px;
      background: rgba(255, 255, 255, 0.72); border: 1px solid var(--border);
      transition: transform .18s ease, border-color .2s ease;
    }
    .item:hover { transform: translateY(-1px); border-color: rgba(124,58,237,0.26); }
    .muted { color: var(--muted); font-size: 12px; }
    a.link { color: var(--primary); font-weight: 600; text-decoration: none; font-size: 12.5px; }
    a.link:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="topbar">
      <div class="brand">
        <div class="logo">S</div>
        <div>
          <div class="title">SakuraPay · ផ្ទាំងតេស្តសម្រាប់ Developer</div>
          <div class="sub">ប្រព័ន្ធតភ្ជាប់ API &amp; Webhook ពេលវេលាពិត (<code>${escapeHtml(SAKURAPAY_API_BASE)}</code>)</div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <div class="live-pill" id="apiSpeedPill">
          <span>⚡ ល្បឿន API: <b id="headerSpeedVal">-- ms (-- s)</b></span>
        </div>
        <div class="live-pill">
          <span id="liveDot" class="dot"></span>
          <span id="liveText">កំពុងរង់ចាំការតភ្ជាប់</span>
        </div>
      </div>
    </header>

    <div class="bento">
      <section class="card col-5">
        <div class="eyebrow">ជំហានទី ១ · ការកំណត់គណនី</div>
        <h2>ព័ត៌មាន API Key &amp; ការបង្កើតវិក្កយបត្រ</h2>
        <label>សោ API សម្ងាត់របស់ SakuraPay (Bearer sk_test_... / sk_live_...)</label>
        <input id="apiKey" type="password" placeholder="sk_test_... ឬ sk_live_... (ប្រើកូនសោលើ Server ប្រសិនបើទទេ)" value="" />
        <label>តំណភ្ជាប់ ABA Static Link (សម្រាប់ TEST)</label>
        <input id="abaLinkUrl" value="${escapeHtml(state.abaLinkUrl)}" />
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button id="btnAutoAba" class="btn-soft" type="button">បង្កើត Sandbox ស្វ័យប្រវត្តិ (ABA Link)</button>
          <button id="btnAutoMock" class="btn-soft" type="button">បង្កើត Sandbox ស្វ័យប្រវត្តិ (Mock)</button>
        </div>
        <div id="setupStatus" class="muted" style="margin-top:8px;"></div>

        <hr style="border:0;border-top:1px solid rgba(124,58,237,0.12);margin:16px 0;" />

        <div class="eyebrow">ជំហានទី ២ · ហៅ API បង្កើតការបង់ប្រាក់</div>
        <div class="row">
          <div>
            <label>ចំនួនទឹកប្រាក់</label>
            <input id="amount" value="1.00" />
          </div>
          <div>
            <label>រូបិយប័ណ្ណ</label>
            <select id="currency">
              <option value="USD">ដុល្លារ (USD)</option>
              <option value="KHR">រៀល (KHR)</option>
            </select>
          </div>
        </div>
        <div class="row">
          <div>
            <label>លេខយោង Order (Reference ID)</label>
            <input id="referenceId" />
          </div>
          <div>
            <label>ទម្រង់ទូទាត់ (Checkout Mode)</label>
            <select id="checkoutMode">
              <option value="">លំនាំដើម (KHQR)</option>
              <option value="HOSTED_REDIRECT">បើកតំណភ្ជាប់ផ្ទាល់ (Redirect)</option>
            </select>
          </div>
        </div>
        <label>ការពិពណ៌នា (Description)</label>
        <input id="description" value="បញ្ចូលទឹកប្រាក់ហ្គេម (តេស្ត Developer)" />
        <button id="btnCreatePayment" class="btn-primary" type="button">បង្កើតការបង់ប្រាក់តាម API SakuraPay</button>
      </section>

      <section class="card col-7">
        <div class="eyebrow">ជំហានទី ៣ · តាមដានពេលវេលាពិត (Real-Time SSE)</div>
        <h2>លទ្ធផលការបង់ប្រាក់ និងការត្រួតពិនិត្យផ្ទាល់</h2>
        <div class="speed-grid">
          <div class="speed-box">
            <div class="muted">⚡ ល្បឿនហៅ API ចុងក្រោយ</div>
            <div class="speed-val" id="speedLast">-- ms (-- s)</div>
          </div>
          <div class="speed-box">
            <div class="muted">មធ្យម / លឿនបំផុត</div>
            <div class="speed-val" id="speedAvg">-- ms (-- s)</div>
          </div>
          <div class="speed-box">
            <div class="muted">សកម្មភាពចុងក្រោយ</div>
            <div class="speed-val" id="speedAction" style="font-size:12px;">មិនទាន់ហៅ API</div>
          </div>
        </div>
        <div id="latestResult" class="status-banner">
          <span class="muted">សូមបង្កើតការបង់ប្រាក់នៅខាងឆ្វេង ដើម្បីចាប់ផ្តើមតាមដានពេលវេលាពិត។</span>
        </div>
        <div id="qrPreview"></div>
        <div class="eyebrow" style="margin-top:16px;">ទិន្នន័យ JSON ពី API &amp; Monitoring</div>
        <pre id="rawJson">{}</pre>
      </section>

      <section class="card col-6">
        <div class="eyebrow">ប្រវត្តិប្រតិបត្តិការ</div>
        <h2>ការបង់ប្រាក់ថ្មីៗរបស់ Developer</h2>
        <div id="paymentHistory" class="muted">មិនទាន់មានការបង់ប្រាក់នៅឡើយទេ។</div>
      </section>

      <section class="card col-6">
        <div class="eyebrow">ការផ្ទៀងផ្ទាត់ HMAC-SHA256</div>
        <h2>Webhooks ដែលបានទទួល (<code>POST /webhook</code>)</h2>
        <div id="webhookList" class="muted">កំពុងរង់ចាំទទួល Webhook...</div>
      </section>
    </div>
  </div>

  <script nonce="${SCRIPT_NONCE}">
    const CSRF_TOKEN = ${JSON.stringify(CSRF_TOKEN)};
    const refInput = document.getElementById('referenceId');
    refInput.value = 'DEV-ORD-' + Date.now();
    let activeSse = null;
    const paymentSpeedMap = new Map();

    const STATUS_KM = {
      PENDING: 'កំពុងរង់ចាំ',
      PAID: 'បានបង់ប្រាក់ជោគជ័យ',
      FAILED: 'បរាជ័យ',
      EXPIRED: 'ផុតកំណត់',
      CANCELLED: 'បានបោះបង់',
      UNKNOWN: 'មិនទាន់ផ្ទៀងផ្ទាត់',
      REVIEW_REQUIRED: 'ត្រូវការត្រួតពិនិត្យ'
    };

    function el(tag, attrs, text) {
      const node = document.createElement(tag);
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
          if (v === undefined || v === null) continue;
          if (k === 'className') node.className = v;
          else if (k === 'style') node.setAttribute('style', v);
          else node.setAttribute(k, String(v));
        }
      }
      if (text !== undefined && text !== null) {
        node.textContent = String(text);
      }
      return node;
    }

    function safeHttpUrl(raw) {
      if (typeof raw !== 'string') return '';
      try {
        const u = new URL(raw.trim());
        if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
      } catch {}
      return '';
    }

    function safeQrDataUrl(raw) {
      if (typeof raw !== 'string') return '';
      return /^data:image[/]png;base64,[A-Za-z0-9+/=]+$/.test(raw.trim()) ? raw.trim() : '';
    }

    function setLiveIndicator(on, text) {
      document.getElementById('liveDot').className = on ? 'dot on' : 'dot';
      document.getElementById('liveText').textContent = text;
    }

    function formatMsAndSec(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return '-- ms (-- s)';
      return ms + ' ms (' + (ms / 1000).toFixed(2) + ' s)';
    }

    function speedBadgeClass(ms) {
      if (typeof ms !== 'number') return 'badge';
      if (ms < 500) return 'badge speed-fast';
      if (ms < 2000) return 'badge speed-med';
      return 'badge speed-slow';
    }

    function renderSpeedStats(speed) {
      const headerEl = document.getElementById('headerSpeedVal');
      const lastEl = document.getElementById('speedLast');
      const avgEl = document.getElementById('speedAvg');
      const actionEl = document.getElementById('speedAction');
      if (!speed || !speed.last) {
        headerEl.textContent = '-- ms (-- s)';
        lastEl.textContent = '-- ms (-- s)';
        avgEl.textContent = '-- ms (-- s)';
        actionEl.textContent = 'មិនទាន់ហៅ API';
        return;
      }
      headerEl.textContent = formatMsAndSec(speed.last.durationMs);
      lastEl.textContent = formatMsAndSec(speed.last.durationMs) + ' [' + speed.last.status + ']';
      avgEl.textContent =
        formatMsAndSec(speed.avgMs) + ' · Min ' + formatMsAndSec(speed.minMs) + ' (' + speed.count + ')';
      actionEl.textContent = speed.last.action;
    }

    async function loadState() {
      const r = await fetch('/api/state', {
        headers: { 'X-Test-Csrf-Token': CSRF_TOKEN }
      });
      if (!r.ok) return;
      const data = await r.json();
      const apiKeyInput = document.getElementById('apiKey');
      if (data.apiKeyMasked && !apiKeyInput.value) {
        apiKeyInput.placeholder = 'Configured (' + data.apiKeyMasked + ')';
      }
      renderSpeedStats(data.apiSpeed);
      renderHistory(data.payments || []);
      renderWebhooks(data.webhooks || []);
    }

    async function autoSetup(provider) {
      const st = document.getElementById('setupStatus');
      st.textContent = 'កំពុងបង្កើតគណនី Sandbox និង API Key (' + provider + ')...';
      const t0 = performance.now();
      const r = await fetch('/api/auto-setup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Test-Csrf-Token': CSRF_TOKEN
        },
        body: JSON.stringify({
          provider,
          abaLinkUrl: document.getElementById('abaLinkUrl').value.trim(),
        }),
      });
      const data = await r.json();
      const uiMs = Math.max(1, Math.round(performance.now() - t0));
      document.getElementById('rawJson').textContent = JSON.stringify(data, null, 2);
      if (data.apiSpeed) renderSpeedStats(data.apiSpeed);
      if (data.ok) {
        document.getElementById('apiKey').value = '';
        document.getElementById('apiKey').placeholder = 'Configured (' + (data.apiKeyMasked || 'sk_test_••••') + ')';
        st.textContent =
          'រួចរាល់ · Merchant: ' + data.email + ' (' + provider + ') · ⚡ ' + formatMsAndSec(data.durationMs ?? uiMs);
      } else {
        st.textContent = 'បរាជ័យ: ' + (typeof data.error === 'string' ? data.error : JSON.stringify(data.error || 'មានបញ្ហាមិនស្គាល់'));
      }
    }

    async function createPayment() {
      const apiKey = document.getElementById('apiKey').value.trim();
      const referenceId = document.getElementById('referenceId').value.trim() || ('DEV-ORD-' + Date.now());
      const latestResult = document.getElementById('latestResult');
      latestResult.replaceChildren(el('span', { className: 'muted' }, 'កំពុងបង្កើតការបង់ប្រាក់...'));
      const t0 = performance.now();
      const r = await fetch('/api/create-payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Test-Csrf-Token': CSRF_TOKEN
        },
        body: JSON.stringify({
          ...(apiKey ? { apiKey } : {}),
          amount: document.getElementById('amount').value.trim(),
          currency: document.getElementById('currency').value,
          reference_id: referenceId,
          description: document.getElementById('description').value.trim(),
          checkout_mode: document.getElementById('checkoutMode').value || undefined,
        }),
      });
      const res = await r.json();
      const clientMs = Math.max(1, Math.round(performance.now() - t0));
      document.getElementById('rawJson').textContent = JSON.stringify(res, null, 2);
      document.getElementById('referenceId').value = 'DEV-ORD-' + Date.now();
      await loadState();
      if (res.ok && res.payment?.payment_id) {
        const speedMs = res.durationMs ?? clientMs;
        paymentSpeedMap.set(res.payment.payment_id, speedMs);
        renderPaymentBox(
          { ...res.payment, api_speed_ms: speedMs },
          null,
        );
        connectRealtimeStream(res.payment.payment_id);
      } else {
        const errMs = res.durationMs ?? clientMs;
        const errRow = el('div', { style: 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;' });
        errRow.appendChild(el('span', { className: 'badge FAILED' }, 'កំហុស ' + String(res.status || res.error || 400)));
        errRow.appendChild(el('span', { className: speedBadgeClass(errMs) }, '⚡ ' + formatMsAndSec(errMs)));
        latestResult.replaceChildren(errRow);
      }
    }

    function connectRealtimeStream(paymentId) {
      if (activeSse) {
        activeSse.close();
        activeSse = null;
      }
      setLiveIndicator(true, 'តភ្ជាប់ផ្ទាល់ · ' + paymentId);
      const es = new EventSource('/api/stream?paymentId=' + encodeURIComponent(paymentId));
      activeSse = es;

      es.addEventListener('payment', async (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          renderPaymentBox(payload.payment, payload.monitoring);
          document.getElementById('rawJson').textContent = JSON.stringify(payload, null, 2);
          await loadState();
          if (['PAID', 'FAILED', 'EXPIRED', 'CANCELLED'].includes(payload.payment?.status)) {
            setLiveIndicator(false, 'បានបញ្ចប់ · ' + (STATUS_KM[payload.payment.status] || payload.payment.status));
            es.close();
            activeSse = null;
          }
        } catch {}
      });

      es.onerror = () => {
        setLiveIndicator(false, 'កំពុងភ្ជាប់ឡើងវិញ...');
      };
    }

    function safeAbaDeeplink(raw) {
      if (typeof raw !== 'string') return '';
      const t = raw.trim();
      if (t.startsWith('abamobilebank://ababank.com?') || (t.startsWith('intent://ababank.com?') && t.endsWith('#Intent;scheme=abamobilebank;end;'))) {
        if (/Android/i.test(navigator.userAgent) && t.startsWith('abamobilebank://')) {
          return 'intent://' + t.slice('abamobilebank://'.length) + '#Intent;scheme=abamobilebank;end;';
        }
        return t;
      }
      return '';
    }

    function renderPaymentBox(p, mon) {
      const checkoutKm = p.checkout_url ? safeHttpUrl(p.checkout_url + '?lang=km') : '';
      const deeplink = p.status === 'PENDING' ? safeAbaDeeplink(p.abapay_deeplink) : '';
      const latestResult = document.getElementById('latestResult');

      if (typeof p.api_speed_ms === 'number') {
        paymentSpeedMap.set(p.payment_id, p.api_speed_ms);
      }
      const resolvedSpeedMs =
        typeof p.api_speed_ms === 'number'
          ? p.api_speed_ms
          : paymentSpeedMap.get(p.payment_id);
      const infoCol = el('div');
      const headerRow = el('div', { style: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;' });
      headerRow.appendChild(el('strong', { style: 'font-size:15px;' }, p.payment_id));
      headerRow.appendChild(el('span', { className: 'badge ' + String(p.status || '').replace(/[^A-Z_]/g, '') }, STATUS_KM[p.status] || p.status));
      if (typeof resolvedSpeedMs === 'number') {
        headerRow.appendChild(el('span', { className: speedBadgeClass(resolvedSpeedMs) }, '⚡ ' + formatMsAndSec(resolvedSpeedMs)));
      }
      infoCol.appendChild(headerRow);
      infoCol.appendChild(
        el(
          'div',
          { className: 'muted', style: 'margin-top:4px;' },
          'លេខយោង: ' + (p.reference_id || '') + ' · ចំនួន: ' + (p.amount_decimal || '') + ' ' + (p.currency || '') + ' · ' + (p.provider || ''),
        ),
      );
      if (mon) {
        const monRow = el('div', { className: 'muted', style: 'margin-top:4px;' }, 'ការផ្ទៀងផ្ទាត់: ');
        monRow.appendChild(el('b', null, mon.verification_status || ''));
        monRow.appendChild(document.createTextNode(' · ស្ថានភាព Monitor: '));
        monRow.appendChild(el('b', null, mon.monitoring_status || 'គ្មាន'));
        monRow.appendChild(document.createTextNode(' · ABA Tran ID: '));
        monRow.appendChild(el('b', null, mon.aba_tran_id || '—'));
        infoCol.appendChild(monRow);
      }

      const actionsCol = el('div', { style: 'display:flex;align-items:center;gap:10px;flex-wrap:wrap;' });
      if (deeplink) {
        actionsCol.appendChild(
          el(
            'a',
            {
              className: 'btn-primary',
              style: 'display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:12px;text-decoration:none;font-size:12.5px;width:auto;margin-top:0;',
              href: deeplink,
            },
            'បើកក្នុង ABA Mobile ↗',
          ),
        );
      }
      if (checkoutKm) {
        actionsCol.appendChild(
          el('a', { className: 'link', href: checkoutKm, target: '_blank', rel: 'noopener noreferrer' }, 'បើកទំព័រ Checkout →'),
        );
      }
      latestResult.replaceChildren(infoCol, actionsCol);

      const qrDiv = document.getElementById('qrPreview');
      const safeImg = safeQrDataUrl(p.qr_image);
      if (safeImg && p.status === 'PENDING') {
        const card = el('div', { className: 'qr-card' });
        card.appendChild(el('img', { src: safeImg, alt: 'KHQR' }));
        if (deeplink) {
          const btnWrap = el('div', { style: 'margin-top:12px;' });
          btnWrap.appendChild(
            el(
              'a',
              {
                className: 'btn-primary',
                style: 'display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:9px 18px;border-radius:13px;text-decoration:none;font-size:13px;width:auto;margin-top:0;',
                href: deeplink,
              },
              'បើកក្នុង ABA Mobile ↗',
            ),
          );
          card.appendChild(btnWrap);
        }
        card.appendChild(
          el('div', { className: 'muted', style: 'word-break:break-all;margin-top:8px;font-family:monospace;' }, p.qr_string || ''),
        );
        qrDiv.replaceChildren(card);
      } else {
        qrDiv.replaceChildren();
      }
    }

    function renderHistory(items) {
      const container = document.getElementById('paymentHistory');
      if (!items.length) {
        container.textContent = 'មិនទាន់មានការបង់ប្រាក់នៅឡើយទេ។';
        return;
      }
      const nodes = items.slice(0, 8).map((p) => {
        const item = el('div', { className: 'item' });
        const top = el('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:6px;' });
        top.appendChild(el('b', null, p.payment_id));
        const badges = el('div', { style: 'display:flex;align-items:center;gap:6px;' });
        if (typeof p.api_speed_ms === 'number') {
          paymentSpeedMap.set(p.payment_id, p.api_speed_ms);
          badges.appendChild(el('span', { className: speedBadgeClass(p.api_speed_ms) }, '⚡ ' + formatMsAndSec(p.api_speed_ms)));
        }
        badges.appendChild(el('span', { className: 'badge ' + String(p.status || '').replace(/[^A-Z_]/g, '') }, STATUS_KM[p.status] || p.status));
        top.appendChild(badges);
        item.appendChild(top);
        item.appendChild(
          el('div', { className: 'muted', style: 'margin-top:3px;' }, (p.reference_id || '') + ' · ' + (p.amount_decimal || '') + ' ' + (p.currency || '') + ' (' + (p.provider || '') + ')'),
        );
        const actions = el('div', { style: 'margin-top:8px;display:flex;gap:10px;align-items:center;' });
        const refreshBtn = el('button', { className: 'btn-soft btn-small', type: 'button' }, 'ពិនិត្យ / តាមដានផ្ទាល់');
        refreshBtn.addEventListener('click', () => void refreshOne(p.payment_id));
        actions.appendChild(refreshBtn);
        const checkoutHref = p.checkout_url ? safeHttpUrl(p.checkout_url + '?lang=km') : '';
        if (checkoutHref) {
          actions.appendChild(el('a', { className: 'link', href: checkoutHref, target: '_blank', rel: 'noopener noreferrer' }, 'Checkout →'));
        }
        item.appendChild(actions);
        return item;
      });
      container.replaceChildren(...nodes);
    }

    async function refreshOne(paymentId) {
      const apiKey = document.getElementById('apiKey').value.trim();
      const r = await fetch('/api/check-payment', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Test-Csrf-Token': CSRF_TOKEN,
          ...(apiKey ? { 'X-Test-Api-Key': apiKey } : {}),
        },
        body: JSON.stringify({ paymentId }),
      });
      const res = await r.json();
      if (res.ok) {
        renderPaymentBox(res.payment, res.monitoring);
        document.getElementById('rawJson').textContent = JSON.stringify(res, null, 2);
        await loadState();
        if (['PENDING', 'CREATING'].includes(res.payment?.status)) {
          connectRealtimeStream(paymentId);
        }
      }
    }

    function renderWebhooks(hooks) {
      const container = document.getElementById('webhookList');
      if (!hooks.length) {
        container.textContent = 'កំពុងរង់ចាំទទួល Webhook...';
        return;
      }
      const nodes = hooks.slice(0, 8).map((h) => {
        const item = el('div', { className: 'item' });
        const header = el('div');
        header.appendChild(el('b', null, h.event || 'មិនស្គាល់'));
        header.appendChild(document.createTextNode(' · ហត្ថលេខាត្រឹមត្រូវ: '));
        header.appendChild(el('b', null, String(Boolean(h.signatureValid))));
        item.appendChild(header);
        item.appendChild(el('div', { className: 'muted' }, h.receivedAt || ''));
        item.appendChild(el('pre', { style: 'margin-top:8px;max-height:140px;' }, JSON.stringify(h.payload, null, 2)));
        return item;
      });
      container.replaceChildren(...nodes);
    }

    document.getElementById('btnAutoAba').addEventListener('click', () => void autoSetup('ABA_STATIC_LINK'));
    document.getElementById('btnAutoMock').addEventListener('click', () => void autoSetup('MOCK'));
    document.getElementById('btnCreatePayment').addEventListener('click', () => void createPayment());

    loadState();
  </script>
</body>
</html>`;

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        `default-src 'self'; script-src 'nonce-${SCRIPT_NONCE}'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none';`,
    });
    res.end(HTML_PAGE);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/state') {
    if (!isTrustedHarnessControlRequest(req)) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    return sendJson(res, 200, {
      hasApiKey: Boolean(state.apiKey),
      apiKeyMasked: maskApiKey(state.apiKey),
      hasWebhookSecret: Boolean(state.webhookSecret),
      apiSpeed: getApiSpeedSummary(),
      payments: state.payments,
      webhooks: state.webhooks,
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/stream') {
    const paymentId = url.searchParams.get('paymentId') ?? '';
    const apiKey = state.apiKey.trim();
    if (!paymentId || !apiKey) {
      return sendJson(res, 400, { error: 'paymentId and configured test API key are required' });
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });

    const controller = new AbortController();
    req.on('close', () => controller.abort());

    try {
      const upstream = await fetch(
        `${SAKURAPAY_API_BASE}/payments/${encodeURIComponent(paymentId)}/stream`,
        {
          headers: { Authorization: `Bearer ${apiKey}` },
          signal: controller.signal,
        },
      );
      if (!upstream.ok || !upstream.body) {
        res.end();
        return;
      }
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        res.write(text);
        buf += text;
        const frames = buf.split('\n\n');
        buf = frames.pop() ?? '';
        for (const frame of frames) {
          const dataLine = frame
            .split('\n')
            .find((l) => l.startsWith('data:'));
          if (dataLine && frame.includes('event: payment')) {
            try {
              const parsed = JSON.parse(dataLine.slice(5).trim());
              if (parsed.payment?.payment_id) {
                const idx = state.payments.findIndex(
                  (x) => x.payment_id === parsed.payment.payment_id,
                );
                if (idx >= 0) {
                  state.payments[idx] = {
                    ...state.payments[idx],
                    ...parsed.payment,
                  };
                }
              }
            } catch {}
          }
        }
      }
    } catch {
      // Closed cleanly
    } finally {
      if (!res.writableEnded) res.end();
    }
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/auto-setup') {
    if (!isTrustedHarnessControlRequest(req, true)) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden' });
    }
    try {
      const { json } = await readJsonBody(req);
      const suffix = randomUUID().slice(0, 8);
      const email = `dev-${suffix}@sakurapay-test.local`;
      const reg = await callSakuraPay('/auth/merchant/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Developer Test User',
          businessName: `Dev Test Store ${suffix}`,
          email,
          password: `DevTest#${suffix}2026`,
        }),
      });
      if (!reg.ok) {
        recordApiSpeed('Auto Setup (Register)', reg.durationMs, reg.status, false);
        return sendJson(res, 400, { ok: false, error: reg.body, durationMs: reg.durationMs, apiSpeed: getApiSpeedSummary() });
      }
      const token = reg.body.data.tokens.accessToken;

      if (json.provider === 'MOCK') {
        const mockRes = await callSakuraPay('/merchant/mock-provider', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            signingSecret: `mock_whsec_dev_test_${suffix}_2026`,
            isEnabled: true,
          }),
        });
        if (!mockRes.ok) {
          recordApiSpeed('Auto Setup (Mock)', mockRes.durationMs, mockRes.status, false);
          return sendJson(res, 400, { ok: false, error: mockRes.body, durationMs: mockRes.durationMs, apiSpeed: getApiSpeedSummary() });
        }
      }

      const keyRes = await callSakuraPay('/api-keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: `Dev Test Key ${suffix}`,
          environment: 'TEST',
          ...(json.provider === 'MOCK'
            ? {}
            : {
                abaStaticLink: json.abaLinkUrl || state.abaLinkUrl,
                displayName: `Dev Store ${suffix}`,
              }),
        }),
      });
      if (!keyRes.ok) {
        recordApiSpeed('Auto Setup (API Key)', keyRes.durationMs, keyRes.status, false);
        return sendJson(res, 400, { ok: false, error: keyRes.body, durationMs: keyRes.durationMs, apiSpeed: getApiSpeedSummary() });
      }

      state.apiKey = keyRes.body.data.plainTextKey;
      const totalSetupMs = reg.durationMs + keyRes.durationMs;
      recordApiSpeed(`Auto Setup (${json.provider || 'ABA'})`, keyRes.durationMs, keyRes.status, true);

      const whRes = await callSakuraPay('/webhooks', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          environment: 'TEST',
          url: `http://127.0.0.1:${PORT}/webhook`,
          subscribed_events: [
            'payment.paid',
            'payment.completed',
            'payment.failed',
            'payment.expired',
          ],
        }),
      }).catch(() => ({
        ok: false,
        body: { note: 'Webhook registration skipped (loopback guard in dev)' },
      }));

      if (whRes.ok && whRes.body?.data?.signingSecret) {
        state.webhookSecret = whRes.body.data.signingSecret;
      }

      return sendJson(res, 200, {
        ok: true,
        email,
        apiKeyMasked: maskApiKey(state.apiKey),
        durationMs: totalSetupMs,
        apiSpeed: getApiSpeedSummary(),
        webhookRegistered: Boolean(whRes.ok),
        webhookInfo: whRes.body,
      });
    } catch (err) {
      return sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/create-payment') {
    if (!isTrustedHarnessControlRequest(req, true)) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden' });
    }
    const { json } = await readJsonBody(req);
    const providedKey = typeof json.apiKey === 'string' ? json.apiKey.trim() : '';
    const apiKey = (providedKey || state.apiKey || '').trim();
    if (!apiKey) {
      return sendJson(res, 400, { ok: false, error: 'API key is required' });
    }
    if (providedKey) state.apiKey = providedKey;

    const useReturnUrl =
      SAKURAPAY_API_BASE.startsWith('http://') && !apiKey.startsWith('sk_live_');

    const payload = {
      amount: Number.isFinite(Number(json.amount))
        ? Number(json.amount)
        : json.amount,
      currency: json.currency || 'USD',
      reference_id: json.reference_id || `DEV-ORD-${Date.now()}`,
      description: json.description || 'Developer Test Payment',
      ...(useReturnUrl ? { return_url: `http://localhost:${PORT}/` } : {}),
      ...(json.checkout_mode ? { checkout_mode: json.checkout_mode } : {}),
    };

    const reply = await callSakuraPay('/payments', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'Idempotency-Key': `idem-${payload.reference_id}`,
      },
      body: JSON.stringify(payload),
    });
    recordApiSpeed('POST /payments', reply.durationMs, reply.status, reply.ok);

    if (reply.ok && reply.body?.data) {
      const paymentItem = { ...reply.body.data, api_speed_ms: reply.durationMs };
      state.payments.unshift(paymentItem);
      return sendJson(res, 201, {
        ok: true,
        status: reply.status,
        durationMs: reply.durationMs,
        apiSpeed: getApiSpeedSummary(),
        payment: paymentItem,
      });
    }
    return sendJson(res, reply.status, {
      ok: false,
      status: reply.status,
      durationMs: reply.durationMs,
      apiSpeed: getApiSpeedSummary(),
      body: reply.body,
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/check-payment') {
    if (!isTrustedHarnessControlRequest(req, true)) {
      return sendJson(res, 403, { ok: false, error: 'Forbidden' });
    }
    const { json } = await readJsonBody(req);
    const paymentId = typeof json.paymentId === 'string' ? json.paymentId : '';
    const headerKey = typeof req.headers['x-test-api-key'] === 'string' ? req.headers['x-test-api-key'].trim() : '';
    const apiKey = (headerKey || state.apiKey || '').trim();
    if (!paymentId || !apiKey) {
      return sendJson(res, 400, { ok: false, error: 'paymentId and API key are required' });
    }
    const [pRes, mRes] = await Promise.all([
      callSakuraPay(`/payments/${encodeURIComponent(paymentId)}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      }),
      callSakuraPay(`/payments/${encodeURIComponent(paymentId)}/monitoring`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      }),
    ]);
    recordApiSpeed('GET /payments/:id', pRes.durationMs, pRes.status, pRes.ok);

    if (pRes.ok && pRes.body?.data) {
      const idx = state.payments.findIndex(
        (x) => x.payment_id === pRes.body.data.payment_id,
      );
      const updatedPayment = { ...pRes.body.data, api_speed_ms: pRes.durationMs };
      if (idx >= 0) {
        state.payments[idx] = { ...state.payments[idx], ...updatedPayment };
      }
      return sendJson(res, 200, {
        ok: true,
        durationMs: pRes.durationMs,
        monitoringDurationMs: mRes.durationMs,
        apiSpeed: getApiSpeedSummary(),
        payment: updatedPayment,
        monitoring: mRes.ok ? mRes.body.data : null,
      });
    }
    return sendJson(res, pRes.status, {
      ok: false,
      durationMs: pRes.durationMs,
      apiSpeed: getApiSpeedSummary(),
      body: pRes.body,
    });
  }

  if (req.method === 'POST' && url.pathname === '/webhook') {
    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    if (!contentType.startsWith('application/json')) {
      return sendJson(res, 415, { error: 'Content-Type must be application/json' });
    }
    const { raw, json } = await readJsonBody(req);
    const sigHeader = req.headers['x-sakurapay-signature'];
    const sigValid = verifySignature(raw, sigHeader, state.webhookSecret);
    if (state.webhookSecret && !sigValid) {
      return sendJson(res, 401, { received: false, signatureValid: false });
    }
    state.webhooks.unshift({
      receivedAt: new Date().toISOString(),
      event: req.headers['x-sakurapay-event'] ?? json.type ?? json.event,
      deliveryId: req.headers['x-sakurapay-delivery-id'],
      signatureValid: sigValid,
      payload: json,
    });
    return sendJson(res, 200, { received: true, signatureValid: sigValid });
  }

  sendJson(res, 404, { error: 'Not found' });
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(
      `[SakuraPay Developer Test App] Port ${PORT} is already in use. Stop the existing process or set TEST_APP_PORT=5051 in test/.env.`,
    );
    process.exit(1);
  }
  throw err;
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[SakuraPay Developer Test App] Listening on http://localhost:${PORT}`);
  console.log(`[SakuraPay Developer Test App] Target API: ${SAKURAPAY_API_BASE}`);
  // Pre-warm DNS + TLS Keep-Alive session to target API on startup
  void callSakuraPay('/health').catch(() => undefined);
});
