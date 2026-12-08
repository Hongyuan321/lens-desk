'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const { ids, tags, checkOrder } = MusicPlan;
  const storage = 'lens-desk:music-ai:v1';
  const local = location.origin === 'http://127.0.0.1:4177';
  const names = order => order.map(id => ids.get(id).name).join(' → ');
  const intentText = intent => Object.keys(tags).map(key => tags[key][intent[key]]).join(' · ');
  const time = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  let data = { order: ['still', 'pages', 'work', 'sun'], locks: {}, events: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(storage));
    if (saved && Array.isArray(saved.events)) {
      const locks = MusicPlan.normalizeFixed(saved.locks);
      data = { order: checkOrder(saved.order, locks), locks,
        events: saved.events.filter(event => event && typeof event.kind === 'string' &&
          typeof event.at === 'string' && Array.isArray(event.before) && Array.isArray(event.after) &&
          [...event.before, ...event.after].every(id => ids.has(id))).slice(0, 50) };
    }
  } catch { /* Discard an invalid or unavailable local record. */ }

  let proposal = null;
  let selection = null;
  let context, master, analyser, current = null, timer;
  let index = -1;
  let generation = 0;
  let loading = false;
  const sources = new Set();
  const draw = $('spectrum').getContext('2d');
  const bands = new Uint8Array(256);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  $('mode').textContent = local ? '本地模型入口' : '浏览器规则试听';

  function item(tag, content, className) {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = content;
    if (className) node.className = className;
    return node;
  }

  for (const [field, labels] of Object.entries(tags)) {
    for (const [value, label] of Object.entries(labels)) $(field).add(new Option(label, value));
  }

  function announce(message = '') {
    $('feedback').textContent = message;
  }

  function fixed() {
    const result = { ...data.locks };
    for (let position = 0; position <= index; position++) result[position] = data.order[position];
    return result;
  }

  function record(kind, before, after, details) {
    data.events.unshift({ kind, at: new Date().toISOString(), before: [...before], after: [...after], ...details });
    data.events.length = Math.min(data.events.length, 50);
    try {
      localStorage.setItem(storage, JSON.stringify(data));
    } catch {
      announce('浏览器存储不可用，请先导出本次记录。');
    }
    showEvents();
  }

  function showEvents() {
    $('export').disabled = !data.events.length;
    $('events').replaceChildren(...data.events.map(event => {
      const section = item('article', undefined, 'event');
      section.append(item('strong', event.kind), item('small', new Date(event.at).toLocaleString('zh-CN')));
      if (event.reason) section.append(item('p', event.reason));
      if (event.details) section.append(item('p', event.details));
      section.append(item('small', '原队列 · ' + names(event.before)), item('small', '新队列 · ' + names(event.after)));
      return section;
    }));
    if (!data.events.length) $('events').append(item('p', '生成编排或修改队列后，记录会出现在这里。', 'helper'));
  }

  function edit(kind, next, locks, details, sourceRequestId) {
    const reason = MusicPlan.reasonText($('reason').value);
    const before = data.order;
    const beforeLocks = { ...data.locks };
    data.order = [...next];
    data.locks = { ...locks };
    $('reason').value = '';
    announce('已保存' + kind + '。');
    record(kind, before, next, { reason, details, sourceRequestId, beforeLocks, afterLocks: locks });
    showQueue();
    showOptions();
    showDeck();
  }

  function manually(action) {
    return () => {
      try { action(); }
      catch (error) { announce(error.message); $('reason').focus(); }
    };
  }

  function button(label, disabled, handler, title = label) {
    const node = item('button', label);
    node.type = 'button';
    node.disabled = disabled;
    node.setAttribute('aria-label', title);
    node.addEventListener('click', handler);
    return node;
  }

  function showQueue() {
    const pinned = fixed();
    $('queue').replaceChildren(...data.order.map((id, position) => {
      const track = ids.get(id);
      const row = item('li', undefined, 'track');
      row.dataset.active = position === index;
      const name = item('div', undefined, 'track-name');
      name.append(item('strong', track.name),
        item('small', `${track.bpm} BPM · ${tags.texture[track.texture]} · 能量 ${track.energy}/5`));
      row.append(item('span', String(position + 1).padStart(2, '0'), 'numeral'), name);
      for (const [direction, text] of [[-1, '上移'], [1, '下移']]) {
        const next = position + direction;
        row.append(button(text, next < 0 || next > 3 || Boolean(pinned[position] || pinned[next]), manually(() => {
          const changed = [...data.order];
          [changed[position], changed[next]] = [changed[next], changed[position]];
          edit('移动曲目', checkOrder(changed, fixed()), data.locks, track.name + ' ' + text);
        }), text + track.name));
      }
      const locked = Boolean(data.locks[position]);
      const lock = button(locked ? '已锁定' : '锁定', false, manually(() => {
        const nextLocks = { ...data.locks };
        if (locked) delete nextLocks[position];
        else nextLocks[position] = id;
        edit(locked ? '解锁曲目' : '锁定曲目', data.order, nextLocks, track.name);
      }), (locked ? '解锁' : '锁定') + track.name);
      lock.setAttribute('aria-pressed', String(locked));
      row.append(lock);
      return row;
    }));
  }

  function showOptions() {
    $('options').replaceChildren();
    $('apply').disabled = true;
    if (!proposal) return;
    for (const option of proposal.options) {
      const row = item('label', undefined, 'option');
      const input = item('input');
      input.type = 'radio';
      input.name = 'candidate';
      input.checked = option.id === selection;
      try { checkOrder(option.order, fixed()); }
      catch { input.disabled = true; }
      input.addEventListener('change', () => { selection = option.id; $('apply').disabled = false; });
      if (input.checked && !input.disabled) $('apply').disabled = false;
      const text = item('span');
      text.append(item('strong', option.label + (option.id === proposal.choice ? ' · 推荐' : '')),
        item('small', names(option.order)),
        item('small', `相邻节拍差合计 ${option.tempoCost} BPM · 能量偏差 ${option.energyCost} · 情绪匹配 ${option.moodMatches}/4`));
      if (input.disabled) text.append(item('small', '队列已前进或锁定已变更，请重新生成。'));
      row.append(input, text);
      $('options').append(row);
    }
  }

  $('generate').addEventListener('click', async () => {
    const focusButton = $('generate');
    try {
      const brief = MusicPlan.briefText($('brief').value);
      const constraints = fixed();
      focusButton.disabled = true;
      focusButton.textContent = '编排中…';
      announce();
      let result;
      if (local) {
        try {
          const response = await fetch('/api/plan', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ brief, fixed: constraints }), signal: AbortSignal.timeout(26000)
          });
          if (!response.ok) throw Error('请求未完成');
          result = await response.json();
        } catch {
          result = { ...MusicPlan.briefPlan(brief, constraints), fallback: '本地服务暂时不可用' };
        }
      } else {
        result = MusicPlan.briefPlan(brief, constraints);
      }
      checkOrder(result.order, constraints);
      proposal = { ...result, brief, constraints, requestId: result.requestId || crypto.randomUUID?.() || String(Date.now()) };
      selection = result.choice;
      const source = result.mode === 'model' ? `本地模型 ${result.model} · ${result.steps.length} 个阶段 · ${(result.elapsedMs / 1000).toFixed(1)} 秒` : '本地规则';
      const summary = intentText(result.intent);
      $('mode').textContent = result.mode === 'model' ? '本地模型已参与' : '规则编排';
      const cues = result.mode === 'model' && result.steps[0].cues?.map(cue => cue.phrase).join('、');
      $('interpretation').textContent = [source, summary, cues && '原话线索 ' + cues, result.fallback].filter(Boolean).join(' · ');
      for (const key of Object.keys(tags)) $(key).value = result.intent[key];
      $('correction').hidden = false;
      record(result.mode === 'model' ? '模型建议' : '规则建议', data.order, result.order,
        { details: brief + ' · ' + source + ' · ' + summary, proposal });
      showOptions();
    } catch (error) {
      announce(error.message);
    } finally {
      focusButton.textContent = '生成编排';
      focusButton.disabled = false;
    }
  });

  $('correct').addEventListener('click', manually(() => {
    const reason = MusicPlan.reasonText($('reason').value);
    const intent = MusicPlan.validateIntent(Object.fromEntries(Object.keys(tags).map(key => [key, $(key).value])));
    const before = proposal;
    if (intentText(before.intent) === intentText(intent)) {
      announce('请选择要纠正的情绪、走势或音色。');
      return;
    }
    const constraints = fixed();
    const options = MusicPlan.candidates(intent, constraints);
    const { id: choice, order } = options[0];
    proposal = {
      mode: 'human', brief: before.brief, intent, options, order, choice, constraints,
      requestId: crypto.randomUUID?.() || String(Date.now())
    };
    selection = choice;
    $('reason').value = '';
    $('mode').textContent = '人工纠正';
    $('interpretation').textContent = '按人工意图重新排序 · ' + intentText(intent);
    record('纠正意图', data.order, data.order, {
      reason, details: intentText(before.intent) + ' → ' + intentText(intent),
      previousRequestId: before.requestId, proposal
    });
    showOptions();
    announce('已记录理解纠正，可以选择并应用新的候选方案。');
  }));

  $('apply').addEventListener('click', manually(() => {
    const option = proposal.options.find(entry => entry.id === selection);
    const order = checkOrder(option.order, fixed());
    if (order.every((id, position) => id === data.order[position])) {
      announce('所选方案与当前队列一致。');
      return;
    }
    edit('应用方案', order, data.locks, option.label + (selection === proposal.choice ? ' · 接受推荐' : ' · 改选候选'), proposal.requestId);
  }));

  $('export').addEventListener('click', () => {
    const file = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), ...data }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = item('a');
    link.href = url;
    link.download = '听序-编排记录.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  function showDeck() {
    const track = ids.get(data.order[Math.max(index, 0)]);
    $('cover').dataset.texture = track.texture;
    $('now').textContent = track.name;
    $('now-meta').textContent = `${track.bpm} BPM · ${tags.texture[track.texture]} · 能量 ${track.energy}/5`;
    $('state').textContent = loading ? '准备音频…' : current ? `正在播放 · ${index + 1} / 4` : '待播放';
    $('play').disabled = index >= 0;
    $('skip').disabled = loading || !current || index >= 3;
    $('stop').disabled = index < 0;
  }

  function fade(clip, seconds) {
    if (!clip) return;
    const now = context.currentTime;
    const level = clip.gain.gain;
    if (typeof level.cancelAndHoldAtTime === 'function') level.cancelAndHoldAtTime(now);
    else {
      const currentLevel = level.value;
      level.cancelScheduledValues(now);
      level.setValueAtTime(currentLevel, now);
    }
    level.linearRampToValueAtTime(0, now + seconds);
    clip.node.stop(now + seconds);
  }

  async function play(position) {
    clearTimeout(timer);
    const revision = ++generation;
    index = position;
    loading = true;
    showDeck();
    showQueue();
    showOptions();
    try {
      const buffer = await MusicAudio.buffer(ids.get(data.order[position]));
      if (revision !== generation) return;
      fade(current, .48);
      const node = context.createBufferSource();
      const gain = context.createGain();
      node.buffer = buffer;
      node.connect(gain).connect(master);
      const started = context.currentTime;
      gain.gain.setValueAtTime(0, started);
      gain.gain.linearRampToValueAtTime(1, started + .48);
      gain.gain.setValueAtTime(1, started + buffer.duration - .4);
      gain.gain.linearRampToValueAtTime(0, started + buffer.duration);
      const clip = { node, gain, started, duration: buffer.duration };
      sources.add(clip);
      current = clip;
      loading = false;
      node.onended = () => {
        sources.delete(clip);
        if (revision !== generation) return;
        if (position < 3) play(position + 1);
        else { stop(); announce('本轮队列已播完。'); }
      };
      node.start();
      if (position < 3) {
        MusicAudio.buffer(ids.get(data.order[position + 1])).catch(() => {});
        timer = setTimeout(() => {
          if (revision === generation && context.currentTime - started >= buffer.duration - .65) play(position + 1);
        }, (buffer.duration - .52) * 1000);
      }
      showDeck();
    } catch {
      if (revision === generation) { stop(); announce('无法准备音频，请更新浏览器后重试。'); }
    }
  }

  function stop() {
    ++generation;
    clearTimeout(timer);
    sources.forEach(clip => fade(clip, .12));
    current = null;
    loading = false;
    index = -1;
    showDeck();
    showQueue();
    showOptions();
  }

  $('play').addEventListener('click', async () => {
    try {
      if (!context) {
        context = new AudioContext();
        master = context.createGain();
        analyser = context.createAnalyser();
        analyser.fftSize = 512;
        master.gain.value = Number($('volume').value) / 100;
        master.connect(analyser).connect(context.destination);
      }
      await context.resume();
      if (index < 0) play(0);
    } catch { announce('浏览器未能启动音频。'); }
  });
  $('skip').addEventListener('click', () => play(index + 1));
  $('stop').addEventListener('click', stop);
  $('volume').addEventListener('input', event => {
    if (master) master.gain.setTargetAtTime(Number(event.target.value) / 100, context.currentTime, .03);
  });

  function paint() {
    const width = $('spectrum').width;
    const height = $('spectrum').height;
    draw.clearRect(0, 0, width, height);
    if (analyser && current && !reduceMotion) analyser.getByteFrequencyData(bands);
    else bands.fill(0);
    for (let column = 0; column < 43; column++) {
      const bin = Math.floor(column * column / 16);
      const base = 12 + 25 * (1 + Math.sin(column / 4));
      const amplitude = base + (bands[bin] / 255) * 123;
      draw.fillStyle = column % 5 === 0 ? '#e1edb9' : '#dbe7bb84';
      draw.fillRect(30 + column * 14.5, (height - amplitude) / 2, 5, amplitude);
    }
    const elapsed = current ? Math.max(0, Math.min(current.duration, context.currentTime - current.started)) : 0;
    $('progress').max = current?.duration || 1;
    $('progress').value = elapsed;
    $('elapsed').textContent = time(elapsed);
    $('duration').textContent = time(current?.duration || 0);
    requestAnimationFrame(paint);
  }

  showQueue();
  showDeck();
  showEvents();
  requestAnimationFrame(paint);
})();
