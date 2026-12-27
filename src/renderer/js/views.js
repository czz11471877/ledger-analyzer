/* 视图层：五个界面的渲染与交互 */
const EMPTY = (icon, title, text) => `<div class="empty"><div class="empty-icon">${icon}</div><div class="empty-title">${title}</div><div class="empty-text">${text}</div></div>`;

function renderView(name) {
  if (name === 'dashboard') renderDashboard();
  else if (name === 'records') renderRecords();
  else if (name === 'budget') renderBudget();
  else if (name === 'settings') renderSettings();
  else if (name === 'capture') refreshCaptureMeta();
}

// ---------------------------------------------------------------- 总览
async function renderDashboard() {
  const ym = state.month, prev = shiftMonth(ym, -1);
  const byCat = await API.query(`SELECT c.name AS cat, c.color, SUM(t.amount) AS total, COUNT(*) AS n
    FROM transactions t LEFT JOIN categories c ON c.id=t.category_id
    WHERE substr(t.occurred_at,1,7)=? GROUP BY c.name ORDER BY total DESC`, [ym]);
  const total = byCat.reduce((a, b) => a + Number(b.total || 0), 0);
  const cnt = byCat.reduce((a, b) => a + Number(b.n || 0), 0);
  const prevRow = await API.query('SELECT COALESCE(SUM(amount),0) AS s, COUNT(*) AS n FROM transactions WHERE substr(occurred_at,1,7)=?', [prev]);
  const prevTotal = Number(prevRow[0].s), prevN = Number(prevRow[0].n);
  const diff = total - prevTotal;
  const budgets = await API.query('SELECT COALESCE(SUM(limit_amount),0) AS s FROM monthly_budgets WHERE month=?', [ym]);
  const budgetTotal = Number(budgets[0].s);
  const days = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
  const avg = total / (ym === curMonth() ? new Date().getDate() : days);

  $('statGrid').innerHTML = `
    <div class="stat"><div class="stat-label">本月支出</div><div class="stat-value num">¥${money(total)}</div>
      <div class="stat-foot ${prevTotal ? (diff > 0 ? 'up' : 'down') : ''}">${prevTotal ? (diff >= 0 ? '较上月 +' : '较上月 −') + money(Math.abs(diff)) + ' 元' : '上月无记录'}</div></div>
    <div class="stat"><div class="stat-label">记账笔数</div><div class="stat-value num">${cnt}</div>
      <div class="stat-foot">${prevN ? `上月 ${prevN} 笔` : '上月无记录'}</div></div>
    <div class="stat"><div class="stat-label">日均支出</div><div class="stat-value num">¥${money(avg)}</div>
      <div class="stat-foot">按${ym === curMonth() ? '已过天数' : '当月天数'}计算</div></div>
    <div class="stat"><div class="stat-label">预算使用</div><div class="stat-value num">${budgetTotal ? (total / budgetTotal * 100).toFixed(0) + '%' : '—'}</div>
      <div class="stat-foot">${budgetTotal ? '上限 ¥' + money(budgetTotal) : '尚未设置预算'}</div></div>`;
  $('donutTag').textContent = monthLabel(ym);
  $('donutBox').innerHTML = total ? donutSVG(byCat) : EMPTY('◔', '这个月还没有账单', '去「快速记账」说一句话，或导入示例数据，支出构成就会显示在这里。');
  const months = [];
  for (let i = 5; i >= 0; i--) months.push(shiftMonth(ym, -i));
  const trendRows = [];
  for (const m of months) {
    const r = await API.query('SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE substr(occurred_at,1,7)=?', [m]);
    trendRows.push({ ym: m, total: Number(r[0].s) });
  }
  $('trendBox').innerHTML = trendRows.some(r => r.total > 0) ? trendSVG(trendRows) : EMPTY('▥', '暂无趋势数据', '连续记录两个月以上，就能看到支出变化趋势。');

  const hist = await API.insightHistory();
  const last = hist.find(h => h.month === ym);
  if (last) {
    let bullets = []; try { bullets = JSON.parse(last.content); } catch (e) { bullets = [last.content]; }
    renderInsight(Array.isArray(bullets) ? bullets : [String(bullets)], last.source);
  } else {
    $('insightBox').innerHTML = EMPTY('✦', '还没有本月洞察', '点右上角「生成洞察」，AI 会基于本地统计给出具体建议；断网时自动降级为本地统计洞察。');
  }
}

