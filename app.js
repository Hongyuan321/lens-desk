'use strict';
const $ = id => document.getElementById(id);
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const {labels, localDate, reviewReasons} = LensDesk;
let db, kits = [], selected = 'CAM-01';
let incomingHandoff = null;
let packageRevision = 0;

function openLedger() {
  return new Promise((resolve,reject) => {
    const request = indexedDB.open('lens-desk-classroom', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('kits', {keyPath:'id'});
      for (const kit of LensDesk.seed()) store.add(kit);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function saveAction(id, version, action) {
  return new Promise((resolve,reject) => {
    const tx = db.transaction('kits','readwrite');
    const store = tx.objectStore('kits');
    const req = store.get(id);
    let reason;
    req.onsuccess = () => {
      try {
        if (!req.result || req.result.events.length !== version) throw Error('记录已被更新，请查看最新状态后再提交');
        store.put(LensDesk.change(req.result,action));
      } catch (error) { reason = error; tx.abort(); }
    };
    tx.oncomplete = resolve;
    tx.onabort = () => reject(reason || tx.error || Error('保存中断'));
  });
}
function readLedger() {
  return new Promise((resolve,reject) => {
    const req = db.transaction('kits').objectStore('kits').getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function refresh() {
  kits = await readLedger();
  draw();
  drawHandoffComparison(HandoffQueue.list(kits));
}
function badge(k) { return '<span class="badge '+k.state+'">'+labels[k.state]+'</span>'; }
function dueInfo(k) {
  if (!k.loan) return '按清单齐套，可登记借出';
  const overdue = k.state === 'out' && k.loan.due < localDate(new Date());
  return escapeHtml(k.loan.borrower) + ' · 应还 ' + escapeHtml(k.loan.due) + (overdue ? ' · 已逾期' : '');
}
function field(label,name,attrs='') {
  return '<label>'+label+'<input required name="'+name+'" '+attrs+'></label>';
}
function form(k) {
  const lend = k.state === 'ready', review = k.state === 'review';
  const title = lend ? '借出登记' : review ? '缺件复核' : '归还清点';
  let fields = field('经办人','actor','maxlength="80" placeholder="姓名或值班代号"');
  if (lend) {
    fields += field('借用团队','borrower','maxlength="80" placeholder="如：校报摄影组"')+
      field('应还日期','due','type="date" min="'+localDate(new Date())+'"');
  } else {
    fields += k.parts.map((p,i) => field(escapeHtml(p.name)+'（应有 '+p.qty+'）','count'+i,
      'type="number" step="1" min="'+(k.received?.[i] ?? 0)+'" max="'+p.qty+'" '+(review?'value="'+k.received[i]+'"':'placeholder="实收数量"'))).join('');
    if (review) fields += field('复核依据','note','maxlength="80" placeholder="如：已在收纳袋中找回并复点"');
  }
  return '<form class="actionbox" id="action"><h3>'+title+'</h3>'+
    (review?'<p class="notice">填写累计实收数。所有配件点齐后，套装才会恢复可借。</p>':'')+
    '<div class="fields">'+fields+'</div><button class="primary" type="submit">保存'+title+'</button></form>';
}
function draftPanel() {
  return '<section class="draftbox" aria-label="交接建议"><div class="row"><h3>交接建议</h3>' +
    '<button type="button" id="generate-draft">生成交接建议</button></div>' +
    '<p class="meta" id="draft-status" role="status">基于已登记的缺件和处置规程。可随本次复核记录采纳结果。</p>' +
    '<div id="draft-body"></div></section>';
}
function draftReason(draft) {
  return draft.mode !== 'model' && typeof draft.reason === 'string' &&
    Object.hasOwn(reviewReasons, draft.reason) ? reviewReasons[draft.reason] : '';
}
function bindDraft(k, form) {
  const button = $('generate-draft');
  const body = $('draft-body');
  const status = $('draft-status');
  let draft;
  button.addEventListener('click', async () => {
    draft = undefined;
    body.replaceChildren();
    status.textContent = '正在整理缺件和规程…';
    button.disabled = true;
    const snapshot = ReviewAgent.evidence(k);
    const sources = ReviewAgent.retrieve(snapshot);
    const localModelPage = location.hostname === '127.0.0.1' && location.port === '4173';
    try {
      if (localModelPage) {
        const response = await fetch('api/review', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(snapshot), signal: AbortSignal.timeout(30000)
        });
        if (!response.ok) throw Error('接口不可用');
        const result = await response.json();
        draft = { ...result, ...ReviewAgent.validateDraft(result, sources) };
      }
    } catch { draft = undefined; }
    draft ||= {
      handoff: ReviewAgent.ruleDraft(snapshot, sources), citations: sources.map(source => source.id), mode: 'rules',
      reason: localModelPage ? 'api_unavailable' : 'static_demo'
    };
    const label = draft.mode === 'model' ? `本地模型 · ${draft.model}` : '规则建议';
    status.textContent = [label, draftReason(draft)].filter(Boolean).join(' · ');
    const citations = sources.filter(source => draft.citations.includes(source.id));
    body.innerHTML = '<p>' + escapeHtml(draft.handoff) + '</p><ul>' + citations.map(source =>
      '<li><b>' + source.id + '</b> ' + escapeHtml(source.text) + '</li>').join('') +
      '</ul><fieldset class="draft-decisions"><legend>建议处置</legend>' +
      '<label class="draft-choice"><input type="radio" name="draft-decision" value="skip" checked> 本次不留档</label>' +
      '<label class="draft-choice"><input type="radio" name="draft-decision" value="accept"> 采纳并留档</label>' +
      '<label class="draft-choice"><input type="radio" name="draft-decision" value="reject"> 不采纳并留档</label>' +
      '<label id="draft-reason-label" hidden>不采纳原因<textarea id="draft-reason" form="action" maxlength="80" rows="2" disabled required></textarea></label></fieldset>';
    body.querySelector('fieldset').addEventListener('change', event => {
      if (event.target.name !== 'draft-decision') return;
      const rejecting = event.target.value === 'reject';
      $('draft-reason-label').hidden = !rejecting;
      $('draft-reason').disabled = !rejecting;
    });
    $('draft-reason').addEventListener('input', event => {
      const reason = event.target;
      reason.setCustomValidity(reason.value.trim() ? '' : '请填写不采纳原因');
    });
    button.disabled = false;
  });
  return () => {
    const decision = body.querySelector('input[name="draft-decision"]:checked')?.value;
    if (!form.isConnected || !draft || !decision || decision === 'skip') return undefined;
    return { ...draft, decision, decisionNote: decision === 'reject' ? $('draft-reason').value : undefined };
  };
}
function draftRecord(draft) {
  const label = { accept: '已采纳建议', reject: '未采纳建议' }[draft.decision] || '已核对建议';
  const reason = draftReason(draft);
  return '<p class="draft-record"><b>' + label + ' · ' + escapeHtml(draft.model || '规则') + '</b> ' + escapeHtml(draft.handoff) +
    (draft.decisionNote ? ' <small>不采纳原因 ' + escapeHtml(draft.decisionNote) + '</small>' : '') +
    (reason ? ' <small>生成来源 · ' + escapeHtml(reason) + '</small>' : '') +
    ' <small>规程 ' + escapeHtml(draft.citations.join('、')) + (draft.requestId ? ' · 请求 ' + escapeHtml(draft.requestId) : '') + '</small></p>';
}
function detail(k) {
  const parts = k.parts.map((p,i) => '<li class="row"><span>'+escapeHtml(p.name)+'</span><span>'+
    (k.received ? '实收 '+k.received[i]+' / 应有 '+p.qty : '× '+p.qty)+'</span></li>').join('');
  const events = [...k.events].reverse().map(e => '<li><strong>'+escapeHtml(e.title)+'</strong><small>'+
    escapeHtml(new Date(e.time).toLocaleString('zh-CN',{hour12:false}))+' · '+escapeHtml(e.actor)+'</small><p>'+escapeHtml(e.detail)+'</p>'+
    (e.draft ? draftRecord(e.draft) : '')+'</li>').join('');
  return '<div class="row"><div><div class="code">'+k.id+' / '+escapeHtml(k.category)+'</div><h2>'+escapeHtml(k.name)+
    '</h2></div>'+badge(k)+'</div><p class="meta">'+dueInfo(k)+'</p><h3>套装清单</h3><ul class="parts">'+parts+
    '</ul>'+(k.state === 'review' ? draftPanel() : '')+form(k)+'<h3>交接记录</h3><ol class="events">'+events+'</ol>';
}
function drawHandoff() {
  const items = HandoffQueue.list(kits);
  $('handoff-count').textContent = `${items.length} 项待处理`;
  $('handoff-list').innerHTML = items.length ? items.map(item =>
    `<li><button type="button" data-handoff="${escapeHtml(item.id)}" class="handoff-item">
      <span class="handoff-tag ${item.key}">${item.label}</span>
      <strong>${escapeHtml(item.name)}</strong>
      <span class="meta">${escapeHtml(item.detail)} · ${item.action}</span>
      </button></li>`).join('') : '<li class="empty">当前没有到期或待复核的器材。</li>';
}

function drawHandoffComparison(localItems) {
  const panel = $('handoff-comparison');
  panel.hidden = !incomingHandoff;
  if (!incomingHandoff) return;
  const rows = HandoffQueue.compare(incomingHandoff, localItems);
  const labels = { same: '一致', changed: '有差异', incoming: '仅交接包有', local: '仅本机有' };
  const same = rows.filter(row => row.status === 'same').length;
  $('handoff-package-time').textContent = '交接包生成于 ' +
    new Date(incomingHandoff.generatedAt).toLocaleString('zh-CN', { hour12: false });
  $('handoff-comparison-summary').textContent = rows.length ?
    `${same} 项一致，${rows.length - same} 项需人工核对。此处仅比较待办。` : '两边当前均无待办。';
  $('handoff-comparison-rows').innerHTML = rows.map(({ incoming, current, status }) => {
    const kit = incoming || current;
    const show = item => item ? escapeHtml(item.label + ' · ' + item.detail) : '无对应待办';
    return `<li class="handoff-compare-row">
      <div class="row"><strong>${escapeHtml(kit.id + ' · ' + kit.name)}</strong><span class="handoff-tag ${status}">${labels[status]}</span></div>
      <dl><div><dt>交接包</dt><dd>${show(incoming)}</dd></div><div><dt>本机台账</dt><dd>${show(current)}</dd></div></dl>
    </li>`;
  }).join('');
}

async function downloadHandoff(format) {
  const structured = format === 'snapshot';
  const button = $(structured ? 'export-handoff-package' : 'download-handoff');
  const status = $('handoff-export-status');
  button.disabled = true;
  try {
    const savedKits = await readLedger();
    const now = new Date();
    const items = HandoffQueue.list(savedKits, now);
    const file = structured ?
      new Blob([HandoffQueue.toSnapshot(items, now)], { type: 'application/json;charset=utf-8' }) :
      new Blob([HandoffQueue.toText(items, now)], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = structured ? `映务台-核对包-${localDate(now)}.json` : `映务台-换班交接-${localDate(now)}.txt`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = `已生成${structured ? '核对包' : '交接清单'}，含 ${items.length} 项待办。`;
  } catch {
    status.textContent = '无法生成交接清单，请刷新台账后重试。';
  } finally {
    button.disabled = false;
  }
}

async function importHandoff(file) {
  if (!file) return;
  const revision = ++packageRevision;
  const status = $('handoff-import-status');
  try {
    if (file.size > HandoffQueue.snapshotLimit) throw Error('核对包不能超过 16 KB。');
    const snapshot = HandoffQueue.fromSnapshot(await file.text());
    const current = HandoffQueue.list(await readLedger());
    if (revision !== packageRevision) return;
    incomingHandoff = snapshot;
    drawHandoffComparison(current);
    status.textContent = '核对包已打开。本机台账保持原有记录。';
  } catch (error) {
    if (revision === packageRevision) status.textContent = '打开失败 · ' + error.message;
  }
}
function draw() {
  drawHandoff();
  $('metrics').innerHTML = Object.entries(labels).map(([state,label]) => '<div class="metric '+state+'"><div class="statsline"><span>'+
    label+'</span><b>'+kits.filter(k=>k.state===state).length+'</b></div></div>').join('');
  const visible = kits.filter(k => !$('filter').value || k.state === $('filter').value);
  const k = visible.find(item=>item.id===selected) || visible[0];
  selected = k?.id;
  $('list').innerHTML = visible.map(item => '<button type="button" class="card" data-kit="'+item.id+'" aria-pressed="'+
    (item.id===selected)+'"><span class="row"><span class="code">'+item.id+'</span>'+badge(item)+'</span><strong>'+
    escapeHtml(item.name)+'</strong><br><small>'+dueInfo(item)+'</small></button>').join('') || '<p class="empty">当前状态下没有套装。</p>';
  $('detail').innerHTML = k ? detail(k) : '<p class="empty">选择其他状态查看器材。</p>';
  if (!k) return;
  const actionForm = $('action');
  const getDraft = k.state === 'review' ? bindDraft(k, actionForm) : () => undefined;
  actionForm.addEventListener('submit', async event => {
    event.preventDefault();
    const f = event.currentTarget, values = new FormData(f);
    const action = Object.fromEntries(values);
    action.type = {ready:'lend',out:'receive',review:'review'}[k.state];
    if (k.state !== 'ready') action.counts = k.parts.map((_,i) => Number(values.get('count'+i)));
    action.draft = getDraft();
    f.querySelector('button').disabled = true;
    try {
      await saveAction(k.id,k.events.length,action);
      $('message').textContent = k.id+' 交接记录已保存。';
    } catch(error) { $('message').textContent = error.message; }
    finally {
      f.querySelector('button').disabled = false;
      await refresh().catch(error => { $('message').textContent = '重新读取失败：'+error.message; });
    }
  });
}
$('filter').addEventListener('change',draw);
$('download-handoff').addEventListener('click', () => downloadHandoff('text'));
$('export-handoff-package').addEventListener('click', () => downloadHandoff('snapshot'));
$('open-handoff-package').addEventListener('click', () => $('handoff-package-file').click());
$('handoff-package-file').addEventListener('change', event => {
  const file = event.target.files[0];
  event.target.value = '';
  importHandoff(file);
});
$('recheck-handoff-package').addEventListener('click', async () => {
  const revision = packageRevision;
  try {
    const current = HandoffQueue.list(await readLedger());
    if (revision === packageRevision && incomingHandoff) {
      drawHandoffComparison(current);
      $('handoff-import-status').textContent = '已重新核对本机待办。';
    }
  } catch {
    if (revision === packageRevision) $('handoff-import-status').textContent = '无法重新读取本机台账。';
  }
});
$('close-handoff-package').addEventListener('click', () => {
  packageRevision++;
  incomingHandoff = null;
  $('handoff-import-status').textContent = '';
  drawHandoffComparison([]);
  $('open-handoff-package').focus();
});
$('handoff-list').addEventListener('click', event => {
  const item = event.target.closest('[data-handoff]');
  if (!item) return;
  selected = item.dataset.handoff;
  $('filter').value = '';
  $('message').textContent = '';
  draw();
  $('detail').focus();
});
$('list').addEventListener('click',event => {
  const item = event.target.closest('[data-kit]');
  if (item) { selected=item.dataset.kit; $('message').textContent=''; draw(); }
});
(async () => {
  try {
    db = await openLedger();
    await refresh();
    for (const id of ['download-handoff', 'export-handoff-package', 'open-handoff-package']) $(id).disabled = false;
  }
  catch(error) { $('message').textContent = '无法打开本地台账，请允许浏览器保存站点数据，或按 README 使用本地服务打开。'; }
})();
