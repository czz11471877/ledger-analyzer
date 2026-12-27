/* 核心层：状态、工具函数、反馈组件、导航与基础数据 */
const $ = (id) => document.getElementById(id);
const API = window.ledgerAPI;
const state = { view: 'dashboard', month: '', categories: [], settings: {}, appInfo: {}, parseItems: [], parseSource: '' };

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => Number(n || 0).toFixed(2);
const pad = (n) => String(n).padStart(2, '0');
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const ymOf = (s) => String(s || '').slice(0, 7);
const curMonth = () => ymOf(todayISO());
function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
const monthLabel = (ym) => `${ym.slice(0, 4)} 年 ${Number(ym.slice(5, 7))} 月`;
const catByName = (name) => state.categories.find(c => c.name === name);

function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.textContent = msg;
  $('toastWrap').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; setTimeout(() => el.remove(), 260); }, 2800);
}
function feedback(el, msg, type = 'error', html = false) {
  if (!el) return;
  el.className = 'feedback ' + type;
  if (html) el.innerHTML = msg; else el.textContent = msg;
}
function clearFeedback(el) { if (el) { el.className = 'feedback'; el.textContent = ''; } }

const PAGE_META = {
  dashboard: ['总览', '这个月，钱都花在哪了'],
  capture: ['快速记账', '一句话输入，AI 自动拆出金额、分类与日期'],
  records: ['账单明细', '查找、修改、删除与导出每一笔'],
  budget: ['预算设置', '给分类设一个上限，超支时提醒'],
  settings: ['设置', 'AI 接口、本地数据与使用说明']
};
function switchView(name) {
  if (!PAGE_META[name]) return;
  state.view = name;
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
  $('pageTitle').textContent = PAGE_META[name][0];
  $('pageDesc').textContent = PAGE_META[name][1];
  $('content').scrollTop = 0;
  if (typeof renderView === 'function') renderView(name);
}

async function loadBase() {
  state.categories = await API.query('SELECT * FROM categories ORDER BY sort_order, id');
  state.settings = await API.getSettings();
  state.appInfo = await API.appInfo();
  state.month = curMonth();
  // 月份选择器：从最早记录或半年前到当前月
  const first = await API.query('SELECT MIN(occurred_at) AS d FROM transactions');
  let start = first.length && first[0].d ? ymOf(first[0].d) : shiftMonth(curMonth(), -5);
  if (start > curMonth()) start = curMonth();
  const opts = [];
  let ym = curMonth();
  for (let i = 0; i < 24 && ym >= start; i++) { opts.push(ym); ym = shiftMonth(ym, -1); }
  $('monthPicker').innerHTML = opts.map(m => `<option value="${m}">${monthLabel(m)}</option>`).join('');
  $('monthPicker').value = state.month;
  const offline = !state.settings.apiKey || state.settings.offlineFirst === '1';
  $('statusDot').classList.toggle('offline', offline);
  $('statusTitle').textContent = offline ? '本地智能解析模式' : 'AI 在线解析已就绪';
  $('statusSub').textContent = offline ? '未配置接口，使用本地分类模型' : (state.settings.model || '已配置');
  $('aiModeTag').textContent = offline ? '本地智能解析' : 'AI 在线解析';
  $('cfgTag').textContent = offline ? '离线模式' : '在线模式';
  $('cfgTag').className = 'tag' + (offline ? ' warn' : '');
}

function initNav() {
  document.querySelectorAll('.nav-item').forEach(b => b.addEventListener('click', () => switchView(b.dataset.view)));
  $('monthPicker').addEventListener('change', (e) => { state.month = e.target.value; if (typeof renderView === 'function') renderView(state.view); });
  $('btnQuickAdd').addEventListener('click', () => switchView('capture'));
}
