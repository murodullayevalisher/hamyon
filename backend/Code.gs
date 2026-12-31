/**
 * HAMYON — backend (Google Apps Script)
 * Ilova uchun API + Telegram bot (bitta web-ilova manzili).
 *
 * Script Properties (Project Settings → Script properties):
 *   BOT_TOKEN  — BotFather bergan token (faqat o'zingiz qo'yasiz)
 *   APP_URL    — GitHub Pages manzili, masalan https://username.github.io/hamyon/
 * Qolganlari (OWNER_ID, PIN_HASH, SESSIONS, WEBHOOK_KEY) avtomatik yoziladi.
 */

const SHEETS = {
  tx:         ["id","date","type","amount","category","account","toAccount","note","createdAt","updatedAt","deleted"],
  accounts:   ["id","name","icon","initial","order","archived","updatedAt"],
  categories: ["id","type","name","icon","order","archived","keywords","updatedAt"]
};
const SHEET_NAMES = {tx:"Yozuvlar", accounts:"Hisoblar", categories:"Kategoriyalar"};

const DEFAULT_ACCOUNTS = [
  ["acc_naqd","Naqd","💵",0,1,false],
  ["acc_karta","Karta","💳",0,2,false]
];
const DEFAULT_CATEGORIES = [
  ["exp_food","expense","Oziq-ovqat","🍞","non,go'sht,gosht,bozor,oziq,ovqat,sut,meva,sabzavot,market,magazin,korzinka,makro,havas,tuxum,yog',un,guruch,kafe,restoran,choyxona,kofe,lavash,osh,somsa,shashlik,burger,pitsa,fastfud"],
  ["exp_transport","expense","Transport","🚕","taksi,taxi,benzin,metan,propan,gaz quyish,avtobus,yandex,mashina,yo'l,yol,moyka,zapchast"],
  ["exp_home","expense","Uy","🏠","ijara,kvartira,arenda,uy,remont,ta'mir,mebel"],
  ["exp_util","expense","Kommunal","💡","svet,elektr,gaz,suv,kommunal,musor,chiqindi,issiqlik"],
  ["exp_phone","expense","Aloqa va internet","📱","telefon,internet,paynet,uzmobile,beeline,ucell,mobiuz,tarif,wifi"],
  ["exp_health","expense","Sog'liq","💊","dori,apteka,shifokor,doktor,klinika,analiz,stomatolog,tish"],
  ["exp_edu","expense","Ta'lim","🎓","kontrakt,kurs,kitob,o'qish,oqish,dars,repetitor,imtihon,acca"],
  ["exp_clothes","expense","Kiyim","👕","kiyim,oyoq kiyim,krossovka,ko'ylak,koylak,shim,kurtka,poyabzal"],
  ["exp_cafe","expense","Ota-onam","👪","ota-ona,otam,onam,oyim,oyijon,dadam,adam"],
  ["exp_fun","expense","Ko'ngilochar","🎉","kino,o'yin,oyin,dam olish,sayohat,obuna,netflix"],
  ["exp_gift","expense","Sport","🏋️","sport,zal,fitnes,trenajor,futbol,basseyn,protein,abonement"],
  ["exp_biz","expense","Biznes xarajati","💼","biznes,tovar,material,ishchi,reklama,dostavka,yetkazish"],
  ["exp_other","expense","Boshqa","📦","sovg'a,sovga,xayriya,sadaqa,to'y,toy,hadya,ehson"],
  ["inc_salary","income","Oylik","💰","oylik,maosh,avans,zarplata,ish haqi"],
  ["inc_biz","income","Biznes","💼","savdo,foyda,sotuv,sotdim,biznes,zakaz"],
  ["inc_comm","income","Komissiya","🤝","komissiya,bonus,ulush,foiz"],
  ["inc_gift","income","Sovg'a","🎁","sovg'a,sovga,hadya"],
  ["inc_other","income","Boshqa","📦",""]
];

