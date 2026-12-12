// إرسال رسالة واتساب عبر API + تسجيل التبرع في المنصة
const toNum = s => String(s ?? '');

async function sendMeta(c, rec) {
  const url = `https://graph.facebook.com/${c.graphVersion || 'v21.0'}/${c.phoneId}/messages`;
  const body = {
    messaging_product: 'whatsapp',
    to: rec.phone,
    type: 'template',
    template: {
      name: c.template,
      language: { code: c.lang || 'ar' },
      components: [{
        type: 'body',
        parameters: [rec.name, rec.type, rec.amountText].map(t => ({ type: 'text', text: toNum(t) }))
      }]
    }
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  return data?.messages?.[0]?.id || 'ok';
}

function fill(tpl, vars, json) {
  return tpl.replace(/\{\{(\w+)\}\}/g, (m, k) => {
    if (!(k in vars)) return m;
    const v = toNum(vars[k]);
    return json ? JSON.stringify(v).slice(1, -1) : v;
  });
}

async function sendCustom(c, rec, message) {
  const vars = { ...rec, amount: rec.amount, message, token: c.token };
  let headers = { 'Content-Type': 'application/json' };
  if (c.headers && c.headers.trim()) headers = JSON.parse(fill(c.headers, vars, true));
  const res = await fetch(fill(c.url, vars, false), {
    method: c.method || 'POST', headers, body: fill(c.body, vars, true)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
  return text.slice(0, 200) || 'ok';
}

async function sendWhatsApp(c, rec, message) {
  if (c.provider === 'custom') {
    if (!c.url) throw new Error('رابط الـ API غير مضبوط في الإعدادات');
    return sendCustom(c, rec, message);
  }
  if (!c.phoneId || !c.token || !c.template) throw new Error('بيانات Meta API ناقصة في الإعدادات');
  return sendMeta(c, rec);
}

// ===== Supabase =====
const sbHeaders = c => ({ apikey: c.sbKey, Authorization: `Bearer ${c.sbKey}`, 'Content-Type': 'application/json' });
const sbBase = c => String(c.sbUrl || '').replace(/\/+$/, '') + '/rest/v1';

async function sbInsert(c, rec, res) {
  if (!c.sbUrl || !c.sbKey) return null; // غير مضبوط
  const row = {
    donor_name: rec.name, donation_type: rec.type, phone: rec.phone, amount: rec.amount,
    status: res.ok ? 'sent' : 'failed', message_id: res.id || null, error: res.error || null
  };
  const r = await fetch(`${sbBase(c)}/donations`, {
    method: 'POST', headers: { ...sbHeaders(c), Prefer: 'return=minimal' }, body: JSON.stringify(row)
  });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    throw new Error(d.message || `HTTP ${r.status}`);
  }
  return true;
}

async function sbTypes(c) {
  if (!c.sbUrl || !c.sbKey) return null;
  const r = await fetch(`${sbBase(c)}/donation_types?select=name&active=eq.true&order=sort.asc,name.asc`, { headers: sbHeaders(c) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const rows = await r.json();
  return rows.map(x => x.name).filter(Boolean);
}

module.exports = { sendWhatsApp, sbInsert, sbTypes, fill };
