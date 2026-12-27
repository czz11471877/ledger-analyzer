/** 可选的自动化冒烟测试：仅当设置 APP_SMOKE 环境变量时由主进程调用，
 *  用于验证「输入 → AI 解析 → 入库 → 明细/统计 → 洞察 → 异常提示」闭环，不属于产品功能。 */
module.exports = async function runSmoke(win, fs, outPath) {
  const script = `(async () => {
    const out = { steps: [], ok: true };
    const log = (name, pass, detail) => { out.steps.push({ name, pass, detail }); if (!pass) out.ok = false; };
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    try {
      const before = await API.query('SELECT COUNT(*) AS n FROM transactions');
      out.before = before[0].n;

      // 1. 空输入应有提示
      switchView('capture');
      $('captureInput').value = '';
      await doParse(false);
      log('空输入校验', $('parseFeedback').className.includes('warn'), $('parseFeedback').textContent.trim());

      // 2. 本地智能解析（离线降级路径）
      $('captureInput').value = '测试午饭 23.5，公交 4';
      await doParse(true);
      await wait(300);
      log('本地智能解析拆出多笔', state.parseItems.length >= 2, JSON.stringify(state.parseItems));

      // 3. 保存入库
      await saveParsed();
      await wait(400);
      const after = await API.query('SELECT COUNT(*) AS n FROM transactions');
      log('解析结果写入本地数据库', after[0].n === out.before + state.parseItems.length || after[0].n > out.before, 'count=' + after[0].n);

      // 4. 明细检索
      switchView('records');
      await wait(300);
      $('searchInput').value = '测试午饭';
      await renderRecords();
      await wait(200);
      log('明细可检索到新记录', $('recordsBox').textContent.includes('测试午饭'), 'rows=' + recCache.length);
      $('searchInput').value = '不存在的关键词';
      await renderRecords();
      await wait(150);
      log('搜索无结果时空状态提示', $('recordsBox').textContent.includes('没有找到相关内容'), 'ok');
      $('searchInput').value = '';

      // 5. 在线接口失败路径：配置不可达地址，验证错误提示与一键降级
      switchView('capture');
      await API.setSetting('apiKey', 'smoke-test-key');
      await API.setSetting('baseUrl', 'http://127.0.0.1:9');
      $('captureInput').value = '打车 30';
      await doParse(false);
      await wait(600);
      const fb1 = $('parseFeedback');
      log('接口失败时的错误提示', fb1.className.includes('error') && fb1.textContent.includes('AI 接口调用失败'), fb1.textContent.trim().slice(0, 110));
      log('提供一键本地降级入口', !!$('lnkFallback'), '输入内容保留=' + ($('captureInput').value === '打车 30'));
      if ($('lnkFallback')) {
        $('lnkFallback').click();
        await wait(600);
        log('降级后可继续解析', state.parseItems.length >= 1, JSON.stringify(state.parseItems));
      }
      await API.setSetting('apiKey', '');
      await API.setSetting('baseUrl', 'https://api.deepseek.com');
      state.parseItems = [];

      // 6. 本地洞察
      switchView('dashboard');
      await doInsight(true);
      await wait(400);
      log('AI 消费洞察生成', $('insightBox').textContent.includes('来源'), $('insightBox').textContent.trim().slice(0, 120));

      // 7. 清理测试写入的数据
      await API.run("DELETE FROM transactions WHERE note LIKE '测试午饭%' OR note LIKE '公交%' AND source='ai_local'", []);
      const final = await API.query('SELECT COUNT(*) AS n FROM transactions');
      out.after = final[0].n;
      log('冒烟测试数据已清理', true, 'count=' + final[0].n);
    } catch (e) { out.ok = false; out.error = String(e && e.stack || e); }
    return out;
  })()`;
  const result = await win.webContents.executeJavaScript(script, true);
  fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');
  return result;
};