/* ============ Kirish nuqtalari ============ */
function doGet() {
  return ContentService.createTextOutput("Hamyon API ishlayapti ✓");
}

function doPost(e) {
  let body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json({ok:false, error:"Bad request"}); }
  if (body.update_id !== undefined) {           // Telegram webhook
    // Faqat maxfiy kalitli manzildan kelgan so'rov Telegram'niki hisoblanadi
    const key = PropertiesService.getScriptProperties().getProperty("WEBHOOK_KEY");
    if (!key || !e.parameter || e.parameter.k !== key) return HtmlService.createHtmlOutput("no");
    // ContentService 302 qaytaradi va Telegram xabarni qayta yuboradi, shuning uchun HtmlService (200)
    try { if (isNewUpdate(body.update_id)) handleTelegram(body); } catch (err) { console.error(err); }
    return HtmlService.createHtmlOutput("ok");
  }
  try {
    return json(handleApi(body));
  } catch (err) {
    return json({ok:false, error:String(err.message || err), code: err.code || ""});
  }
}

/** Bitta Telegram xabari faqat bir marta ishlansin */
function isNewUpdate(id) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const c = CacheService.getScriptCache(), k = "upd_" + id;
    if (c.get(k)) return false;
    c.put(k, "1", 21600);
    return true;
  } finally { lock.releaseLock(); }
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ============ API ============ */
function handleApi(b) {
  if (b.action === "login") return login(b.pin);
  checkAuth(b.auth || {});
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (b.action === "getAll") return {ok:true, data:getAll()};
    if (b.action === "ops")    { applyOps(b.ops || []); return {ok:true}; }
    throw new Error("Noma'lum amal");
  } finally { lock.releaseLock(); }
}

function authError(msg) { const e = new Error(msg || "Ruxsat yo'q"); e.code = "auth"; return e; }

function checkAuth(auth) {
  const P = PropertiesService.getScriptProperties();
  const owner = P.getProperty("OWNER_ID");
  if (auth.initData) {
    const user = verifyInitData(auth.initData);
    if (!owner) throw authError("Avval botga /start yuboring");
    if (String(user.id) !== owner) throw authError();
    return;
  }
  if (auth.token) {
    const sessions = JSON.parse(P.getProperty("SESSIONS") || "[]");
    if (sessions.some(s => s.t === auth.token)) return;
  }
  throw authError();
}

/** Telegram WebApp initData imzosini tekshirish */
function verifyInitData(initData) {
  const token = PropertiesService.getScriptProperties().getProperty("BOT_TOKEN");
  if (!token) throw authError("BOT_TOKEN o'rnatilmagan");
  const params = {};
  initData.split("&").forEach(p => { const i = p.indexOf("="); params[decodeURIComponent(p.slice(0,i))] = decodeURIComponent(p.slice(i+1)); });
  const hash = params.hash; delete params.hash;
  const dcs = Object.keys(params).sort().map(k => k + "=" + params[k]).join("\n");
  const secret = Utilities.computeHmacSha256Signature(Utilities.newBlob(token).getBytes(), Utilities.newBlob("WebAppData").getBytes());
  const sig = hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(dcs).getBytes(), secret));
  if (sig !== hash) throw authError("Imzo noto'g'ri");
  if (Date.now()/1000 - Number(params.auth_date) > 7*86400) throw authError("Sessiya eskirgan");
  return JSON.parse(params.user);
}

function hex(bytes) { return bytes.map(b => ((b < 0 ? b + 256 : b).toString(16)).padStart(2, "0")).join(""); }
function sha(s) { return hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s)); }