// ---------------------------------------------------------------- 账单明细
let recCache = [];
async function renderRecords() {
  const kw = ($('searchInput').value || '').trim();
  const cat = $('filterCat').value || '';
  let sql = `SELECT t.id, t.amount, t.occurred_at, t.note, t.source, c.name AS cat, c.color
    FROM transactions t LEFT JOIN categories c ON c.id=t.category_id
    WHERE substr(t.occurred_at,1,7)=?`;
  const params = [state.month];
  if (cat) { sql += ' AND c.name=?'; params.push(cat); }
  if (kw) { sql += ' AND (t.note LIKE ? OR c.name LIKE ?)'; params.push(`%${kw}%`, `%${kw}%`); }
  sql += ' ORDER BY t.occurred_at DESC, t.id DESC';
  recCache = await API.query(sql, params);
  const box = $('recordsBox');
  if (kw && !recCache.length) { box.innerHTML = EMPTY('🔍', '没有找到相关内容', '换个关键词试试，或清空搜索条件查看本月全部账单。'); return; }
  if (!recCache.length) { box.innerHTML = EMPTY('☰', '这个月还没有账单', '点右上角「＋ 记一笔」，用一句话记下今天的消费。'); return; }
  const srcLabel = { manual: '手动', ai_online: 'AI 在线', ai_local: 'AI 本地', sample: '示例' };
  box.innerHTML = `<table class="table"><thead><tr>
      <th>日期</th><th>分类</th><th>备注</th><th>来源</th><th class="right">金额（元）</th><th class="right">操作</th>
    </tr></thead><tbody>${recCache.map(r => `<tr>
      <td class="num">${esc(r.occurred_at)}</td>
      <td><span class="chip"><i class="chip-dot" style="background:${r.color || '#8A8578'}"></i>${esc(r.cat || '其他')}</span></td>
      <td>${esc(r.note || '—')}</td>
      <td style="color:var(--muted);font-size:11.5px">${srcLabel[r.source] || esc(r.source)}</td>
      <td class="right num" style="font-weight:700">${money(r.amount)}</td>
      <td><div class="row-actions"><button data-edit="${r.id}">编辑</button><button class="del" data-del="${r.id}">删除</button></div></td>
    </tr>`).join('')}</tbody></table>
    <div class="insight-meta">共 ${recCache.length} 笔 · 合计 ¥${money(recCache.reduce((a, b) => a + Number(b.amount), 0))}</div>`;
  box.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => openEditModal(Number(b.dataset.edit))));
  box.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => confirmDelete(Number(b.dataset.del))));
}

