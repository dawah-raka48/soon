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

// ===== هاتف (Hatif) =====
// التوثيق: https://docs.hatif.io — OAuth client credentials ثم Bearer token صالح 15 يوماً
const HATIF = process.env.HATIF_API_BASE || 'https://api.hatif.io'; // يمكن تغييره للاختبار فقط
let hatifTok = null; // { key, token, exp }

async function hatifToken(c, force) {
  if (!c.hatifClientId || !c.hatifSecret) throw new Error('أدخل Client ID و Client Secret الخاصين بهاتف في الإعدادات');
  const key = c.hatifClientId + ':' + c.hatifSecret.slice(-6);
  if (!force && hatifTok && hatifTok.key === key && Date.now() < hatifTok.exp - 3600e3) return hatifTok.token;
  const r = await fetch(`${HATIF}/connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.hatifClientId, client_secret: c.hatifSecret, scope: 'VoxaAPI' })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) {
    hatifTok = null;
    if (d.error === 'invalid_client') throw new Error('Client ID أو Client Secret غير صحيح، أو تم إلغاؤه في هاتف');
    throw new Error(d.error_description || d.error || `تعذّر الحصول على رمز هاتف (HTTP ${r.status})`);
  }
  hatifTok = { key, token: d.access_token, exp: Date.now() + (d.expires_in || 3600) * 1000 };
  return hatifTok.token;
}

const HATIF_ERR = {
  'Voxa:InvalidMobileNumberFormat': 'رقم الجوال غير صحيح',
  'Voxa:ContactOptedOutOfMarketing': 'المتبرع ألغى اشتراكه في الرسائل التسويقية؛ استخدم قالباً من فئة Utility',
  'Contacts:NoPhoneNumber': 'لا يوجد رقم جوال لهذا المتبرع'
};
function hatifError(status, d) {
  const e = (d && d.error) || {};
  if (e.code && HATIF_ERR[e.code]) return HATIF_ERR[e.code];
  if (status === 402) return 'رصيد هاتف غير كافٍ لإرسال الرسالة';
  if (status === 403) return 'بيانات الاعتماد لا تملك صلاحية على هذه القناة';
  if (status === 404) return 'القناة أو القالب غير موجود في هاتف';
  if (status === 429) return 'طلبات كثيرة على هاتف، حاول بعد قليل';
  const v = e.validationErrors && e.validationErrors.map(x => x.message).join('، ');
  return (e.message || v || `خطأ من هاتف (HTTP ${status})`) + (e.code ? ` [${e.code}]` : '');
}

async function hatifCall(c, path, opts = {}) {
  const go = async token => fetch(HATIF + path, {
    ...opts, headers: { 'Content-Type': 'application/json', 'Accept-Language': 'ar', ...(opts.headers || {}), Authorization: `Bearer ${token}` }
  });
  let r = await go(await hatifToken(c));
  if (r.status === 401) r = await go(await hatifToken(c, true)); // انتهى الرمز أو تغيّر: رمز جديد ومحاولة واحدة
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(hatifError(r.status, d));
  return d;
}

// قنوات واتساب + قوالبها، لاختيارها من الإعدادات
async function hatifLoad(c) {
  const ch = await hatifCall(c, '/v1/channels/service-account?maxResultCount=100');
  const channels = (ch.items || []).filter(x => [2, 3].includes(Number(x.type)))
    .map(x => ({ id: x.id, name: x.name || x.phoneNumber || x.id, phone: x.phoneNumber || '' }));
  const channelId = c.hatifChannelId && channels.some(x => x.id === c.hatifChannelId) ? c.hatifChannelId : (channels[0] && channels[0].id);
  let templates = [];
  if (channelId) {
    const t = await hatifCall(c, `/v1/whatsapp/service-account/templates?channelId=${encodeURIComponent(channelId)}`);
    templates = (Array.isArray(t) ? t : []).map(x => {
      const req = x.requiredParameters || [];
      const body = req.find(p => Number(p.type) === 2);
      const other = req.filter(p => Number(p.type) !== 2 && !p.autoPopulated);
      return {
        name: x.name, language: x.language, status: x.status, category: x.category, canBeSent: !!x.canBeSent,
        bodyText: x.bodyText || '', varNames: body ? (body.variableNames || []) : [],
        named: !!(body && body.usesNamedVariables), unsupported: other.length > 0
      };
    });
  }
  return { channels, channelId, templates };
}

async function sendHatif(c, rec) {
  if (!c.hatifChannelId || !c.hatifTemplate) throw new Error('اختر قناة هاتف والقالب من الإعدادات');
  const vals = [rec.name, rec.type, rec.amountText, rec.store || ''];
  const names = Array.isArray(c.hatifVarNames) ? c.hatifVarNames : ['1', '2', '3'];
  const values = names.map((n, i) => {
    const v = { type: 'text', text: toNum(vals[i] ?? '') || '-' };
    if (c.hatifNamed) v.name = n;
    return v;
  });
  const body = {
    channelId: c.hatifChannelId, toNumber: rec.phone,
    templateName: c.hatifTemplate, language: c.hatifLang || 'ar',
    parameters: values.length ? [{ type: 2, values }] : []
  };
  const d = await hatifCall(c, '/v1/whatsapp/service-account/sendTemplate', { method: 'POST', body: JSON.stringify(body) });
  return d.messageId || d.conversationEventId || 'ok';
}

async function sendWhatsApp(c, rec, message) {
  if (c.provider === 'hatif') return sendHatif(c, rec);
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

module.exports = { sendWhatsApp, sbInsert, sbTypes, hatifLoad, fill, _resetHatif: () => { hatifTok = null; } };