function login(pin) {
  const P = PropertiesService.getScriptProperties();
  const until = Number(P.getProperty("LOCK_UNTIL") || 0);
  if (Date.now() < until) return {ok:false, error:"Juda ko'p urinish. 15 daqiqadan keyin qayta urinib ko'ring"};
  const h = P.getProperty("PIN_HASH");
  if (!h) return {ok:false, error:"PIN o'rnatilmagan. Botga /pin 1234 yuboring"};
  if (sha("hamyon:" + pin) !== h) {
    const fails = Number(P.getProperty("PIN_FAILS") || 0) + 1;
    if (fails >= 5) { P.setProperty("LOCK_UNTIL", String(Date.now() + 15*60000)); P.setProperty("PIN_FAILS", "0"); }
    else P.setProperty("PIN_FAILS", String(fails));
    return {ok:false, error:"Noto'g'ri PIN"};
  }
  P.setProperty("PIN_FAILS", "0");
  const t = Utilities.getUuid() + Utilities.getUuid();
  const sessions = JSON.parse(P.getProperty("SESSIONS") || "[]");
  sessions.push({t: t, c: Date.now()});
  P.setProperty("SESSIONS", JSON.stringify(sessions.slice(-10)));
  return {ok:true, token:t};
}

/* ============ Jadval bilan ishlash ============ */
function ss() { return SpreadsheetApp.getActiveSpreadsheet(); }

function sheet(table) {
  let sh = ss().getSheetByName(SHEET_NAMES[table]);
  if (!sh) {
    sh = ss().insertSheet(SHEET_NAMES[table]);
    sh.getRange(1,1,1,SHEETS[table].length).setValues([SHEETS[table]]).setFontWeight("bold");
    sh.setFrozenRows(1);
  }
  return sh;
}

function readTable(table) {
  const sh = sheet(table), cols = SHEETS[table];
  const n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2,1,n,cols.length).getValues().map(r => {
    const o = {}; cols.forEach((c,i) => o[c] = r[i]);
    return normalize(table, o);
  });
}

function normalize(table, o) {
  ["amount","initial","order"].forEach(k => { if (k in o) o[k] = Number(o[k]) || 0; });
  ["deleted","archived"].forEach(k => { if (k in o) o[k] = o[k] === true || o[k] === "TRUE" || o[k] === "true"; });
  if (o.date instanceof Date) o.date = Utilities.formatDate(o.date, "Asia/Tashkent", "yyyy-MM-dd");
  ["createdAt","updatedAt"].forEach(k => { if (o[k] instanceof Date) o[k] = o[k].toISOString(); });
  Object.keys(o).forEach(k => { if (o[k] === null) o[k] = ""; });
  return o;
}

function getAll() {
  ensureDefaults();
  return {
    accounts: readTable("accounts"),
    categories: readTable("categories"),
    tx: readTable("tx").filter(t => !t.deleted)
  };
}

function applyOps(ops) {
  const byTable = {};
  ops.forEach(o => { if (o.op === "put" && SHEETS[o.table]) (byTable[o.table] = byTable[o.table] || []).push(o.row); });
  Object.keys(byTable).forEach(table => upsert(table, byTable[table]));
}

function upsert(table, rows) {
  const sh = sheet(table), cols = SHEETS[table];
  const n = Math.max(0, sh.getLastRow() - 1);
  const ids = n ? sh.getRange(2,1,n,1).getValues().map(r => String(r[0])) : [];
  const appends = [];
  rows.forEach(row => {
    if (table === "categories" && !row.keywords) {   // kalit so'zlarni saqlab qolish
      const i = ids.indexOf(String(row.id));
      if (i >= 0) row.keywords = sh.getRange(i+2, cols.indexOf("keywords")+1).getValue();
    }
    const vals = cols.map(c => row[c] === undefined ? "" : row[c]);
    if (table === "tx") vals[cols.indexOf("date")] = "'" + row.date;  // sana matn bo'lib qolsin
    const i = ids.indexOf(String(row.id));
    if (i >= 0) sh.getRange(i+2,1,1,cols.length).setValues([vals]);
    else { appends.push(vals); ids.push(String(row.id)); }
  });
  if (appends.length) sh.getRange(sh.getLastRow()+1,1,appends.length,cols.length).setValues(appends);
}

