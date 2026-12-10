'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const cutoff = $('macro-cutoff');
  const month = $('macro-month');
  const threshold = $('macro-threshold');
  const status = $('macro-status');
  const signed = new Intl.NumberFormat('zh-CN', { signDisplay: 'exceptZero' });
  let sample, dataset, active;
  let revision = 0;

  function sourceLink(version) {
    const link = document.createElement('a');
    link.className = 'text-link';
    link.href = version.url;
    link.textContent = version.id;
    return link;
  }

  function describe(row) {
    if (!row.asOf) return '当时尚未发布';
    if (row.passedAsOf === row.passedLatest) return row.passedAsOf ? '均达标' : '均未达标';
    return row.passedAsOf ? '达标 → 未达标' : '未达标 → 达标';
  }

  function render() {
    if (!dataset) return;
    if (!threshold.validity.valid) {
      active = null;
      $('macro-export').disabled = true;
      $('macro-table').hidden = true;
      $('macro-versions').replaceChildren();
      status.textContent = '请填写范围内的整数门槛。';
      return;
    }
    active = PayrollClock.report(dataset, { cutoff: cutoff.value, threshold: threshold.valueAsNumber });
    $('macro-table').hidden = false;
    $('macro-export').disabled = false;
    const rows = $('macro-rows');
    rows.replaceChildren();
    for (const record of active.rows) {
      const row = rows.insertRow();
      row.insertCell().textContent = record.month;
      for (const version of [record.asOf, record.latest]) {
        const cell = row.insertCell();
        if (version) cell.append(signed.format(version.value), ' · ', sourceLink(version));
        else cell.textContent = '待发布';
      }
      const result = row.insertCell();
      result.textContent = describe(record);
      if (record.asOf && record.passedAsOf !== record.passedLatest) result.className = 'macro-emphasis';
    }
    const picked = active.rows.find(row => row.month === month.value);
    $('macro-versions').replaceChildren(...picked.versions.map(version => {
      const item = document.createElement('li');
      const visibility = version.publishedAt <= active.cutoff ? '当时已发布' : '之后发布';
      item.append(`${version.publishedAt.replace('T', ' ')} · ${signed.format(version.value)} · ${visibility} · `, sourceLink(version));
      return item;
    }));
    status.textContent = `${active.changed} 个当时已有数据的月份因后续修订改变门槛判断。`;
  }

  function use(data) {
    const { releases, histories } = PayrollClock.compile(data);
    const newCutoffs = releases.flatMap(item => {
      const before = new Date(Date.parse(item.publishedAt) - 1).toISOString();
      return [new Option(`${item.publishedAt.slice(0, 10)} 发布前 1 毫秒`, before),
        new Option(`${item.publishedAt.replace('T', ' ')} 发布时`, item.publishedAt)];
    });
    cutoff.replaceChildren(...newCutoffs);
    cutoff.value = (releases.at(-2) ?? releases[0]).publishedAt;
    month.replaceChildren(...Array.from(histories.keys(), key => new Option(key, key)));
    month.value = (releases.at(-3) ?? releases[0]).month;
    dataset = data;
    cutoff.disabled = month.disabled = false;
    $('macro-reset').hidden = !sample || data === sample;
    $('macro-source').textContent = `${data === sample ? '仓库' : '导入'}快照截至 ${releases.at(-1).publishedAt.slice(0, 10)} 公告，共 ${releases.length} 期。`;
    render();
  }

  cutoff.addEventListener('change', render);
  month.addEventListener('change', render);
  threshold.addEventListener('input', render);
  $('macro-import').addEventListener('click', () => $('macro-file').click());
  $('macro-file').addEventListener('change', async event => {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    const request = ++revision;
    try {
      if (file.size > 512 * 1024) throw Error('文件超过 512 KB。');
      const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
      if (request === revision) use(data);
    } catch (error) {
      if (request === revision) status.textContent = '打开失败 · ' + error.message;
    }
  });
  $('macro-reset').addEventListener('click', () => { revision++; use(sample); });
  $('macro-export').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(active, null, 2) + '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `bls-replay-${active.cutoff.slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  fetch('bls-payrolls.json').then(response => {
    if (!response.ok) throw Error('无法读取仓库快照。');
    return response.json();
  }).then(data => {
    sample = data;
    if (!dataset) use(data);
    else $('macro-reset').hidden = dataset === data;
  }).catch(() => {
    if (!dataset) $('macro-source').textContent = '仓库快照加载失败。可以打开本机快照 JSON。';
  });
})();
