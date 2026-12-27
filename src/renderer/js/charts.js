/* 图表层：纯 SVG 自绘，零外部依赖，离线可用 */
function donutSVG(rows) {
  const total = rows.reduce((a, b) => a + Number(b.total || 0), 0);
  if (!total) return '';
  const cx = 120, cy = 120, r = 84, sw = 26;
  const C = 2 * Math.PI * r;
  let offset = 0;
  const arcs = rows.map(row => {
    const frac = Number(row.total) / total;
    const len = frac * C;
    const s = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${row.color || '#2E6F5E'}" stroke-width="${sw}" stroke-dasharray="${len.toFixed(2)} ${(C - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(row.cat)} ${money(row.total)} 元</title></circle>`;
    offset += len;
    return s;
  }).join('');
  const legend = rows.slice(0, 8).map(r =>
    `<span><i class="legend-dot" style="background:${r.color || '#2E6F5E'}"></i>${esc(r.cat)} ${(Number(r.total) / total * 100).toFixed(0)}%</span>`).join('');
  return `<div style="width:100%">
    <svg viewBox="0 0 240 240" width="220" height="220" role="img" aria-label="支出构成环形图">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#EFEDE6" stroke-width="${sw}"/>
      ${arcs}
      <text x="${cx}" y="${cy - 6}" text-anchor="middle" font-size="12" fill="#7C857F">本月合计</text>
      <text x="${cx}" y="${cy + 20}" text-anchor="middle" font-size="21" font-weight="700" fill="#23302B">¥${money(total)}</text>
    </svg>
    <div class="chart-legend">${legend}</div></div>`;
}

function trendSVG(rows) {
  const max = Math.max(1, ...rows.map(r => Number(r.total || 0)));
  const W = 460, H = 230, left = 44, right = 16, top = 18, bottom = 36;
  const pw = W - left - right, ph = H - top - bottom;
  const bw = pw / Math.max(rows.length, 1);
  let bars = '';
  rows.forEach((r, i) => {
    const v = Number(r.total || 0);
    const h = (v / max) * ph;
    const x = left + i * bw + bw * 0.22, y = top + ph - h, w = bw * 0.56;
    const isCur = r.ym === state.month;
    bars += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(h, 1).toFixed(1)}" rx="5" fill="${isCur ? '#D96B43' : '#2E6F5E'}" opacity="${isCur ? 1 : .82}"><title>${esc(r.ym)} ${money(v)} 元</title></rect>`;
    bars += `<text x="${(x + w / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="10" fill="#7C857F">${v ? Math.round(v) : ''}</text>`;
    bars += `<text x="${(x + w / 2).toFixed(1)}" y="${H - 14}" text-anchor="middle" font-size="10" fill="#7C857F">${Number(r.ym.slice(5))}月</text>`;
  });
  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const y = top + ph - (i / 4) * ph;
    grid += `<line x1="${left}" y1="${y}" x2="${W - right}" y2="${y}" stroke="#EFEDE6" stroke-width="1"/>`;
    grid += `<text x="${left - 8}" y="${y + 4}" text-anchor="end" font-size="9" fill="#A7ADA7">${Math.round(max * i / 4)}</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="230" role="img" aria-label="近6个月支出趋势柱状图">${grid}${bars}</svg>`;
}