function ensureDefaults() {
  const now = new Date().toISOString();
  if (sheet("accounts").getLastRow() < 2)
    upsert("accounts", DEFAULT_ACCOUNTS.map(a => ({id:a[0],name:a[1],icon:a[2],initial:a[3],order:a[4],archived:a[5],updatedAt:now})));
  if (sheet("categories").getLastRow() < 2)
    upsert("categories", DEFAULT_CATEGORIES.map((c,i) => ({id:c[0],type:c[1],name:c[2],icon:c[3],order:i+1,archived:false,keywords:c[4],updatedAt:now})));
  sheet("tx");
}

/** Bir marta qo'lda ishga tushiriladi: varaqlarni yaratadi */
function setup() {
  ensureDefaults();
  const d = ss().getSheetByName("Sheet1") || ss().getSheetByName("Лист1") || ss().getSheetByName("Varaq1");
  if (d && ss().getSheets().length > 1) ss().deleteSheet(d);
  Logger.log("Tayyor ✓");
}

/* ============ Telegram bot ============ */
function tgApi(method, payload) {
  const token = PropertiesService.getScriptProperties().getProperty("BOT_TOKEN");
  return JSON.parse(UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/" + method,
    {method:"post", contentType:"application/json", payload:JSON.stringify(payload), muteHttpExceptions:true}).getContentText());
}
function send(chatId, text, extra) {
  return tgApi("sendMessage", Object.assign({chat_id:chatId, text:text, parse_mode:"HTML"}, extra || {}));
}
function appButton() {
  const url = PropertiesService.getScriptProperties().getProperty("APP_URL");
  return url ? {reply_markup:{inline_keyboard:[[{text:"👛 Hamyonni ochish", web_app:{url:url}}]]}} : {};
}

function handleTelegram(u) {
  const m = u.message;
  if (!m || !m.text) return;
  const P = PropertiesService.getScriptProperties();
  const chat = m.chat.id, from = String(m.from.id), text = m.text.trim();
  let owner = P.getProperty("OWNER_ID");

  if (text.startsWith("/start")) {
    if (!owner) { P.setProperty("OWNER_ID", from); owner = from; }
    if (from !== owner) return send(chat, "Bu shaxsiy bot.");
    ensureDefaults();
    return send(chat,
      "👛 <b>Hamyon</b>ga xush kelibsiz!\n\n" +
      "Tez yozish uchun shunchaki yozing:\n" +
      "<code>35000 taksi</code> — xarajat\n<code>+5000000 oylik</code> — daromad\n<code>120000 bozor karta</code> — kartadan\n\n" +
      "/balans — qoldiq\n/bugun — bugungi xarajatlar\n/oy — shu oy hisoboti\n/bekor — oxirgi yozuvni o'chirish\n" +
      "/pin 1234 — telefon ilovasi uchun PIN-kod", appButton());
  }
  if (from !== owner) return;

  if (text.startsWith("/pin")) {
    const pin = text.replace("/pin","").trim();
    tgApi("deleteMessage", {chat_id:chat, message_id:m.message_id});
    if (!/^\d{4}$/.test(pin)) return send(chat, "PIN 4 ta raqamdan iborat bo'lishi kerak. Masalan: /pin 4826");
    P.setProperty("PIN_HASH", sha("hamyon:" + pin));
    P.setProperty("SESSIONS", "[]");
    return send(chat, "🔒 PIN-kod o'rnatildi (xabaringiz xavfsizlik uchun o'chirildi). Barcha qurilmalardan qayta kirish kerak bo'ladi.");
  }
  if (text === "/balans") return send(chat, balanceText(), appButton());
  if (text === "/bugun")  return send(chat, todayText());
  if (text === "/oy")     return send(chat, monthText());
  if (text === "/bekor")  return send(chat, undoLast());
  if (text.startsWith("/")) return send(chat, "Noma'lum buyruq. /start ni bosing.");

  const r = quickAdd(text);
  return send(chat, r);
}

