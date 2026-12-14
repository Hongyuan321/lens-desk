const byId = id => document.getElementById(id);
const symbol = bit => bit ? '×' : '＋';
const percent = n => (100 * n / result.rows.length).toFixed(1) + '%';
let result;
let current = 0;

function flipped(row) {
  const [a, b] = row.scores[0];
  return (a >= 0.5) !== (b >= 0.5);
}

function showSample() {
  const row = result.rows[current];
  byId('pair').replaceChildren();
  row.pair.forEach((pixels, side) => {
    const figure = document.createElement('figure');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 200;
    const ctx = canvas.getContext('2d');
    pixels.forEach((v, i) => {
      const gray = Math.round(v * 255);
      ctx.fillStyle = 'rgb(' + [gray, gray, gray].join(',') + ')';
      ctx.fillRect(i % 10 * 20, Math.floor(i / 10) * 20, 20, 20);
    });
    ctx.strokeStyle = '#3ea7ff';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, 38, 38);
    const caption = document.createElement('figcaption');
    const p = row.scores[0][side];
    caption.textContent = (side ? '换标' : '原图') + ' → ' + symbol(p >= 0.5) + ' · ' + p.toFixed(4);
    figure.append(canvas, caption);
    byId('pair').append(figure);
  });
  byId('scores').innerHTML = '<small>绿色为原图，橙色为换标图。虚线为 0.5，横轴范围 0 到 1。</small>' +
    row.scores.map(([a, b], group) => {
      const label = group ? '对照组' : '实验组';
      return '<div class="row"><b>' + label + '</b><span>' + a.toFixed(5) + ' → ' + b.toFixed(5) +
        '</span><span>差 ' + Math.abs(a - b).toFixed(5) + '</span></div>' +
        '<div class="scoreline" aria-hidden="true"><i style="left:' + a * 100 +
        '%"></i><i style="left:' + b * 100 + '%"></i></div>';
    }).join('');
  const control = row.scores[1].map(p => symbol(p >= 0.5)).join(' → ');
  byId('detail').textContent = '样本 ' + (current + 1) + '　真值 ' + symbol(row.label)
    + '　实验组' + (flipped(row) ? '翻转' : '未翻转') + '　对照组 ' + control;
}

function render() {
  const [a, b] = result.stats;
  const names = ['实验组 · 匹配概率 ' + result.correlation * 100 + '%', '对照组 · 随机角标'];
  byId('bars').innerHTML = result.stats.map((m, i) => {
    const bars = m.correct.map((count, side) =>
      '<div class="row"><span>' + (side ? '换标' : '原图') + '</span><b>' + count + ' / 240　' + percent(count) +
      '</b></div><div class="track"><div class="' + (side ? 'swap' : '') + '" style="width:' + percent(count) + '"></div></div>'
    ).join('');
    return '<div class="group"><strong>' + names[i] + '</strong>　翻转 ' + m.flips + ' 次' + bars + '</div>';
  }).join('');
  byId('finding').textContent = '只动 4 个像素，实验组有 ' + percent(a.flips) +
    ' 的判断改变，对照组为 ' + percent(b.flips) + '。';
  const peak = Math.max(...a.loss, ...b.loss);
  byId('loss').innerHTML = result.stats.map(({loss}, i) => {
    const bars = loss.map((v, j) => '<span title="第 ' + (j + 1) + ' 轮 · ' + v.toFixed(6)
      + '" style="height:' + Math.max(2, 100 * v / peak) + '%"></span>').join('');
    return '<div>' + names[i] + '<div class="steps">' + bars + '</div>第 1 → 12 轮　' +
      loss[0].toFixed(5) + ' → ' + loss.at(-1).toFixed(5) + '</div>';
  }).join('');
  current = Math.max(0, result.rows.findIndex(flipped));
  byId('flip').disabled = !a.flips;
  const stable = Lab.stableScores(result.rows);
  byId('stable').textContent = stable.count
    ? '实验组有 ' + stable.count + ' 张图未翻转。分数的平均绝对变化为 ' +
      stable.mean.toFixed(5) + '，最大变化为 ' + stable.largest.change.toFixed(5) +
      '（样本 ' + (stable.largest.index + 1) + '）。'
    : '实验组全部翻转，没有可比较的未翻转样本。';
  byId('largest').disabled = !stable.count;
  byId('largest').onclick = () => {
    if (!stable.largest) return;
    current = stable.largest.index;
    showSample();
    byId('pair').scrollIntoView({block: 'center'});
  };
  showSample();
  byId('result').hidden = false;
}

function train(event) {
  event?.preventDefault();
  const seed = Number(byId('seed').value);
  const rate = parseInt(byId('rate').value, 10) / 100;
  byId('result').hidden = true;
  byId('status').textContent = '正在本机训练两个网络…';
  const fields = document.querySelectorAll('form select, form button');
  fields.forEach(el => el.disabled = true);
  setTimeout(() => {
    try {
      result = Lab.experiment(seed, rate);
      render();
      byId('status').textContent = '训练完成 · 种子 ' + seed + ' · 每组 12 轮 · 每轮 480 张';
    } catch (error) {
      byId('status').textContent = '训练失败，请刷新重试。' + error.message;
    } finally {
      fields.forEach(el => el.disabled = false);
    }
  }, 30);
}

byId('next').onclick = () => {
  current = (current + 1) % result.rows.length;
  showSample();
};
byId('flip').onclick = () => {
  do { current = (current + 1) % result.rows.length; } while (!flipped(result.rows[current]));
  showSample();
};
byId('save').onclick = () => {
  const header = 'seed,match_probability,id,label,experiment_original,experiment_swapped,control_original,control_swapped';
  const data = result.rows.map((r, i) => [result.seed, result.correlation, i + 1, r.label, ...r.scores.flat()].join(','));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([[header, ...data].join('\r\n')], {type: 'text/csv'}));
  link.download = 'shortcut-' + result.seed + '-' + result.correlation + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
document.querySelector('form').onsubmit = train;
document.querySelector('form').onchange = () => {
  byId('status').textContent = '参数已更改，点击重新训练查看结果。';
  byId('result').hidden = true;
};
train();
