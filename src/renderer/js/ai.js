/* AI 层：提示词解析交互、逐条确认与保存、消费洞察、失败降级 */
const CAPTURE_SAMPLE = '周二食堂午饭 18.5，顺手买了杯奶茶 12，公交 6 块';

function renderPreview() {
  const box = $('previewList');
  if (!state.parseItems.length) { $('previewCard').hidden = true; return; }
  $('previewCard').hidden = false;
  $('previewTag').textContent = state.parseSource === 'online' ? '在线大模型解析' : '本地智能解析（离线）';
  $('previewTag').className = 'tag' + (state.parseSource === 'online' ? '' : ' warn');
  const catOpts = state.categories.map(c => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
  box.innerHTML = state.parseItems.map((it, i) => `
    <div class="preview-row" data-i="${i}">
      <input type="number" step="0.01" min="0.01" value="${it.amount}" data-f="amount" aria-label="金额">
      <input type="text" value="${esc(it.note)}" data-f="note" maxlength="40" aria-label="备注">
      <select data-f="category">${catOpts}</select>
      <input type="date" value="${esc(it.occurred_at)}" data-f="occurred_at" aria-label="日期">
      <button class="preview-del" data-del="${i}" title="移除">×</button>
    </div>`).join('');
  box.querySelectorAll('[data-f]').forEach(el => el.addEventListener('change', (e) => {
    const i = Number(e.target.closest('.preview-row').dataset.i);
    state.parseItems[i][e.target.dataset.f] = e.target.value;
    updatePreviewTotal();
  }));
  box.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
    state.parseItems.splice(Number(b.dataset.del), 1); renderPreview();
  }));
  // 回填每行选中分类
  box.querySelectorAll('.preview-row').forEach((row, i) => { row.querySelector('[data-f="category"]').value = state.parseItems[i].category; });
  updatePreviewTotal();
}
function updatePreviewTotal() {
  const t = state.parseItems.reduce((a, b) => a + Number(b.amount || 0), 0);
  $('previewTotal').textContent = `共 ${state.parseItems.length} 笔 · 合计 ¥${money(t)}`;
}
function setLoading(btn, on, text) {
  if (!btn.dataset.label) btn.dataset.label = btn.innerHTML;
  btn.disabled = on;
  btn.innerHTML = on ? `<span class="spinner"></span>${text || '处理中'}` : btn.dataset.label;
}

async function doParse(forceLocal = false) {
  const text = $('captureInput').value.trim();
  const fb = $('parseFeedback');
  if (!text) { feedback(fb, '请先输入消费描述，例如「' + CAPTURE_SAMPLE + '」', 'warn'); return; }
  clearFeedback(fb);
  const btn = $('btnParse'); setLoading(btn, true, '解析中');
  try {
    const res = await API.aiParse(text, forceLocal);
    if (res.ok) {
      state.parseItems = res.items; state.parseSource = res.source;
      renderPreview();
      feedback(fb, res.offline
        ? '已用本地智能分类模型解析（离线模式），请在下方逐条确认后保存。'
        : `AI 已拆出 ${res.items.length} 笔，请在下方逐条确认后保存。`, 'info');
      toast(`解析出 ${res.items.length} 笔`, 'success');
    } else if (res.canFallback) {
      feedback(fb, `AI 接口调用失败：${esc(res.error)}。可 <span class="link" id="lnkFallback">改用本地智能解析</span>，输入内容已保留。`, 'error', true);
      const l = $('lnkFallback');
      if (l) l.addEventListener('click', () => doParse(true));
    } else {
      feedback(fb, '解析失败：' + esc(res.error), 'error');
    }
  } catch (err) { feedback(fb, '解析发生异常：' + esc(err.message), 'error'); }
  finally { setLoading(btn, false); }
}

async function saveParsed() {
  if (!state.parseItems.length) { toast('没有可保存的记录', 'error'); return; }
  const btn = $('btnSaveParsed'); setLoading(btn, true, '保存中');
  const raw = $('captureInput').value.trim();
  let saved = 0, failed = 0;
  for (const it of state.parseItems) {
    const amt = Number(it.amount);
    if (!(amt > 0)) { failed++; continue; }
    const c = catByName(it.category) || catByName('其他');
    try {
      await API.run('INSERT INTO transactions (amount, category_id, occurred_at, note, raw_input, source) VALUES (?,?,?,?,?,?)',
        [amt, c ? c.id : null, it.occurred_at || todayISO(), it.note || '', raw, 'ai_' + state.parseSource]);
      saved++;
      await notifyBudget(c ? c.id : null, amt);
    } catch (e) { failed++; }
  }
  setLoading(btn, false);
  state.parseItems = []; $('previewCard').hidden = true; $('captureInput').value = '';
  feedback($('parseFeedback'), failed ? `已保存 ${saved} 笔，${failed} 笔因数据不合法未保存` : `已保存 ${saved} 笔，可继续记账或在总览查看`, failed ? 'warn' : 'info');
  toast(`已保存 ${saved} 笔`, 'success');
  await loadBase();
  if (state.view === 'capture') refreshCaptureMeta();
}

