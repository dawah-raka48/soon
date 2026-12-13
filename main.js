const { app, BrowserWindow, shell, ipcMain, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { sendWhatsApp, sbInsert, sbTypes, hatifLoad } = require('./api');

const cfgFile = () => path.join(app.getPath('userData'), 'api-config.json');
const DEF = { onTop: true, provider: 'hatif', hatifClientId: '', hatifSecret: '', hatifChannelId: '', hatifTemplate: '', hatifLang: 'ar', hatifVarNames: ['1', '2', '3'], hatifNamed: false, phoneId: '', template: '', lang: 'ar', graphVersion: 'v21.0',
  url: '', method: 'POST', headers: '', body: '', token: '',
  // مشروع Supabase الافتراضي (مفتاح anon علني بطبيعته؛ الحماية من صلاحيات الجداول)
  sbUrl: 'https://hsryrgmoyieqqyqubtly.supabase.co',
  sbKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhzcnlyZ21veWllcXF5cXVidGx5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTQ0NjQ0MDIsImV4cCI6MjExMDA0MDQwMn0.fuMgrLk1C9BufcverFCJuKJ8M2qJUX2q8dCVm_zpX-c' };
const SECRETS = ['token', 'sbKey', 'hatifSecret']; // تُحفظ مشفّرة ولا تُرسل للواجهة

function readCfg() {
  try {
    const raw = JSON.parse(fs.readFileSync(cfgFile(), 'utf8'));
    for (const k of SECRETS) {
      if (raw[k + 'Enc'] && safeStorage.isEncryptionAvailable())
        raw[k] = safeStorage.decryptString(Buffer.from(raw[k + 'Enc'], 'base64'));
      delete raw[k + 'Enc'];
    }
    for (const k of ['sbUrl', 'sbKey']) if (!raw[k]) delete raw[k];
    return { ...DEF, ...raw };
  } catch { return { ...DEF }; }
}
function writeCfg(c) {
  const out = { ...c };
  for (const k of SECRETS) {
    if (out[k] && safeStorage.isEncryptionAvailable()) {
      out[k + 'Enc'] = safeStorage.encryptString(out[k]).toString('base64');
      delete out[k];
    }
  }
  fs.mkdirSync(path.dirname(cfgFile()), { recursive: true });
  fs.writeFileSync(cfgFile(), JSON.stringify(out, null, 2));
}

// الواجهة لا تستلم رمز الدخول أبداً، فقط هل هو محفوظ
ipcMain.handle('cfg:get', () => {
  const c = readCfg();
  const out = { ...c, hasToken: !!c.token, hasSbKey: !!c.sbKey, hasHatifSecret: !!c.hatifSecret };
  for (const k of SECRETS) delete out[k];
  return out;
});
ipcMain.handle('cfg:save', (e, n) => {
  const c = readCfg();
  const next = { ...c, ...n };
  for (const k of SECRETS) if (!n[k]) next[k] = c[k]; // خانة فارغة = إبقاء القيمة القديمة
  writeCfg(next);
  return true;
});
ipcMain.handle('donation:send', async (e, { rec, message }) => {
  const c = readCfg();
  const out = { ok: false, logged: null };
  try { out.id = await sendWhatsApp(c, rec, message); out.ok = true; }
  catch (err) { out.error = err.message; }
  try { out.logged = await sbInsert(c, rec, out); }
  catch (err) { out.logged = false; out.logError = err.message; }
  return out;
});
// تحميل قنوات وقوالب هاتف بالقيم المكتوبة في الإعدادات (قبل الحفظ)
ipcMain.handle('hatif:load', async (e, n) => {
  const c = readCfg();
  const merged = { ...c, ...n };
  for (const k of SECRETS) if (!n[k]) merged[k] = c[k];
  try { return { ok: true, ...(await hatifLoad(merged)) }; }
  catch (err) { return { ok: false, error: err.message }; }
});
// رمز دخول الإعدادات: لا يُحفظ الرمز نفسه، فقط بصمته (PBKDF2-SHA256)
const PIN = { salt: '28e457f0b6dd07bc2fe47961da4f15a4', iterations: 600000, hash: 'e8b18cc1a6c0895e1aba626479b527bc9261fd54ff20300e228c81e677810027' };
const pinState = { fails: 0, lockedUntil: 0 };
ipcMain.handle('pin:check', (e, code) => {
  const now = Date.now();
  if (now < pinState.lockedUntil) return { ok: false, wait: Math.ceil((pinState.lockedUntil - now) / 1000) };
  const crypto = require('crypto');
  const got = crypto.pbkdf2Sync(String(code || ''), Buffer.from(PIN.salt, 'hex'), PIN.iterations, 32, 'sha256');
  const ok = crypto.timingSafeEqual(got, Buffer.from(PIN.hash, 'hex'));
  if (ok) { pinState.fails = 0; return { ok: true }; }
  pinState.fails++;
  if (pinState.fails >= 5) { pinState.fails = 0; pinState.lockedUntil = now + 60000; return { ok: false, wait: 60 }; }
  return { ok: false, left: 5 - pinState.fails };
});
ipcMain.handle('types:get', async () => {
  try { return await sbTypes(readCfg()); } catch { return null; }
});

function createWindow() {
  const win = new BrowserWindow({
    width: 420, height: 700, minWidth: 360, minHeight: 560, autoHideMenuBar: true, title: 'آلة التبرعات', backgroundColor: '#e9ece8',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true }
  });
  // نافذة عائمة: تبقى فوق كل النوافذ إلا إذا صُغّرت أو أُلغي التثبيت
  const applyTop = on => {
    win.setAlwaysOnTop(!!on, 'floating');
    if (process.platform === 'darwin') win.setVisibleOnAllWorkspaces(!!on, { visibleOnFullScreen: true });
  };
  applyTop(readCfg().onTop);
  ipcMain.removeHandler('ontop:get'); ipcMain.removeHandler('ontop:set');
  ipcMain.handle('ontop:get', () => win.isAlwaysOnTop());
  ipcMain.handle('ontop:set', (e, on) => { applyTop(on); writeCfg({ ...readCfg(), onTop: !!on }); return win.isAlwaysOnTop(); });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