function openEditModal(id) {
  const r = recCache.find(x => x.id === id); if (!r) return;
  const opts = state.categories.map(c => `<option value="${esc(c.name)}" ${c.name === r.cat ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  $('modalTitle').textContent = '编辑这一笔';
  $('modalBody').innerHTML = `<div class="form-grid">
    <label>金额（元）<input id="eAmount" type="number" step="0.01" min="0.01" value="${r.amount}"></label>
    <label>日期<input id="eDate" type="date" value="${esc(r.occurred_at)}"></label>
    <label>分类<select id="eCat">${opts}</select></label>
    <label>备注<input id="eNote" type="text" maxlength="40" value="${esc(r.note || '')}"></label></div>`;
  clearFeedback($('modalFeedback'));
  $('modal').hidden = false;
  $('btnModalOk').onclick = async () => {
    const amt = Number($('eAmount').value);
    if (!(amt > 0)) { feedback($('modalFeedback'), '金额必须大于 0', 'error'); return; }
    const c = catByName($('eCat').value);
    await API.run('UPDATE transactions SET amount=?, category_id=?, occurred_at=?, note=? WHERE id=?',
      [amt, c ? c.id : null, $('eDate').value, $('eNote').value.trim(), id]);
    $('modal').hidden = true; toast('已更新', 'success'); await loadBase(); renderRecords();
  };
}
function confirmDelete(id) {
  $('modalTitle').textContent = '删除这一笔？';
  $('modalBody').innerHTML = `<p class="hint" style="margin:0">删除后无法恢复。若只是记错了金额或分类，建议用「编辑」修改。</p>`;
  clearFeedback($('modalFeedback'));
  $('modal').hidden = false;
  $('btnModalOk').onclick = async () => {
    await API.run('DELETE FROM transactions WHERE id=?', [id]);
    $('modal').hidden = true; toast('已删除', 'success'); await loadBase(); renderRecords();
  };
}

// ---------------------------------------------------------------- 预算
let budgetEditing = null;
async function renderBudget() {
  const ym = state.month;
  const rows = await API.query(`SELECT b.id, b.limit_amount, c.name AS cat, c.color, c.id AS cid
    FROM monthly_budgets b LEFT JOIN categories c ON c.id=b.category_id WHERE b.month=? ORDER BY b.id`, [ym]);
  const box = $('budgetBox');
  window.__budgetRows = rows;
  if (!rows.length) { box.innerHTML = EMPTY('◈', '还没有设置预算', '点右上角「＋ 新增预算」，给餐饮或购物设一个本月上限，超支时会收到系统通知。'); }
  else {
    const parts = [];
    for (const r of rows) {
      const u = await API.query('SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE substr(occurred_at,1,7)=? AND category_id=?', [ym, r.cid]);
      const used = Number(u[0].s), pct = Number(r.limit_amount) > 0 ? used / Number(r.limit_amount) * 100 : 0;
      const cls = pct >= 100 ? 'over' : pct >= 80 ? 'warn' : '';
      parts.push(`<div class="budget-row">
        <div class="budget-name"><span class="chip"><i class="chip-dot" style="background:${r.color || '#8A8578'}"></i>${esc(r.cat || '未分类')}</span></div>
        <div><div class="progress"><i class="${cls}" style="width:${Math.min(pct, 100).toFixed(1)}%"></i></div>
          <div class="insight-meta">${pct >= 100 ? '已超出预算' : pct >= 80 ? '接近上限' : '使用正常'} · ${pct.toFixed(0)}%</div></div>
        <div class="budget-num"><b class="num">¥${money(used)}</b> / ¥${money(r.limit_amount)}</div>
        <div class="row-actions"><button data-bedit="${r.id}">编辑</button><button class="del" data-bdel="${r.id}">删除</button></div>
      </div>`);
    }
    box.innerHTML = parts.join('');
    box.querySelectorAll('[data-bedit]').forEach(b => b.addEventListener('click', () => openBudgetForm(Number(b.dataset.bedit))));
    box.querySelectorAll('[data-bdel]').forEach(b => b.addEventListener('click', async () => {
      await API.run('DELETE FROM monthly_budgets WHERE id=?', [Number(b.dataset.bdel)]);
      toast('预算已删除', 'success'); renderBudget();
    }));
  }
}
function openBudgetForm(id) {
  const existing = window.__budgetRows || [];
  budgetEditing = id || null;
  $('budgetFormCard').hidden = false;
  $('budgetFormTitle').textContent = id ? '编辑预算' : '新增预算';
  $('bMonth').value = state.month;
  $('bCategory').innerHTML = state.categories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  clearFeedback($('budgetFeedback'));
  if (id) {
    const r = existing.find(x => x.id === id);
    if (r) { $('bMonth').value = state.month; $('bCategory').value = r.cid; $('bLimit').value = r.limit_amount; }
  } else $('bLimit').value = '';
  $('budgetFormCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
async function saveBudgetForm() {
  const lim = Number($('bLimit').value);
  if (!(lim >= 0) || $('bLimit').value === '') { feedback($('budgetFeedback'), '请输入有效的预算上限', 'error'); return; }
  const month = $('bMonth').value, cid = Number($('bCategory').value);
  try {
    if (budgetEditing) await API.run('UPDATE monthly_budgets SET month=?, category_id=?, limit_amount=? WHERE id=?', [month, cid, lim, budgetEditing]);
    else await API.run('INSERT INTO monthly_budgets (month, category_id, limit_amount) VALUES (?,?,?) ON CONFLICT(month, category_id) DO UPDATE SET limit_amount=excluded.limit_amount', [month, cid, lim]);
    $('budgetFormCard').hidden = true; budgetEditing = null;
    toast('预算已保存', 'success'); renderBudget();
  } catch (e) { feedback($('budgetFeedback'), '保存失败：' + esc(e.message), 'error'); }
}

// ---------------------------------------------------------------- 设置
async function renderSettings() {
  const s = state.settings, info = state.appInfo;
  $('sBaseUrl').value = s.baseUrl || '';
  $('sModel').value = s.model || '';
  $('sApiKey').value = s.apiKey || '';
  $('sOffline').checked = s.offlineFirst === '1';
  $('appInfoBox').innerHTML = [
    ['应用版本', 'v' + info.version], ['Electron / Node', `${info.electron} / ${info.node}`],
    ['运行平台', info.platform === 'win32' ? 'Windows 桌面应用' : info.platform],
    ['数据目录', info.dataDir], ['数据库文件', info.dbPath],
    ['本地表', 'categories、transactions、monthly_budgets、ai_insights、app_settings（5 张）']
  ].map(r => `<div class="info-row"><span>${esc(r[0])}</span><span>${esc(r[1])}</span></div>`).join('');
}

function initViews() {
  $('searchInput').addEventListener('input', renderRecords);
  $('filterCat').innerHTML = '<option value="">全部分类</option>' + state.categories.map(c => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
  $('filterCat').addEventListener('change', renderRecords);
  $('btnExport').addEventListener('click', async () => {
    const r = await API.exportCsv();
    if (r.canceled) return;
    if (r.ok) toast(`已导出 ${r.count} 笔到 ${r.path}`, 'success');
    else toast('导出失败：' + r.error, 'error');
  });
  $('btnAddBudget').addEventListener('click', () => openBudgetForm(null));
  $('btnSaveBudget').addEventListener('click', saveBudgetForm);
  $('btnCancelBudget').addEventListener('click', () => { $('budgetFormCard').hidden = true; budgetEditing = null; });
  $('btnModalCancel').addEventListener('click', () => { $('modal').hidden = true; });

  $('btnSaveCfg').addEventListener('click', async () => {
    await API.setSetting('baseUrl', $('sBaseUrl').value.trim());
    await API.setSetting('model', $('sModel').value.trim());
    await API.setSetting('apiKey', $('sApiKey').value.trim());
    await API.setSetting('offlineFirst', $('sOffline').checked ? '1' : '0');
    await loadBase();
    feedback($('cfgFeedback'), '配置已保存到本地数据库。', 'info');
    toast('配置已保存', 'success');
  });
  $('btnTestCfg').addEventListener('click', async () => {
    const btn = $('btnTestCfg'); setLoading(btn, true, '测试中');
    const r = await API.aiTest(); setLoading(btn, false);
    feedback($('cfgFeedback'), r.ok ? '连接成功，AI 在线解析可用。' : '连接失败：' + esc(r.error), r.ok ? 'info' : 'error');
  });
  $('btnBackup').addEventListener('click', async () => {
    const r = await API.backupDb();
    if (r.canceled) return;
    feedback($('dataFeedback'), r.ok ? '已备份到 ' + esc(r.path) : '备份失败：' + esc(r.error), r.ok ? 'info' : 'error');
  });
  $('btnRestore').addEventListener('click', async () => {
    const r = await API.restoreDb();
    if (r.canceled) return;
    feedback($('dataFeedback'), r.ok ? '恢复成功，数据已重新载入。' : '恢复失败：' + esc(r.error), r.ok ? 'info' : 'error');
    if (r.ok) { await loadBase(); renderView(state.view); }
  });
  $('btnClearSample').addEventListener('click', async () => {
    const n = await API.query("SELECT COUNT(*) AS n FROM transactions WHERE source='sample'");
    if (!n[0].n) { feedback($('dataFeedback'), '当前没有示例数据。', 'warn'); return; }
    await API.run("DELETE FROM transactions WHERE source='sample'", []);
    feedback($('dataFeedback'), `已清空 ${n[0].n} 条示例数据，自己记录的数据不受影响。`, 'info');
    toast('示例数据已清空', 'success');
    if (state.view === 'dashboard') renderDashboard();
  });
}
