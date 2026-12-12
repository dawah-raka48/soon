const { app, BrowserWindow, shell, ipcMain, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { sendWhatsApp, sbInsert, sbTypes } = require('./api');

const cfgFile = () => path.join(app.getPath('userData'), 'api-config.json');
const DEF = { provider: 'meta', phoneId: '', template: '', lang: 'ar', graphVersion: 'v21.0',
  url: '', method: 'POST', headers: '', body: '', sbUrl: '', token: '', sbKey: '' };
const SECRETS = ['token', 'sbKey']; // تُحفظ مشفّرة ولا تُرسل للواجهة

function readCfg() {
  try {
    const raw = JSON.parse(fs.readFileSync(cfgFile(), 'utf8'));
    for (const k of SECRETS) {
      if (raw[k + 'Enc'] && safeStorage.isEncryptionAvailable())
        raw[k] = safeStorage.decryptString(Buffer.from(raw[k + 'Enc'], 'base64'));
      delete raw[k + 'Enc'];
    }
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
  const out = { ...c, hasToken: !!c.token, hasSbKey: !!c.sbKey };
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
ipcMain.handle('types:get', async () => {
  try { return await sbTypes(readCfg()); } catch { return null; }
});

function createWindow() {
  const win = new BrowserWindow({
    width: 420, height: 880, autoHideMenuBar: true, title: 'آلة التبرعات', backgroundColor: '#e9ece8',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true }
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