async function notifyBudget(categoryId, amount) {
  if (!categoryId) return;
  try {
    const r = await API.checkBudget(null, categoryId);
    if (r) { await API.notify(r.level === 'over' ? '预算超支提醒' : '预算接近上限', r.msg); toast(r.msg, r.level === 'over' ? 'error' : 'warn'); }
  } catch (e) { /* 通知失败不影响主流程 */ }
}

async function saveManual() {
  const amt = Number($('mAmount').value);
  const fb = $('manualFeedback');
  if (!(amt > 0)) { feedback(fb, '请输入大于 0 的金额', 'error'); return; }
  const c = catByName($('mCategory').value);
  try {
    await API.run('INSERT INTO transactions (amount, category_id, occurred_at, note, raw_input, source) VALUES (?,?,?,?,?,?)',
      [amt, c ? c.id : null, $('mDate').value || todayISO(), $('mNote').value.trim(), '', 'manual']);
    await notifyBudget(c ? c.id : null, amt);
    toast('已保存这一笔', 'success');
    $('mAmount').value = ''; $('mNote').value = ''; clearFeedback(fb);
    $('manualCard').hidden = true;
    await loadBase();
  } catch (e) { feedback(fb, '保存失败：' + esc(e.message), 'error'); }
}

async function doInsight(forceLocal = false) {
  const btn = $('btnInsight'); setLoading(btn, true, '生成中');
  try {
    const res = await API.aiInsight(forceLocal);
    if (res.ok) renderInsight(res.bullets, res.source);
    else if (res.canFallback) {
      $('insightBox').innerHTML = `<div class="feedback error" style="display:block">洞察生成失败：${esc(res.error)}。<span class="link" id="lnkLocalInsight">改用本地统计洞察</span></div>`;
      $('lnkLocalInsight').addEventListener('click', () => doInsight(true));
    } else $('insightBox').innerHTML = `<div class="feedback error" style="display:block">${esc(res.error || '生成失败')}</div>`;
  } catch (e) { $('insightBox').innerHTML = `<div class="feedback error" style="display:block">${esc(e.message)}</div>`; }
  finally { setLoading(btn, false); }
}
function renderInsight(bullets, source) {
  $('insightBox').innerHTML = `<div class="insight-list">${bullets.map(b => `<div class="insight-item"><span class="insight-bullet">▸</span><span>${esc(b)}</span></div>`).join('')}</div>
    <div class="insight-meta">来源：${source === 'online' ? '在线大模型' : '本地统计洞察（离线降级）'} · 已保存到本地 ai_insights 表</div>`;
}
function refreshCaptureMeta() {
  // 解析后保持当前视图，仅刷新分类下拉
  const opts = state.categories.map(c => `<option value="${esc(c.name)}">${esc(c.name)}</option>`).join('');
  $('mCategory').innerHTML = opts;
}

function initAI() {
  $('btnParse').addEventListener('click', () => doParse(false));
  $('btnSampleInput').addEventListener('click', () => { $('captureInput').value = CAPTURE_SAMPLE; $('captureInput').focus(); });
  $('btnParseClear').addEventListener('click', () => { state.parseItems = []; $('previewCard').hidden = true; clearFeedback($('parseFeedback')); });
  $('btnSaveParsed').addEventListener('click', saveParsed);
  $('captureInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) doParse(false); });
  $('btnManual').addEventListener('click', () => {
    $('manualCard').hidden = false;
    $('mDate').value = todayISO();
    refreshCaptureMeta();
    $('mAmount').focus();
  });
  $('btnCancelManual').addEventListener('click', () => { $('manualCard').hidden = true; clearFeedback($('manualFeedback')); });
  $('btnSaveManual').addEventListener('click', saveManual);
  $('btnInsight').addEventListener('click', () => doInsight(false));
}
