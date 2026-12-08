'use strict';
const MusicPlan = (() => {
  const tracks = [
    { id:'still', name:'微光窗台', bpm:66, energy:1, texture:'ambient', mood:'dream', root:57, chords:[0,5,3,7], motif:[0,7,10,12,7,3] },
    { id:'pages', name:'翻页之后', bpm:74, energy:2, texture:'keys', mood:'focus', root:60, chords:[0,9,5,7], motif:[0,4,7,9,12,7] },
    { id:'dawn', name:'慢一点的早晨', bpm:82, energy:2, texture:'keys', mood:'warm', root:62, chords:[0,5,9,7], motif:[0,7,9,12,16,12] },
    { id:'moss', name:'苔痕电台', bpm:88, energy:3, texture:'ambient', mood:'dream', root:55, chords:[0,3,5,7], motif:[0,3,7,10,15,12] },
    { id:'work', name:'入神刻度', bpm:94, energy:3, texture:'pulse', mood:'focus', root:57, chords:[0,8,3,10], motif:[0,3,7,10,7,12] },
    { id:'sun', name:'晒过的木桌', bpm:100, energy:3, texture:'keys', mood:'warm', root:65, chords:[0,7,9,5], motif:[0,4,9,7,12,16] },
    { id:'street', name:'路口绿灯', bpm:112, energy:4, texture:'pulse', mood:'energy', root:60, chords:[0,5,7,9], motif:[0,7,9,12,16,19] },
    { id:'run', name:'向上三格', bpm:124, energy:5, texture:'pulse', mood:'energy', root:62, chords:[0,7,5,9], motif:[0,7,12,14,19,16] }
  ];
  const ids = new Map(tracks.map(item => [item.id,item]));
  const tags = {
    mood:{ focus:'专注', warm:'温暖', dream:'放松', energy:'提振' },
    arc:{ steady:'平稳', rise:'渐强', fall:'渐缓' },
    texture:{ mixed:'不限', ambient:'氛围', keys:'键盘', pulse:'律动' }
  };
  const feedbackLabels = { calm: '更安静', lift: '更有劲' };

  function briefText(value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 160) throw Error('请输入 1 至 160 字的播放意图');
    return value.trim();
  }
  function normalizeFixed(value = {}) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('固定曲目格式无效');
    const parts = Object.entries(value);
    if (parts.some(([slot,id]) => !/^[0-3]$/.test(slot) || !ids.has(id)) || new Set(parts.map(([,id]) => id)).size !== parts.length) throw Error('固定曲目必须匹配曲库，且不能重复');
    return Object.fromEntries(parts);
  }
  function validateIntent(value) {
    if (!value || Object.keys(value).length !== 3 ||
        !Object.keys(tags).every(key => typeof value[key] === 'string' && Object.hasOwn(tags[key], value[key]))) {
      throw Error('模型返回的意图字段超出词表');
    }
    return { mood:value.mood, arc:value.arc, texture:value.texture };
  }
  function parseRules(brief) {
    const value = briefText(brief);
    const mood = /专注|阅读|学习|写作|代码/.test(value) ? 'focus' : /放松|睡|安静|冥想|轻柔/.test(value) ? 'dream' : /活力|运动|跑步|提振|振奋/.test(value) ? 'energy' : 'warm';
    const arc = /渐缓|逐渐慢|后面.*安静|慢下来|前快后慢/.test(value) ? 'fall' : /渐强|先慢后快|逐渐.*快|慢慢.*加速|越来越.*快/.test(value) ? 'rise' : 'steady';
    const texture = /氛围|铺底/.test(value) ? 'ambient' : /钢琴|键盘/.test(value) ? 'keys' : /节奏|鼓点|律动/.test(value) ? 'pulse' : 'mixed';
    return { mood, arc, texture };
  }
  function checkOrder(order, fixed = {}) {
    if (!Array.isArray(order) || order.length !== 4 || new Set(order).size !== 4 || order.some(id => !ids.has(id))) throw Error('播放队列须含四首不同的曲库曲目');
    for (const [slot,id] of Object.entries(normalizeFixed(fixed))) if (order[slot] !== id) throw Error(`第 ${Number(slot)+1} 首已固定`);
    return order;
  }

  function validateFeedback(value, fixed) {
    if (value == null) return null;
    const { direction, position, order } = value;
    if (typeof direction !== 'string' || !Object.hasOwn(feedbackLabels, direction) ||
        !Number.isInteger(position) || position < 0 || position > 2) {
      throw Error('请在前 3 首曲目播放时调整后续队列');
    }
    return { direction, position, order: [...checkOrder(order, fixed)] };
  }

  function afterFeedback(intent, feedback) {
    return feedback ? { ...intent, arc: feedback.direction === 'calm' ? 'fall' : 'rise' } : intent;
  }

  function remainingEnergy(order, position) {
    const remaining = order.slice(position + 1);
    return remaining.reduce((sum, id) => sum + ids.get(id).energy, 0) / remaining.length;
  }

  function candidates(intent, constraints = {}, feedbackInput) {
    validateIntent(intent);
    const fixed = normalizeFixed(constraints);
    const feedback = validateFeedback(feedbackInput, fixed);
    const startingEnergy = feedback && remainingEnergy(feedback.order, feedback.position);
    if (feedback) {
      for (let position = 0; position <= feedback.position; position++) fixed[position] = feedback.order[position];
    }
    const base = { focus:2, dream:1.7, energy:4.2, warm:2.7 }[intent.mood];
    const arcTargets = { steady:[base,base,base,base], rise:[base-1.2,base-.4,base+.5,base+1.3], fall:[base+1.3,base+.5,base-.4,base-1.2] };
    const target = arcTargets[intent.arc].map(x => Math.min(5,Math.max(1,x)));
    const plans = [];
    function expand(order) {
      const slot = order.length;
      if (slot < 4) {
        for (const item of tracks) if (!order.includes(item) && (fixed[slot] ? item.id === fixed[slot] : !Object.values(fixed).includes(item.id))) expand([...order,item]);
        return;
      }
      const queue = order.map(track => track.id);
      const finalEnergy = feedback && remainingEnergy(queue, feedback.position);
      if (feedback && (feedback.direction === 'calm' ? finalEnergy >= startingEnergy : finalEnergy <= startingEnergy)) return;
      const energyCost = order.reduce((sum,t,i) => sum + Math.abs(t.energy-target[i]),0);
      const tempoCost = order.slice(1).reduce((sum,t,i) => sum + Math.abs(t.bpm-order[i].bpm),0);
      const moodMatches = order.filter(t=>t.mood===intent.mood).length;
      const textureMatches = intent.texture === 'mixed' ? 4 : order.filter(t=>t.texture===intent.texture).length;
      plans.push({ order: queue, energyCost, tempoCost, moodMatches, textureMatches,
        ...(feedback && { remainingEnergy: { before: startingEnergy, after: finalEnergy } }) });
    }
    expand([]);
    const score = (plan, weights) => plan.energyCost*weights[0] + plan.tempoCost*weights[1] - plan.moodMatches*weights[2] - plan.textureMatches*weights[3];
    const variants = [
      { id:'B', label:'转场平顺', metric:'tempoCost', weights:[1.2,.075,1.2,1.2] },
      { id:'C', label:'能量走势', metric:'energyCost', weights:[4,.014,1.0,1.0] },
      { id:'A', label:'意图匹配', weights:[1.9,.020,1.6,1.5] }
    ];
    const chosen = [];
    for (const {id,label,metric,weights} of variants) {
      const sorted = [...plans].sort((x,y)=> (metric ? x[metric]-y[metric] : 0) ||
        score(x,weights)-score(y,weights) || x.order.join().localeCompare(y.order.join()));
      const plan = sorted.find(x=>chosen.every(y=>x.order.join()!==y.order.join()));
      if (plan) chosen.push({ id, label, ...plan, energyCost:Number(plan.energyCost.toFixed(2)) });
    }
    return chosen.sort((x,y) => x.id.localeCompare(y.id));
  }

  function briefPlan(brief, fixed = {}, feedbackInput) {
    const feedback = validateFeedback(feedbackInput, fixed);
    const intent = afterFeedback(parseRules(brief), feedback);
    const options = candidates(intent, fixed, feedback);
    return { mode: 'rules', intent, options, choice: options[0]?.id ?? null,
      order: options[0]?.order ?? feedback.order, feedback };
  }

  function reasonText(value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 100) throw Error('请填写 1 至 100 字的人工修改理由');
    return value.trim();
  }
  return { tracks, ids, tags, feedbackLabels, briefText, normalizeFixed, validateIntent, validateFeedback,
    afterFeedback, candidates, checkOrder, briefPlan, reasonText };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = MusicPlan;
