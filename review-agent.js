/* Shared by the local review API and the static demo. */
const ReviewAgent = (() => {
  const workflow = typeof module !== 'undefined' && module.exports ? require('./workflow') : LensDesk;
  const policies = [
    { id: 'P01', parts: /.*/, text: '逐项核对累计实收。仍缺任一配件时保持待复核，齐套和重新出借由值班员确认。' },
    { id: 'P02', parts: /存储卡|存储盘/, text: '优先检查卡槽和收纳袋。发现疑似遗失时，按学校素材管理流程联系负责人，避免传送素材。' },
    { id: 'P03', parts: /电池|适配器|充电器/, text: '核对电源件规格和标签，联系上一班检查充电点，型号核对后再计入已补件。' },
    { id: 'P04', parts: /麦克风|耳机|镜头|灯架/, text: '按领用清单查找同套装附件，核对套装标签后再计入已补件。' },
    { id: 'P05', parts: /.*/, text: '核对借出和首次清点记录，登记复核依据及经办人，把仍缺的配件交接给下一班。' }
  ];
  const actions = {
    P02: '按清点顺序检查卡槽和收纳袋，仍找不到时联系素材管理负责人。',
    P03: '请上一班检查充电点，补件入账前核对型号和标签。',
    P04: '根据领用清单查找同套装附件，找回后核对套装标签。',
    P05: '回查借出和首次清点记录，确认交接人及仍缺的配件。'
  };

  function evidence(kit) {
    if (kit.state !== 'review' || !kit.received) throw Error('只有待复核套装可生成交接建议');
    return {
      missing: kit.parts.flatMap((part, i) => part.qty > kit.received[i]
        ? [{ part: part.name, expected: part.qty, received: kit.received[i] }] : [])
    };
  }

  function retrieve(snapshot) {
    const missing = snapshot?.missing;
    if (!Array.isArray(missing) || missing.length < 1 || missing.length > 4 ||
      new Set(missing.map(item => item?.part)).size !== missing.length || missing.some(item =>
        typeof item?.part !== 'string' || !Number.isInteger(item.expected) ||
        !Number.isInteger(item.received) || item.received < 0 || item.received >= item.expected) ||
      !workflow.matchesKit(missing.map(({ part, expected }) => ({ name: part, qty: expected })))) {
      throw Error('缺件数据不符合演示套装清单');
    }
    return policies.filter(policy => missing.some(item => policy.parts.test(item.part)))
      .map(({ id, text }) => ({ id, text }));
  }

  function summary(snapshot) {
    return snapshot.missing.map(item => `${item.part}缺 ${item.expected - item.received} 件`).join('、');
  }

  function ruleDraft(snapshot, sources = retrieve(snapshot)) {
    return `待跟进：${summary(snapshot)}。${sources.filter(source => !['P01', 'P05'].includes(source.id)).map(source => source.text).join('')}${sources.at(-1).text}`;
  }

  function actionOptions(sources) {
    const specialist = sources.filter(({ id }) => ['P02', 'P03', 'P04'].includes(id));
    return (specialist.length ? specialist : [{ id: 'P05' }]).map(({ id }) => ({ id, text: actions[id] }));
  }

  function modelDraft(snapshot, selected, sources) {
    const action = actionOptions(sources).find(option => option.id === selected);
    if (!action) throw Error('模型选择了未检索到的处置动作');
    const otherActions = actionOptions(sources).filter(option => option.id !== selected && option.id !== 'P05');
    return {
      handoff: `待跟进：${summary(snapshot)}。优先${action.text}${otherActions.length ? '随后' + otherActions.map(option => option.text).join('') : ''}核对累计实收和复核依据，再由值班员确认是否齐套。`,
      citations: ['P01', action.id, ...otherActions.map(option => option.id)]
    };
  }

  function validateDraft(draft, sources) {
    const available = new Set(sources.map(source => source.id));
    if (typeof draft?.handoff !== 'string' || !draft.handoff.trim() || draft.handoff.trim().length > 360 ||
      !Array.isArray(draft.citations) || !draft.citations.includes('P01') ||
      new Set(draft.citations).size !== draft.citations.length || draft.citations.some(id => !available.has(id)) ||
      (sources.length > 2 && !draft.citations.some(id => id !== 'P01' && id !== 'P05'))) {
      throw Error('模型草稿或引用不符合验收条件');
    }
    return { handoff: draft.handoff.trim(), citations: draft.citations };
  }

  function requiresMediaPriority(sources) {
    return sources.some(source => source.id === 'P02');
  }

  return { evidence, retrieve, ruleDraft, actionOptions, modelDraft, validateDraft, requiresMediaPriority };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ReviewAgent;
