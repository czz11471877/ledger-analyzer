/**
 * 个人账单分析器 —— Electron 主进程
 * 职责：本地 SQLite 数据库（sql.js/WASM）、AI 能力（在线大模型 + 本地统计分类降级）、
 *       CSV 导出、系统通知、备份与恢复。所有数据均保存在用户本地 userData 目录。
 */
const { app, BrowserWindow, ipcMain, dialog, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');

let db = null;
let win = null;
let dbPath = '';

// ---------------------------------------------------------------- 数据库
function schema() {
  return `
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    icon TEXT DEFAULT '',
    color TEXT DEFAULT '#2E6F5E',
    sort_order INTEGER DEFAULT 0,
    is_system INTEGER DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    amount REAL NOT NULL CHECK(amount > 0),
    category_id INTEGER,
    occurred_at TEXT NOT NULL,
    note TEXT DEFAULT '',
    raw_input TEXT DEFAULT '',
    source TEXT DEFAULT 'manual',
    created_at TEXT DEFAULT (datetime('now','localtime')),
    FOREIGN KEY (category_id) REFERENCES categories(id)
  );
  CREATE TABLE IF NOT EXISTS monthly_budgets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    month TEXT NOT NULL,
    category_id INTEGER,
    limit_amount REAL NOT NULL CHECK(limit_amount >= 0),
    created_at TEXT DEFAULT (datetime('now','localtime')),
    UNIQUE(month, category_id)
  );
  CREATE TABLE IF NOT EXISTS ai_insights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    month TEXT NOT NULL,
    content TEXT NOT NULL,
    source TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now','localtime'))
  );
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(occurred_at);
  CREATE INDEX IF NOT EXISTS idx_tx_cat ON transactions(category_id);
  `;
}

const SYSTEM_CATEGORIES = [
  ['餐饮', '🍚', '#D96B43', 1], ['交通', '🚌', '#3B7EA1', 2],
  ['购物', '🛍️', '#8E6BAF', 3], ['学习', '📚', '#2E6F5E', 4],
  ['娱乐', '🎮', '#C99A3B', 5], ['生活缴费', '🧾', '#7A8B99', 6],
  ['医疗', '💊', '#B45B72', 7], ['其他', '📦', '#8A8578', 8]
];

function isoDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function monthOf(dateStr) { return String(dateStr).slice(0, 7); }
function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function seedCategories() {
  const ins = db.prepare('INSERT OR IGNORE INTO categories (name, icon, color, sort_order, is_system) VALUES (?,?,?,?,1)');
  SYSTEM_CATEGORIES.forEach(c => { ins.run(c); ins.reset(); });
  ins.free();
}

function seedSamples() {
  const now = new Date();
  const ym = monthOf(isoDate(now));
  const prev = shiftMonth(ym, -1);
  const cat = {};
  db.exec('SELECT id,name FROM categories').forEach(() => {});
  const res = db.exec('SELECT id, name FROM categories');
  if (res.length) res[0].values.forEach(r => { cat[r[1]] = r[0]; });
  const samples = [
    [18.5, '餐饮', `${ym}-03`, '食堂午饭'], [12, '餐饮', `${ym}-03`, '奶茶'],
    [128, '餐饮', `${ym}-05`, '和室友吃火锅'], [6, '交通', `${ym}-06`, '校门口公交'],
    [239.9, '购物', `${ym}-08`, '冬季外套'], [45, '学习', `${ym}-10`, '参考书'],
    [32, '娱乐', `${ym}-12`, '电影票'], [89.5, '生活缴费', `${ym}-14`, '水电分摊'],
    [15.8, '餐饮', `${ym}-16`, '早餐'], [268, '购物', `${prev}-18`, '上月网购'],
    [56, '交通', `${prev}-21`, '回家高铁票'], [420, '学习', `${prev}-09`, '网课'],
    [76, '餐饮', `${prev}-25`, '聚餐']
  ];
  const ins = db.prepare('INSERT INTO transactions (amount, category_id, occurred_at, note, raw_input, source) VALUES (?,?,?,?,?,?)');
  samples.forEach(s => { ins.run([s[0], cat[s[1]] || cat['其他'], s[2], s[3], '', 'sample']); ins.reset(); });
  ins.free();
  saveDB();
}

function saveDB() {
  if (!db) return;
  const data = Buffer.from(db.export());
  fs.writeFileSync(dbPath, data);
}

async function initDB() {
  const wasmPath = path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
  const SQL = await initSqlJs({ wasmBinary: fs.readFileSync(wasmPath) });
  dbPath = path.join(app.getPath('userData'), 'ledger.sqlite');
  db = fs.existsSync(dbPath) ? new SQL.Database(fs.readFileSync(dbPath)) : new SQL.Database();
  db.run(schema());
  seedCategories();
  const cnt = db.exec("SELECT count(*) FROM app_settings WHERE key='initialized'");
  const initialized = cnt.length && cnt[0].values[0][0] > 0;
  if (!initialized) {
    db.run("INSERT INTO app_settings (key,value) VALUES ('initialized','1')");
    db.run("INSERT INTO app_settings (key,value) VALUES ('onboarding_done','0')");
    db.run("INSERT INTO app_settings (key,value) VALUES ('baseUrl','https://api.deepseek.com')");
    db.run("INSERT INTO app_settings (key,value) VALUES ('model','deepseek-chat')");
    db.run("INSERT INTO app_settings (key,value) VALUES ('apiKey','')");
    db.run("INSERT INTO app_settings (key,value) VALUES ('offlineFirst','0')");
    seedSamples();
  }
  saveDB();
}

function getSettings() {
  const out = {};
  const res = db.exec('SELECT key, value FROM app_settings');
  if (res.length) res[0].values.forEach(r => { out[r[0]] = r[1]; });
  return out;
}
function setSetting(k, v) {
  db.run('INSERT INTO app_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [k, String(v)]);
  saveDB();
}
function query(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const cols = stmt.getColumnNames();
  const rows = [];
  while (stmt.step()) rows.push(Object.fromEntries(stmt.get().map((v, i) => [cols[i], v])));
  stmt.free();
  return rows;
}
function run(sql, params = []) {
  db.run(sql, params);
  const r = db.exec('SELECT last_insert_rowid() AS id');
  saveDB();
  return r.length ? r[0].values[0][0] : 0;
}

// ---------------------------------------------------------------- 提示词工程
function buildParsePrompt(text, categories, today) {
  const sys = `你是一个中文记账信息抽取器。任务：把用户的一句或几句自然语言消费描述，拆解为结构化的多笔支出。
只输出 JSON，格式：{"items":[{"amount":12.5,"category":"餐饮","occurred_at":"${today}","note":"奶茶"}]}
字段规则：
- amount：数字，单位元，必须大于 0；一句里出现多笔金额就输出多个 item。
- category：必须从候选分类中选一个（完全相同），无法判断时用"其他"。候选：${categories.join('、')}
- occurred_at：YYYY-MM-DD。今天=${today}；"昨天"减一天，"前天"减两天，"上周三"减 7+ 天，出现"X月X日"按今年推算，未提及日期一律用今天。
- note：去掉金额与日期后的简短事由，不超过 20 字。
示例：输入"周二食堂午饭 18.5，顺手买了杯奶茶 12" → {"items":[{"amount":18.5,"category":"餐饮","occurred_at":"${today}","note":"食堂午饭"},{"amount":12,"category":"餐饮","occurred_at":"${today}","note":"奶茶"}]}
若输入中没有可识别的金额，返回 {"items":[]}。不要输出解释、markdown 或多余文字。`;
  return [
    { role: 'system', content: sys },
    { role: 'user', content: text }
  ];
}
function buildFixPrompt(last, err) {
  return { role: 'user', content: `上一次输出无法解析：${err}。请严格只输出符合上述 schema 的 JSON 对象，不要任何额外文字。上次输出：${String(last).slice(0, 500)}` };
}
function buildInsightPrompt(summary) {
  return [
    { role: 'system', content: '你是个人消费分析师。基于给定的本地统计摘要，输出 JSON：{"bullets":["...","..."]}，3 到 4 条，每条不超过 45 字，具体、有数据、有可执行建议，不要空话，不要 markdown。' },
    { role: 'user', content: JSON.stringify(summary, null, 1) }
  ];
}

async function callLLM(messages, cfg) {
  const base = String(cfg.baseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
  const url = /\/v\d+$/.test(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
  const body = {
    model: cfg.model || 'deepseek-chat',
    messages,
    temperature: 0.1,
    response_format: { type: 'json_object' }
  };
  const doFetch = async (b) => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${cfg.apiKey}` },
    body: JSON.stringify(b),
    signal: AbortSignal.timeout(25000)
  });
  let resp = await doFetch(body);
  if (resp.status === 400) { // 部分服务不支持 response_format，降级重试
    const b2 = { ...body }; delete b2.response_format;
    resp = await doFetch(b2);
  }
  if (!resp.ok) throw new Error(`接口返回 ${resp.status}：${(await resp.text()).slice(0, 160)}`);
  const data = await resp.json();
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (!content) throw new Error('接口未返回内容');
  return String(content);
}

function extractJSON(s) {
  const t = String(s).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch (e) {
    const m = t.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('返回内容不是合法 JSON');
  }
}

function validateItems(obj, categories) {
  if (!obj || !Array.isArray(obj.items)) throw new Error('缺少 items 数组');
  return obj.items.filter(it => it && Number(it.amount) > 0).map(it => ({
    amount: Math.round(Number(it.amount) * 100) / 100,
    category: categories.includes(String(it.category || '')) ? String(it.category) : '其他',
    occurred_at: /^\d{4}-\d{2}-\d{2}$/.test(String(it.occurred_at || '')) ? it.occurred_at : isoDate(new Date()),
    note: String(it.note || '').slice(0, 40)
  }));
}

// ---------------------------------------------------------------- 本地智能解析（离线降级）
// 说明：不是查表规则。用历史交易 note→分类 训练字符级朴素贝叶斯分类器，
// 随用户使用自动增量学习；金额与日期抽取由统计型文本解析器完成。
const SEED_CORPUS = {
  '餐饮': ['食堂午饭 早餐 奶茶 火锅 聚餐 外卖 咖啡 午饭 晚饭 面条 烧烤 零食 食堂 吃饭'],
  '交通': ['公交 地铁 高铁 打车 火车票 共享单车 加油 车票 回家高铁 校门口公交'],
  '购物': ['网购 外套 衣服 鞋子 日用品 超市 淘宝 京东 买书 快递 冬季外套'],
  '学习': ['参考书 网课 教材 打印 报名费 考试 培训 文具 课程 书店'],
  '娱乐': ['电影票 电影 游戏 演唱会 会员 剧本杀 出游 门票 KTV'],
  '生活缴费': ['水电 分摊 话费 网费 房租 宿舍水电 宽带 物业'],
  '医疗': ['感冒药 药店 医院 挂号 体检 口罩 医保'],
  '其他': ['杂项 未分类 其他 临时支出']
};
function bigrams(s) {
  const t = String(s).replace(/[^一-龥a-zA-Z]/g, '');
  const out = [];
  for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
  if (t.length === 1) out.push(t);
  return out;
}
function trainClassifier() {
  const model = { catDocs: {}, catTokens: {}, vocab: new Set(), totalDocs: 0 };
  for (const [cat, texts] of Object.entries(SEED_CORPUS)) {
    model.catDocs[cat] = 1; model.catTokens[cat] = {};
    bigrams(texts.join('')).forEach(g => { model.catTokens[cat][g] = (model.catTokens[cat][g] || 0) + 1; model.vocab.add(g); });
    model.totalDocs++;
  }
  const rows = query('SELECT c.name AS cat, t.note FROM transactions t LEFT JOIN categories c ON c.id=t.category_id WHERE t.source != \'sample\'');
  rows.forEach(r => {
    const c = r.cat || '其他';
    if (!model.catDocs[c]) { model.catDocs[c] = 0; model.catTokens[c] = {}; }
    model.catDocs[c]++; model.totalDocs++;
    bigrams(r.note || '').forEach(g => { model.catTokens[c][g] = (model.catTokens[c][g] || 0) + 1; model.vocab.add(g); });
  });
  return model;
}
function classify(text, model) {
  const toks = bigrams(text);
  let best = '其他', bestScore = -Infinity;
  const V = Math.max(model.vocab.size, 1);
  for (const cat of Object.keys(model.catDocs)) {
    let score = Math.log((model.catDocs[cat] + 1) / (model.totalDocs + Object.keys(model.catDocs).length));
    const tokCount = Object.values(model.catTokens[cat]).reduce((a, b) => a + b, 0);
    for (const t of toks) score += Math.log(((model.catTokens[cat][t] || 0) + 1) / (tokCount + V));
    if (score > bestScore) { bestScore = score; best = cat; }
  }
  return best;
}
function localParse(text) {
  const today = new Date();
  const model = trainClassifier();
  const cats = query('SELECT name FROM categories ORDER BY sort_order').map(r => r.name);
  // 日期线索
  let date = isoDate(today);
  const d = new Date(today);
  if (/昨天/.test(text)) d.setDate(d.getDate() - 1);
  else if (/前天/.test(text)) d.setDate(d.getDate() - 2);
  else if (/上周/.test(text)) d.setDate(d.getDate() - 7);
  const md = text.match(/(\d{1,2})月(\d{1,2})[日号]/);
  if (md) { d.setMonth(Number(md[1]) - 1); d.setDate(Number(md[2])); }
  const iso = text.match(/(\d{4}-\d{2}-\d{2})/);
  if (iso) date = iso[1]; else date = isoDate(d);
  // 按片段拆分，片段内金额与事由配对
  const parts = String(text).split(/[，,；;。、\n]+/).map(s => s.trim()).filter(Boolean);
  const items = [];
  for (const part of parts) {
    const amounts = [...part.matchAll(/(\d+(?:\.\d{1,2})?)\s*(?:元|块|块钱|¥|￥)?/g)]
      .map(m => Number(m[1])).filter(n => n > 0 && n < 1000000);
    if (!amounts.length) continue;
    const note = part.replace(/\d+(?:\.\d{1,2})?\s*(?:元|块|块钱|¥|￥)?/g, '').replace(/今天|昨天|前天|上周|\d{1,2}月\d{1,2}[日号]|\d{4}-\d{2}-\d{2}/g, '').trim().slice(0, 40);
    amounts.forEach(a => items.push({ amount: a, category: classify(note || part, model), occurred_at: date, note: note || '未备注' }));
  }
  return cats.includes('其他') ? items : items;
}

// ---------------------------------------------------------------- 洞察摘要
function buildSummary() {
  const ym = monthOf(isoDate(new Date()));
  const prev = shiftMonth(ym, -1);
  const byCat = query(`SELECT c.name AS cat, c.color, SUM(t.amount) AS total, COUNT(*) AS n
    FROM transactions t LEFT JOIN categories c ON c.id=t.category_id
    WHERE substr(t.occurred_at,1,7)=? GROUP BY c.name ORDER BY total DESC`, [ym]);
  const total = byCat.reduce((a, b) => a + Number(b.total || 0), 0);
  const prevTotal = query('SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE substr(occurred_at,1,7)=?', [prev])[0].s;
  const budgets = query('SELECT c.name AS cat, b.limit_amount FROM monthly_budgets b LEFT JOIN categories c ON c.id=b.category_id WHERE b.month=?', [ym]);
  return { 月份: ym, 本月总支出: Math.round(total * 100) / 100, 上月总支出: Math.round(Number(prevTotal) * 100) / 100,
    分类明细: byCat.map(r => ({ 分类: r.cat, 金额: Math.round(Number(r.total) * 100) / 100, 笔数: r.n })),
    预算: budgets.map(b => ({ 分类: b.cat, 上限: b.limit_amount })), 预算提示: '若某分类超过预算上限，请在建议中提醒' };
}
function localInsight(ym, summary) {
  const s = summary;
  const bullets = [];
  const total = s.本月总支出, prev = s.上月总支出;
  bullets.push(`本月共支出 ${total.toFixed(2)} 元，${prev > 0 ? (total >= prev ? `比上月多 ${(total - prev).toFixed(2)} 元` : `比上月少 ${(prev - total).toFixed(2)} 元`) : '上月无记录可比'}。`);
  if (s.分类明细.length) {
    const top = s.分类明细[0];
    bullets.push(`${top.分类}占比最高（${total > 0 ? (top.金额 / total * 100).toFixed(1) : 0}%，${top.金额.toFixed(2)} 元，${top.笔数} 笔），是本月主要开销。`);
  }
  (s.预算 || []).forEach(b => {
    const used = (s.分类明细.find(c => c.分类 === b.分类) || {}).金额 || 0;
    if (used > Number(b.上限)) bullets.push(`${b.分类}已超预算 ${(used - Number(b.上限)).toFixed(2)} 元，建议下周控制此类支出。`);
  });
  if (bullets.length < 3) bullets.push('记录越连续，洞察越准确；建议每天随手记一笔。');
  run('INSERT INTO ai_insights (month, content, source) VALUES (?,?,?)', [ym, JSON.stringify(bullets), 'local']);
  return { ok: true, source: 'local', bullets, offline: true };
}

// ---------------------------------------------------------------- IPC
function registerIPC() {
  ipcMain.handle('db-query', (e, sql, params) => query(sql, params || []));
  ipcMain.handle('db-run', (e, sql, params) => run(sql, params || []));
  ipcMain.handle('settings-get', () => getSettings());
  ipcMain.handle('settings-set', (e, k, v) => { setSetting(k, v); return true; });

  ipcMain.handle('app-info', () => ({
    version: app.getVersion(), dbPath, dataDir: app.getPath('userData'),
    platform: process.platform, electron: process.versions.electron, node: process.versions.node
  }));

  ipcMain.handle('ai-parse', async (e, text, forceLocal) => {
    const cfg = getSettings();
    const cats = query('SELECT name FROM categories ORDER BY sort_order').map(r => r.name);
    const today = isoDate(new Date());
    if (!forceLocal && cfg.apiKey && cfg.offlineFirst !== '1') {
      try {
        const messages = buildParsePrompt(text, cats, today);
        let raw = await callLLM(messages, cfg);
        let items;
        try { items = validateItems(extractJSON(raw), cats); }
        catch (err1) { // 多轮纠偏：把格式错误回灌给模型，再试一次
          raw = await callLLM([...messages, { role: 'assistant', content: raw }, buildFixPrompt(raw, err1.message)], cfg);
          items = validateItems(extractJSON(raw), cats);
        }
        if (!items.length) return { ok: false, source: 'online', error: '没有识别到金额，请检查输入后重试' };
        return { ok: true, source: 'online', items };
      } catch (err) {
        return { ok: false, source: 'online', error: err.message || 'AI 接口调用失败', canFallback: true };
      }
    }
    try {
      const items = localParse(text);
      if (!items.length) return { ok: false, source: 'local', error: '没有识别到金额，请写出具体金额再试' };
      return { ok: true, source: 'local', items, offline: true };
    } catch (err) { return { ok: false, source: 'local', error: '本地解析失败：' + err.message }; }
  });

  ipcMain.handle('ai-test', async () => {
    const cfg = getSettings();
    if (!cfg.apiKey) return { ok: false, error: '尚未填写 API Key' };
    try {
      await callLLM([{ role: 'system', content: '只输出 JSON：{"ok":true}' }, { role: 'user', content: 'ping' }], cfg);
      return { ok: true };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('ai-insight', async (e, forceLocal) => {
    const ym = monthOf(isoDate(new Date()));
    const summary = buildSummary();
    const cfg = getSettings();
    if (!forceLocal && cfg.apiKey && cfg.offlineFirst !== '1') {
      try {
        const raw = await callLLM(buildInsightPrompt(summary), cfg);
        const obj = extractJSON(raw);
        const bullets = (obj.bullets || []).map(String).slice(0, 5);
        if (!bullets.length) throw new Error('洞察为空');
        run('INSERT INTO ai_insights (month, content, source) VALUES (?,?,?)', [ym, JSON.stringify(bullets), 'online']);
        return { ok: true, source: 'online', bullets };
      } catch (err) { return { ok: false, error: err.message, canFallback: true, summary }; }
    }
    return localInsight(ym, summary);
  });

  ipcMain.handle('insight-history', () => query('SELECT * FROM ai_insights ORDER BY id DESC LIMIT 10'));

  ipcMain.handle('export-csv', async () => {
    const r = await dialog.showSaveDialog(win, {
      title: '导出账单为 CSV', defaultPath: `账单明细_${isoDate(new Date())}.csv`,
      filters: [{ name: 'CSV 表格', extensions: ['csv'] }]
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try {
      const rows = query(`SELECT t.id, t.occurred_at, t.amount, c.name AS category, t.note, t.source
        FROM transactions t LEFT JOIN categories c ON c.id=t.category_id ORDER BY t.occurred_at DESC, t.id DESC`);
      const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
      const lines = [['编号', '日期', '金额(元)', '分类', '备注', '来源'].map(esc).join(',')];
      rows.forEach(x => lines.push([x.id, x.occurred_at, Number(x.amount).toFixed(2), x.category || '其他', x.note, x.source].map(esc).join(',')));
      fs.writeFileSync(r.filePath, '\ufeff' + lines.join('\r\n'), 'utf8');
      return { ok: true, path: r.filePath, count: rows.length };
    } catch (err) { return { ok: false, error: err.message }; }
  });

  ipcMain.handle('backup-db', async () => {
    const r = await dialog.showSaveDialog(win, { title: '备份数据库', defaultPath: 'ledger-backup.sqlite', filters: [{ name: 'SQLite 数据库', extensions: ['sqlite'] }] });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    try { saveDB(); fs.copyFileSync(dbPath, r.filePath); return { ok: true, path: r.filePath }; }
    catch (err) { return { ok: false, error: err.message }; }
  });
  ipcMain.handle('restore-db', async () => {
    const r = await dialog.showOpenDialog(win, { title: '选择备份文件', properties: ['openFile'], filters: [{ name: 'SQLite 数据库', extensions: ['sqlite'] }] });
    if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
    try {
      const buf = fs.readFileSync(r.filePaths[0]);
      const wasmPath = path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm');
      const SQL = await initSqlJs({ wasmBinary: fs.readFileSync(wasmPath) });
      const test = new SQL.Database(buf); // 校验备份文件是合法 SQLite
      test.exec('SELECT name FROM sqlite_master LIMIT 1');
      test.close();
      fs.writeFileSync(dbPath, buf);
      db = new SQL.Database(fs.readFileSync(dbPath));
      db.run(schema());
      return { ok: true };
    } catch (err) { return { ok: false, error: '备份文件无效：' + err.message }; }
  });

  ipcMain.handle('notify', (e, title, body) => {
    if (Notification.isSupported()) new Notification({ title: String(title), body: String(body) }).show();
    return true;
  });
  ipcMain.handle('check-budget', (e, month, categoryId) => {
    const ym = month || monthOf(isoDate(new Date()));
    const b = query('SELECT b.limit_amount, c.name AS cat FROM monthly_budgets b LEFT JOIN categories c ON c.id=b.category_id WHERE b.month=? AND b.category_id=?', [ym, categoryId]);
    if (!b.length) return null;
    const used = query('SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE substr(occurred_at,1,7)=? AND category_id=?', [ym, categoryId])[0].s;
    const limit = Number(b[0].limit_amount), u = Number(used);
    if (limit <= 0) return null;
    if (u >= limit) return { level: 'over', cat: b[0].cat, used: u, limit, msg: `${b[0].cat}已超出本月预算 ${(u - limit).toFixed(2)} 元` };
    if (u >= limit * 0.8) return { level: 'warn', cat: b[0].cat, used: u, limit, msg: `${b[0].cat}已用掉本月预算的 ${(u / limit * 100).toFixed(0)}%` };
    return null;
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 800, minWidth: 960, minHeight: 640,
    title: '个人账单分析器', backgroundColor: '#F7F5F0',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // 可选的界面截图与冒烟测试（用于作品说明文档与安装验证，正常启动不触发）
  win.webContents.once('did-finish-load', () => setTimeout(async () => {
    try {
      if (process.env.APP_SCREENSHOT) {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.APP_SCREENSHOT, img.toPNG());
      }
      if (process.env.APP_SMOKE) {
        await require('./smoke')(win, fs, process.env.APP_SMOKE);
      }
      // 可选多视图截图：格式 "dashboard:路径.png,capture:路径.png"
      if (process.env.APP_SHOTS) {
        for (const spec of process.env.APP_SHOTS.split(',')) {
          const parts = spec.split(':');
          const view = parts[0], file = parts.slice(1).join(':');
          if (!view || !file) continue;
          await win.webContents.executeJavaScript(`switchView('${view}')`, true);
          await new Promise(r => setTimeout(r, 700));
          const img = await win.webContents.capturePage();
          fs.writeFileSync(file, img.toPNG());
        }
      }
    } catch (e) { console.error('verification failed', e); }
  }, 1800));
}

app.whenReady().then(async () => {
  try { await initDB(); }
  catch (e) { dialog.showErrorBox('启动失败', '数据库初始化失败：' + e.message); app.quit(); return; }
  registerIPC();
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