function parseAmount(s) {
  // "35000", "35 000", "35k", "1.5mln", "2 mln"
  const m = s.replace(/(\d)\s+(?=\d{3}\b)/g, "$1").match(/(\d+(?:[.,]\d+)?)\s*(?:(mln|million|млн|ming|минг|тыс|k|к)(?![a-zа-яёўқғҳ'’‘ʻ`]))?/i);
  if (!m) return null;
  let v = parseFloat(m[1].replace(",", "."));
  const u = (m[2] || "").toLowerCase();
  if (u === "mln" || u === "million" || u === "млн") v *= 1e6;
  else if (u === "ming" || u === "минг" || u === "тыс" || u === "k" || u === "к") v *= 1e3;
  return {value: Math.round(v), raw: m[0]};
}

function quickAdd(text) {
  text = text.replace(/(\d)\s+(?=\d{3}\b)/g, "$1");
  const income = /^\+/.test(text);
  const a = parseAmount(text);
  if (!a || !a.value) return "Summani tushunmadim. Masalan: <code>35000 taksi</code>";
  let rest = text.replace(/^\+/, "").replace(a.raw, " ").replace(/\s+/g, " ").trim();
  const low = rest.toLowerCase();
  const accounts = readTable("accounts").filter(x => !x.archived);
  let acc = accounts.find(x => low.split(" ").indexOf(x.name.toLowerCase()) >= 0) || accounts[0];
  if (acc) rest = rest.replace(new RegExp("\\b" + acc.name + "\\b", "i"), "").trim();
  const type = income ? "income" : "expense";
  const cats = readTable("categories").filter(c => c.type === type && !c.archived);
  let cat = null;
  const words = rest.toLowerCase().replace(/[ʻʼ‘’`]/g, "'");
  const tokens = words.split(/[\s,.;]+/).filter(Boolean);
  for (const c of cats) {
    const kws = [c.name.toLowerCase()].concat(String(c.keywords || "").split(",").map(k => k.trim().toLowerCase()).filter(Boolean));
    // so'z boshidan moslik: "taksiga" → "taksi", lekin "quyish" ichidagi "uy" emas
    if (kws.some(k => k.indexOf(" ") >= 0 ? words.indexOf(k) >= 0 : tokens.some(w => w.indexOf(k) === 0))) { cat = c; break; }
  }
  if (!cat) cat = cats.find(c => /boshqa/i.test(c.name)) || cats[cats.length - 1];
  const now = new Date();
  const row = {id:"tx_" + now.getTime().toString(36) + Math.random().toString(36).slice(2,6),
    date: Utilities.formatDate(now, "Asia/Tashkent", "yyyy-MM-dd"), type:type, amount:a.value,
    category:cat.id, account:acc.id, toAccount:"", note:rest, createdAt:now.toISOString(), updatedAt:now.toISOString(), deleted:false};
  upsert("tx", [row]);
  PropertiesService.getScriptProperties().setProperty("LAST_TX", row.id);
  return (income ? "✅ Daromad: " : "✅ Xarajat: ") + "<b>" + fmt(a.value) + " so'm</b>\n" + cat.icon + " " + cat.name + " · " + acc.icon + " " + acc.name +
    (rest ? "\n📝 " + rest : "") + "\n\nXato bo'lsa: /bekor";
}

function undoLast() {
  const id = PropertiesService.getScriptProperties().getProperty("LAST_TX");
  if (!id) return "O'chiradigan yozuv yo'q.";
  const t = readTable("tx").find(x => x.id === id);
  if (!t || t.deleted) return "O'chiradigan yozuv yo'q.";
  t.deleted = true; t.updatedAt = new Date().toISOString(); upsert("tx", [t]);
  PropertiesService.getScriptProperties().deleteProperty("LAST_TX");
  return "🗑 O'chirildi: " + fmt(t.amount) + " so'm";
}

function fmt(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " "); }

function balances() {
  const accs = readTable("accounts").filter(a => !a.archived), tx = readTable("tx").filter(t => !t.deleted);
  return accs.map(a => {
    let b = a.initial;
    tx.forEach(t => {
      if (t.type === "income" && t.account === a.id) b += t.amount;
      if (t.type === "expense" && t.account === a.id) b -= t.amount;
      if (t.type === "transfer") { if (t.account === a.id) b -= t.amount; if (t.toAccount === a.id) b += t.amount; }
    });
    return {a:a, b:b};
  });
}
function balanceText() {
  const bs = balances(); const total = bs.reduce((s,x) => s + x.b, 0);
  return "💼 <b>Umumiy qoldiq: " + fmt(total) + " so'm</b>\n\n" + bs.map(x => x.a.icon + " " + x.a.name + ": " + fmt(x.b)).join("\n");
}
function todayText() {
  const d = Utilities.formatDate(new Date(), "Asia/Tashkent", "yyyy-MM-dd");
  const cats = readTable("categories");
  const list = readTable("tx").filter(t => !t.deleted && t.date === d && t.type === "expense");
  if (!list.length) return "Bugun xarajat yozilmagan.";
  const total = list.reduce((s,t) => s + t.amount, 0);
  return "📅 <b>Bugun: " + fmt(total) + " so'm</b>\n\n" + list.map(t => { const c = cats.find(x => x.id === t.category) || {icon:"📦",name:"?"};
    return c.icon + " " + fmt(t.amount) + " — " + (t.note || c.name); }).join("\n");
}
function monthText() {
  const ym = Utilities.formatDate(new Date(), "Asia/Tashkent", "yyyy-MM");
  const cats = readTable("categories");
  const list = readTable("tx").filter(t => !t.deleted && String(t.date).slice(0,7) === ym);
  let inc = 0, exp = 0; const by = {};
  list.forEach(t => { if (t.type === "income") inc += t.amount; if (t.type === "expense") { exp += t.amount; by[t.category] = (by[t.category] || 0) + t.amount; } });
  const top = Object.keys(by).sort((a,b) => by[b] - by[a]).slice(0,5).map(id => { const c = cats.find(x => x.id === id) || {icon:"📦",name:"?"};
    return c.icon + " " + c.name + ": " + fmt(by[id]) + " (" + Math.round(by[id]/exp*100) + "%)"; });
  return "📊 <b>Shu oy</b>\n⬇️ Daromad: " + fmt(inc) + "\n⬆️ Xarajat: " + fmt(exp) + "\n💰 Qoldi: " + fmt(inc - exp) + (top.length ? "\n\n<b>Eng ko'p:</b>\n" + top.join("\n") : "");
}

/** Deploydan keyin bir marta ishga tushiriladi: bot va menyu tugmasini ulaydi */
function setWebhook() {
  const P = PropertiesService.getScriptProperties();
  const execUrl = P.getProperty("EXEC_URL") || ScriptApp.getService().getUrl();
  if (!/\/exec$/.test(execUrl)) throw new Error("EXEC_URL /exec bilan tugashi kerak");
  const key = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  P.setProperty("WEBHOOK_KEY", key);
  Logger.log(tgApi("setWebhook", {url: execUrl + "?k=" + key, drop_pending_updates: true, allowed_updates: ["message"]}));
  const appUrl = P.getProperty("APP_URL");
  if (appUrl) Logger.log(tgApi("setChatMenuButton", {menu_button:{type:"web_app", text:"Hamyon", web_app:{url:appUrl}}}));
  Logger.log(tgApi("setMyCommands", {commands:[
    {command:"balans", description:"Qoldiq"}, {command:"bugun", description:"Bugungi xarajatlar"},
    {command:"oy", description:"Shu oy hisoboti"}, {command:"bekor", description:"Oxirgi yozuvni o'chirish"},
    {command:"pin", description:"Telefon ilovasi uchun PIN"}]}));
}
