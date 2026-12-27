/* 启动层：初始化、首次使用引导与全局异常兜底 */
window.addEventListener('error', (e) => {
  try { toast('界面异常：' + (e.message || '未知错误') + '，请重试或重启应用', 'error'); } catch (_) {}
});

async function boot() {
  try {
    await loadBase();
  } catch (e) {
    document.body.innerHTML = `<div style="padding:40px;font-family:Microsoft YaHei"><h2>启动失败</h2><p>本地数据库无法读取：${esc(e.message)}</p><p>请重新启动应用；若仍失败，可在「用户数据目录」中备份后删除 ledger.sqlite。</p></div>`;
    return;
  }
  initNav();
  initAI();
  initViews();
  switchView('dashboard');
  if (state.settings.onboarding_done !== '1') {
    $('onboarding').hidden = false;
    $('btnOnboardStart').addEventListener('click', async () => {
      await API.setSetting('onboarding_done', '1');
      $('onboarding').hidden = true;
      toast('已备好示例数据，试着记第一笔吧', 'success');
    });
  }
}
document.addEventListener('DOMContentLoaded', boot);
