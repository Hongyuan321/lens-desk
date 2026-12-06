'use strict';
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const date = (d = new Date()) => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(d);
const shift = (value,days) => date(new Date(Date.parse(value)+days*86400000));
const tracks = ['课程学习','数学与专业基础','科研阅读','实验复现','GitHub 项目','竞赛','论文与申请材料'];
const levels = ['年度','学期','月','周','日'];
const statuses = ['待办','进行中','已完成'];
const prior = ['高','中','低'];
const pick = (key,label,options) => [key,label,options];
const taskFields = [['title','任务名称'],pick('track','方向',tracks),pick('level','周期',levels),['start','开始日期','date'],['due','截止日期','date'],['hours','预计耗时（小时）','number'],pick('priority','优先级',prior),pick('status','状态',statuses),['parent','上级目标','parents'],['project','关联项目','projects'],['next','下一步与验收标准','area']];
const schemas = {
 tasks:['任务',taskFields],
 projects:['项目',[['title','项目名称'],pick('track','方向',tracks),pick('status','状态',statuses),pick('priority','优先级',prior),['hours','预计耗时（小时）','number'],['due','目标日期','date'],['question','研究问题','area'],['hypothesis','假设','area'],['method','方法','area'],['dataset','数据集与划分','area'],['result','实验结果','area'],['repo','代码仓库链接','url'],['notes','论文笔记','area'],['mentor','导师或合作信息','area'],['next','下一步行动','area'],['reflection','复盘记录','area']]],
 papers:['论文阅读笔记',[['title','论文标题'],['url','论文链接或 DOI 链接','url'],['project','关联项目','projects'],['date','阅读日期','date'],['question','研究问题与背景','area'],['method','方法、数据集与基线','area'],['result','核心结论与支撑证据','area'],['limits','局限、疑问与可复现性','area'],['next','对我的项目有何启发／下一步','area']]],
 experiments:['实验日志',[['title','实验名称'],['project','关联项目','projects'],['date','实验日期','date'],['commit','代码版本／提交 SHA'],['setup','数据划分、环境、配置与随机种子','area'],['metric','指标、基线与结果','area'],['observation','异常、失败与解释','area'],['next','下一次实验','area']]],
 versions:['版本记录',[['title','版本或提交名称'],['project','关联项目','projects'],['date','日期','date'],['url','提交或 Release 链接','url'],['change','变更与验证结果','area']]],
 evidence:['成果证据',[['title','成果名称'],['project','关联项目','projects'],['date','登记日期','date'],['url','仓库、图表、报告或展示链接','url'],pick('quality','质量自评',['未评估','1','2','3','4','5']),['notes','验收依据与个人贡献','area']]],
 skills:['能力项',[['title','能力名称'],pick('track','方向',tracks),pick('current','当前水平',['0','1','2','3','4','5']),pick('target','目标水平',['1','2','3','4','5']),['notes','证据与差距','area']]],
 milestones:['阶段里程碑',[['title','里程碑名称'],['due','目标日期','date'],pick('status','状态',statuses),['next','验收成果与下一步','area']]],
 decisions:['待确认事项',[['title','事项'],['value','确认内容'],pick('status','确认状态',['待确认','已确认']),['notes','核实来源与下一步','area']]],
 reports:['复盘记录',[['title','复盘标题'],['date','日期','date'],['notes','报告与复盘','area']]]
};
const seed = Object.fromEntries(Object.keys(schemas).map(k=>[k,[]]));
seed.decisions = ['目标高校','研究方向','考试科目','申请安排'].map((title,i)=>({id:'decision-'+i,title,status:'待确认'}));
seed.projects = [{id:'demo-dedupe', title:'去重策略对照实验', track:'实验复现', status:'进行中',
  question:'相同输入下，两种去重方法能否保留相同记录和顺序？',
  method:'变化样本规模或重复比例，固定随机种子，对照输出与各方法的计数。',
  next:'至少对照一次无重复和一次高重复输入。'}];
seed.sessions = [];
seed.capacity = 10;
const key = 'cs-research-tracker-teacher-demo';
let db = JSON.parse(localStorage.getItem(key)||'null') || seed;
let page = 'lab', tab = 'papers', filter='', track='', selected=date(), month=date().slice(0,7), reportMode='周', editType, editId;
const menu = [['lab','⌗','复现实验'],['home','◈','工作台'],['tasks','▤','目标与任务'],['calendar','▦','学习日历'],['projects','▧','科研与项目'],['records','▤','研究档案'],['milestones','◇','阶段里程碑'],['focus','◷','番茄钟'],['reports','▥','周报与月报'],['skills','▨','能力矩阵']];
const persist = () => localStorage.setItem(key,JSON.stringify(db));
const save = () => {persist();render();};
const button = (label,action,cls='') => '<button class="'+cls+'" data-do="'+esc(action)+'">'+esc(label)+'</button>';
const heading = (title,desc,action='') => '<div class="section"><div><h1>'+title+'</h1><p>'+desc+'</p></div>'+action+'</div>';
const empty = (msg='还没有记录。') => '<p class="muted">'+msg+'</p>';
const tag = (label,cls='') => '<span class="pill '+cls+'">'+esc(label)+'</span>';
const select = (options,value,label,include=false) => '<select aria-label="'+label+'" id="'+label+'">'+(include?'<option value="">全部</option>':'')+options.map(o=>'<option '+(o===value?'selected':'')+'>'+esc(o)+'</option>').join('')+'</select>';
function item(type,x,details=false){
 const meta=[x.track,x.level,x.priority?'优先级 '+x.priority:'',x.due||x.date,x.hours?x.hours+' 小时':'',x.status].filter(Boolean);
 const short=type==='tasks'?x.next:type==='milestones'?x.next:type==='decisions'?x.value:null;
 const links=['url','repo'].filter(k=>/^https?:\/\//i.test(x[k]||''));
 const body=details?schemas[type][1].filter(([k])=>!['title','url','repo'].includes(k)&&x[k]).map(([k,l])=>'<p><strong>'+l+'</strong> '+esc(['parent','project'].includes(k)?(db[k==='parent'?'tasks':'projects'].find(y=>y.id===x[k])?.title||'记录已删除'):x[k])+'</p>').join(''):'';
 return '<article class="card"><h3>'+esc(x.title)+'</h3><div class="meta">'+meta.map(esc).join(' · ')+'</div>'+(short&&!details?'<p>'+esc(short)+'</p>':'')+body+'<div class="actions">'+button(details?'编辑':'查看／编辑','edit:'+type+':'+x.id)+(type==='tasks'&&x.status!=='已完成'?button(x.status==='待办'?'开始':'完成','advance:'+x.id):'')+(type==='experiments'&&x.benchmark?button('重跑此实验','lab-replay:'+x.id):'')+links.map(k=>'<a href="'+esc(x[k])+'" target="_blank" rel="noopener">'+(k==='repo'?'代码仓库':'打开链接')+'</a>').join('')+'</div></article>';
}
function plan(){
 const today=date(), end=shift(today,7), recent=shift(today,-7);
 const history=db.tasks.filter(t=>(t.due&&t.due>=recent&&t.due<today)||(t.completed>=recent&&t.completed<=today));
 const rate=history.length?history.filter(t=>t.status==='已完成').length/history.length:null;
 const rated=db.evidence.filter(x=>Number(x.quality));
 const quality=rated.length?rated.reduce((sum,x)=>sum+Number(x.quality),0)/rated.length:null;
 const weak=db.skills.filter(x=>+x.target>+x.current).sort((a,b)=>(b.target-b.current)-(a.target-a.current))[0];
 const milestone=db.milestones.filter(x=>x.status!=='已完成'&&x.due).sort((a,b)=>a.due.localeCompare(b.due))[0];
 const days=milestone?Math.ceil((Date.parse(milestone.due)-Date.parse(today))/86400000):null;
 const budget=Math.max(0,Math.round(db.capacity*(days===null?1:Math.min(1,Math.max(0,days)/7))*(rate!==null&&rate<.65?.75:1)*10)/10);
 const recommendations=[];
 if(quality!==null&&quality<3.5) recommendations.push({title:'补齐一项成果的验收证据',track:'论文与申请材料',hours:1,next:'为质量评分较低的成果补充结果、验证步骤和个人贡献。'});
 if(weak) recommendations.push({title:'练习：'+weak.title,track:weak.track,hours:1,next:'完成一次可验证练习，并登记成果证据。'});
 const open=db.tasks.filter(t=>t.status!=='已完成'&&['周','日'].includes(t.level));
 const score=t=>(t.due&&t.due<=end?4:0)+(t.priority==='高'?3:t.priority==='中'?1:0)+(weak?.track===t.track?2:0);
 recommendations.push(...open.sort((a,b)=>score(b)-score(a)));
 let left=budget;
 const chosen=recommendations.filter(t=>{const h=Number(t.hours)||1;if(h>left)return false;left-=h;return true;}).slice(0,6);
 return {rate,quality,weak,days,budget,chosen};
}
function home(){
 const done=db.tasks.filter(x=>x.status==='已完成').length;
 const p=plan();
 const today=date();
 const todayTasks=db.tasks.filter(t=>t.due===today||t.start===today);
 const stats=[['任务完成率',db.tasks.length?Math.round(done/db.tasks.length*100)+'%':'—',done+' / '+db.tasks.length+' 项任务'],['活跃项目',db.projects.filter(x=>x.status!=='已完成').length,'科研与项目实践'],['成果证据',db.evidence.length,'可展示成果'],['今日专注',db.sessions.filter(x=>x.date===today).reduce((s,x)=>s+x.minutes,0)+' 分钟','已完成番茄钟']];
 return '<section class="hero"><small>'+today+'　·　学习工作台</small><h1>计算机科研与项目实践追踪站</h1><p>从课程基础到科研实践，为考研与北美计算机 PhD 申请积累可复查的成果。</p>'+button('＋ 新建任务','edit:tasks','primary')+'</section><div class="grid stats">'+stats.map(([a,b,c])=>'<div class="stat"><span>'+a+'</span><strong>'+b+'</strong><span>'+c+'</span></div>').join('')+'</div><div class="grid"><section class="panel"><div class="section"><h2>今日任务</h2>'+button('学习日历','go:calendar')+'</div>'+(todayTasks.map(t=>item('tasks',t)).join('')||empty('今天还没有安排。'))+'</section><section class="panel"><div class="section"><h2>下一阶段计划</h2>'+button('调整每周可用时间','capacity')+'</div><p class="meta">未来 7 天可安排 '+p.budget+' 小时 · 近期完成率 '+(p.rate===null?'暂无':Math.round(p.rate*100)+'%')+' · 成果质量 '+(p.quality?.toFixed(1)??'待评估')+' / 5</p><p class="meta">能力差距 '+esc(p.weak?.title??'待评估')+' · 里程碑 '+(p.days===null?'待设置':p.days<0?'已逾期 '+(-p.days)+' 天':'剩余 '+p.days+' 天')+'</p>'+(p.chosen.map((x,i)=>'<div class="row"><div><strong>'+esc(x.title)+'</strong><div class="meta">'+esc(x.track)+' · '+(Number(x.hours)||1)+' 小时</div></div>'+button(x.id?'查看':'加入计划',x.id?'edit:tasks:'+x.id:'adopt:'+i)+'</div>').join('')||empty('登记任务、成果或能力自评后，这里会推荐可执行的安排。'))+'</section></div><section class="panel"><h2>升学准备</h2><p>考研与北美计算机 PhD 申请</p>'+db.decisions.map(d=>'<div class="row"><div><strong>'+esc(d.title)+'</strong> '+tag(d.status,d.status==='待确认'?'warn':'')+' '+esc(d.value||'')+'</div>'+button('更新','edit:decisions:'+d.id)+'</div>').join('')+'</section>';
}
function tasks(){
 const list=db.tasks.filter(t=>(!filter||t.level===filter)&&(!track||t.track===track));
 return heading('目标与任务','按年度、学期、月、周、日拆解目标，并用上级目标串联任务。',button('＋ 新建任务','edit:tasks','primary'))+'<div class="toolbar">'+select(levels,filter,'周期筛选',true)+select(tracks,track,'方向筛选',true)+'</div><div class="grid board">'+statuses.map(s=>'<section class="panel"><h2>'+s+' '+tag(list.filter(t=>t.status===s).length)+'</h2>'+(list.filter(t=>t.status===s).map(t=>item('tasks',t)).join('')||empty('暂无任务'))+'</section>').join('')+'</div>';
}
function calendar(){
 const [y,m]=month.split('-').map(Number);
 const offset=(new Date(Date.UTC(y,m-1,1)).getUTCDay()+6)%7;
 const count=new Date(Date.UTC(y,m,0)).getUTCDate();
 const on=d=>db.tasks.filter(t=>t.start===d||t.due===d||(t.start&&t.due&&t.start<d&&t.due>d));
 const cells=Array.from({length:count},(_,i)=>{const d=month+'-'+String(i+1).padStart(2,'0');const n=on(d).length;return '<button data-do="day:'+d+'" class="'+(selected===d?'selected':'')+'">'+(i+1)+(n?'<small>'+n+' 项</small>':'')+'</button>';}).join('');
 return heading('学习日历','查看每天的任务安排和截止日期。',button('＋ 添加任务','daytask','primary'))+'<section class="panel"><div class="section"><h2>'+y+' 年 '+m+' 月</h2><div class="actions">'+button('上个月','month:-1')+button('今天','today')+button('下个月','month:1')+'</div></div><div class="calendar">'+['一','二','三','四','五','六','日'].map(x=>'<span>'+x+'</span>').join('')+'<span></span>'.repeat(offset)+cells+'</div></section><section class="panel"><h2>'+selected+'</h2>'+(on(selected).map(x=>item('tasks',x)).join('')||empty('当天没有排期。'))+'</section>';
}
function records(type){
 const info={projects:['科研与项目','记录研究问题、实验方法、结果与个人贡献。'],records:['研究档案','把论文、实验和代码版本关联到项目，逐步整理可展示的成果。'],milestones:['阶段里程碑','为每个阶段定义可验收的成果和日期。'],skills:['能力矩阵','按 0 到 5 自评。0 表示未掌握，5 表示能独立应用并提供成果证据。']};
 const kind=type==='records'?tab:type;
 const [title,desc]=info[type];
 return heading(title,desc,button('＋ 新建'+schemas[kind][0],'edit:'+kind,'primary'))+(type==='records'?'<div class="toolbar">'+[['papers','论文阅读'],['experiments','实验日志'],['versions','版本记录'],['evidence','成果证据']].map(([k,l])=>button(l,'tab:'+k,k===tab?'primary':'')).join('')+'</div>':'')+'<section class="panel">'+(db[kind].map(x=>kind==='skills'?'<div class="row"><div><h3>'+esc(x.title)+'</h3><div class="meta">'+esc(x.track)+' · 当前 '+esc(x.current)+' / 目标 '+esc(x.target)+'</div><progress value="'+Number(x.current)+'" max="5" aria-label="当前水平"></progress><p>'+esc(x.notes)+'</p></div>'+button('编辑','edit:skills:'+x.id)+'</div>':item(kind,x,true)).join('')||empty('从右上角新建第一条记录。'))+'</section>';
}
let timer=JSON.parse(localStorage.getItem(key+'-timer')||'null')||{duration:25,left:1500,end:0,task:''};
function writeTimer(){localStorage.setItem(key+'-timer',JSON.stringify(timer));}
function tick(){
 if(timer.end){
  timer.left=Math.max(0,Math.ceil((timer.end-Date.now())/1000));
  if(!timer.left){
   const id=String(timer.end);
   if(!db.sessions.some(s=>s.id===id))db.sessions.push({id,date:date(new Date(timer.end)),minutes:timer.duration,task:timer.task});
   persist();timer.end=0;writeTimer();if(page==='focus'||page==='home')render();
  }
 }
 if($('clock'))$('clock').textContent=String(Math.floor(timer.left/60)).padStart(2,'0')+':'+String(timer.left%60).padStart(2,'0');
}
function focus(){
 return heading('番茄钟','选择专注时长，可将完成的专注记录关联到任务。')+'<section class="panel"><div class="toolbar">'+select(['15','25','45','60'],String(timer.duration),'专注分钟')+'<select id="focusTask" aria-label="关联任务"><option value="">无关联任务</option>'+db.tasks.map(t=>'<option value="'+esc(t.id)+'" '+(t.id===timer.task?'selected':'')+'>'+esc(t.title)+'</option>').join('')+'</select></div><div class="clock" id="clock"></div><div class="actions">'+button(timer.end?'暂停':timer.left?'开始／继续':'重新开始','timer','primary')+button('重置','reset')+'</div></section><section class="panel"><h2>专注记录</h2>'+(db.sessions.slice().reverse().map(x=>'<div class="row"><span>'+esc(x.date)+' · '+esc(db.tasks.find(t=>t.id===x.task)?.title||'自主专注')+'</span><strong>'+x.minutes+' 分钟</strong></div>').join('')||empty())+'</section>';
}
function report(){
 const today=date(), from=reportMode==='月'?today.slice(0,7)+'-01':shift(today,-((new Date(Date.parse(today)).getUTCDay()+6)%7));
 const inPeriod=d=>d&&d>=from&&d<=today;
 const due=db.tasks.filter(x=>inPeriod(x.due)||inPeriod(x.completed));
 const done=due.filter(x=>x.status==='已完成');
 const ev=db.evidence.filter(x=>inPeriod(x.date));
 const mins=db.sessions.filter(x=>inPeriod(x.date)).reduce((s,x)=>s+x.minutes,0);
 const p=plan();
 return reportMode+'报 '+from+' 至 '+today+'\n任务完成 '+done.length+' / '+due.length+' 项'+(due.length?'（'+Math.round(done.length/due.length*100)+'%）':'')+'\n专注 '+mins+' 分钟\n成果 '+ev.length+' 项'+(ev.length?'：'+ev.map(x=>x.title).join('、'):'')+'\n已完成任务：'+(done.map(x=>x.title).join('、')||'暂无')+'\n下一阶段建议：'+(p.chosen.map(x=>x.title).join('、')||'暂无')+'\n\n进展与阻碍：\n下阶段调整：';
}
let labInput = { count: 1000, duplicatePercent: 35, seed: 2026 };
let labResult;
let replayMessage = '';

function exportRun() {
  const file = new Blob([JSON.stringify(labResult, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = '去重对照实验-' + labResult.inputFingerprint + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function saveRun() {
  const r = labResult;
  const projectId = $('lab-project').value;
  db.experiments.push({
    id: crypto.randomUUID(), title: '去重对照实验 ' + r.inputFingerprint, date: date(), project: projectId,
    commit: r.version, setup: `合成数据，样本 ${r.config.count}，重复设定 ${r.config.duplicatePercent}%，种子 ${r.config.seed}，输入指纹 ${r.inputFingerprint}`,
    metric: `基线 ${r.baseline.comparisons} 次相等比较。Set ${r.candidate.lookups} 次存在查询。输出 ${r.sameOutput ? '逐项一致' : '出现差异'}。实际重复 ${r.actualDuplicates} 条。`,
    observation: '分别记录程序里的相等比较与 Set 存在查询。', benchmark: r
  });
  persist();
  page = 'records';
  tab = 'experiments';
  render();
}

function replayRun(id) {
  const saved = db.experiments.find(item => item.id === id)?.benchmark;
  try {
    showReplay(saved, '保存的实验');
  } catch {
    alert('这条实验记录缺少可重跑的有效参数。');
  }
}

function showReplay(saved, label) {
  const { result, matches } = ReproductionLab.replay(saved);
  labResult = result;
  labInput = result.config;
  replayMessage = `重跑结果与${label}${matches ? '一致' : '存在差异'}`;
  page = 'lab';
  render();
}

async function importRun(input) {
  const file = input.files[0];
  if (!file) return;
  try {
    if (file.size > 64 * 1024) throw Error('请选择不超过 64 KB 的实验 JSON');
    const saved = JSON.parse(await file.text());
    if (input.isConnected && input.files[0] === file) showReplay(saved, '导入的实验');
  } catch (error) {
    if (input.isConnected && input.files[0] === file) $('lab-error').textContent = '无法读取实验 JSON。' + (error instanceof SyntaxError ? '' : error.message);
  } finally {
    if (input.isConnected && input.files[0] === file) input.value = '';
  }
}

function lab() {
  const field = (name,label,min,max) => `<label>${label}<input name="${name}" type="number" min="${min}" max="${max}" step="1" required value="${labInput[name]}"></label>`;
  const r = labResult;
  return `<section class="lab-hero"><p class="lab-kicker">计算机科研与项目实践 · 吴宏远</p><h1>一条去重结论如何复现</h1>
    <p>在同一份合成数据上运行两种去重方法，先确认结果完全相同，再比较各自记录的操作次数。</p></section>
    <section class="panel lab-panel"><h2>设定实验</h2><form id="lab-form">
    <div class="lab-inputs">${field('count','样本数',10,4000)}${field('duplicatePercent','重复比例设定（%）',0,95)}${field('seed','随机种子',0,4294967295)}</div>
    <div class="lab-actions"><button class="primary" type="submit">运行对照实验</button>
    <label class="lab-import">导入实验 JSON<input id="lab-import" type="file" accept=".json,application/json"></label></div>
    <p id="lab-error" role="status"></p></form></section>` +
    (r ? `<section class="panel lab-panel" aria-labelledby="lab-result-title"><h2 id="lab-result-title">实验结果</h2>
    ${replayMessage ? `<p class="lab-replay" role="status">${replayMessage}</p>` : ''}<p class="lab-run-meta">样本 ${r.config.count} 条 · 实际重复 ${r.actualDuplicates} 条 · 种子 ${r.config.seed} · 输入指纹 <code>${r.inputFingerprint}</code></p>
    <div class="lab-results"><div><span>顺序扫描的相等比较</span><strong>${r.baseline.comparisons.toLocaleString('zh-CN')}</strong></div>
    <div><span>Set 的存在查询</span><strong>${r.candidate.lookups.toLocaleString('zh-CN')}</strong></div>
    <div><span>输出顺序校验</span><strong>${r.sameOutput ? '逐项一致' : '有差异'}</strong><span>保留 ${r.baseline.uniqueCount} 条不同记录</span></div></div>
    <p class="lab-limits">两项计数分别描述应用代码执行的比较与查询。实际速度还受设备、引擎和集合内部开销影响。</p>
    <div class="lab-actions"><label>关联项目<select id="lab-project">${db.projects.map(project => `<option value="${esc(project.id)}">${esc(project.title)}</option>`).join('')}<option value="">无关联</option></select></label>${button('保存到实验日志','lab-save','primary')}${button('导出实验 JSON','lab-export')}</div></section>` : '') +
    `<details class="panel lab-method"><summary>方法和验收口径</summary><p>相同参数与种子生成同一批输入。基线逐项与已保留的记录比较，另一方法用 Set 的存在查询。两者都保留首次出现的顺序。校验逐项比较两份输出，导出的 JSON 保留参数、指纹、计数、方法版本与校验结果。</p></details>`;
}

document.addEventListener('submit', event => {
  if (event.target.id !== 'lab-form') return;
  event.preventDefault();
  const input = Object.fromEntries(new FormData(event.target));
  labInput = { count: Number(input.count), duplicatePercent: Number(input.duplicatePercent), seed: Number(input.seed) };
  try {
    labResult = ReproductionLab.run(labInput);
    replayMessage = '';
    render();
  } catch (error) {
    $('lab-error').textContent = error.message;
  }
});

function render(){
 $('nav').innerHTML=menu.map(([k,i,t])=>'<button data-do="go:'+k+'" class="'+(k===page?'active':'')+'" '+(k===page?'aria-current="page"':'')+'><span>'+i+'</span>'+t+'</button>').join('');
 $('crumb').textContent=menu.find(x=>x[0]===page)[2];
 const views={lab,home,tasks,calendar,focus,reports:()=>heading('周报与月报','按本周或本月汇总任务、专注和成果，并补写复盘。')+'<div class="toolbar">'+['周','月'].map(m=>button(m+'报','report:'+m,m===reportMode?'primary':'')).join('')+'</div><section class="panel"><p style="white-space:pre-wrap">'+esc(report())+'</p>'+button('编辑并保存复盘','saveReport','primary')+'</section><section class="panel"><h2>历史复盘</h2>'+(db.reports.map(x=>item('reports',x,true)).join('')||empty())+'</section>'};
 $('view').innerHTML=views[page]?views[page]():records(page);
 if(page==='focus'){
  $('专注分钟').disabled=$('focusTask').disabled=!!timer.end||timer.left!==timer.duration*60&&timer.left>0;
  tick();
 }
}
function openEditor(type,id,defaults={}){
 editType=type;editId=id;const x=db[type].find(row=>row.id===id)||defaults;
 const [title,fields]=schemas[type];
 $('modalTitle').textContent=(id?'编辑':'新建')+title;
 $('remove').hidden=!id||type==='decisions';
 $('fields').innerHTML=fields.map(([k,l,kind])=>{
  let v=x[k]??(k==='date'?date():k==='level'?'日':k==='priority'?'中':'');
  const link=kind==='parents'||kind==='projects';
  let control;
  if(link||Array.isArray(kind)){
   const options=link?[['','无关联'],...db[kind==='parents'?'tasks':'projects'].filter(z=>z.id!==id).map(z=>[z.id,z.title])]:kind.map(o=>[o,o]);
   control='<select name="'+k+'">'+options.map(([code,label])=>'<option value="'+esc(code)+'" '+(code===v?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select>';
  }else if(kind==='area')control='<textarea name="'+k+'">'+esc(v)+'</textarea>';
  else control='<input name="'+k+'" value="'+esc(v)+'" type="'+(kind||'text')+'" '+(k==='title'?'required maxlength="150"':kind==='number'?'min="0" step="0.25"':'')+'>';
  return '<label class="'+(kind==='area'?'wide':'')+'">'+l+control+'</label>';
 }).join('');
 $('editor').showModal();
}
function cycle(x){
 const seen=new Set([x.id]);
 let id=x.parent;
 while(id){if(seen.has(id))return true;seen.add(id);id=db.tasks.find(t=>t.id===id)?.parent;}
 return false;
}
$('form').onsubmit=e=>{
 e.preventDefault();
 const x=Object.fromEntries(new FormData(e.target));x.title=x.title.trim();if(!x.title)return;
 x.id=editId||crypto.randomUUID();
 const old=db[editType].find(row=>row.id===x.id);
 if(editType==='tasks'){
  if(x.start&&x.due&&x.start>x.due)return alert('截止日期应在开始日期当天或之后。');
  if(cycle(x))return alert('上级目标会形成循环，请选择其他任务。');
  if(x.status==='已完成')x.completed=old?.completed||date();
 }
 if(editType==='decisions'&&x.status==='已确认'&&!x.value.trim())return alert('请填写已核实的内容。');
 if(old)db[editType][db[editType].indexOf(old)]={...old,...x};else db[editType].push(x);
 save();$('editor').close();
};
$('close').onclick=()=>$('editor').close();
$('remove').onclick=()=>{if(!confirm('删除这条记录？'))return;db[editType]=db[editType].filter(x=>x.id!==editId);save();$('editor').close();};
$('backup').onclick=()=>{
 const mode=prompt('输入 1 导出 JSON 备份，输入 2 从备份恢复。','1');
 if(mode==='1'){
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(db,null,2)],{type:'application/json'}));a.download='研习台-'+date()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 }else if(mode==='2'){
  const input=document.createElement('input');input.type='file';input.accept='.json';
  input.onchange=async()=>{try{
   const data=JSON.parse(await input.files[0].text());
   if(![...Object.keys(schemas),'sessions'].every(k=>Array.isArray(data[k])&&data[k].every(x=>x&&typeof x.id==='string'))||!Number.isFinite(data.capacity)||data.capacity<0)throw Error();
   if(confirm('用备份覆盖当前浏览器里的记录？')){db=data;save();}
  }catch{alert('无法读取这份备份，请选择由本站导出的 JSON 文件。');}};
  input.click();
 }
};
document.addEventListener('change',e=>{
 const {id,value}=e.target;
 if(id==='lab-import')return importRun(e.target);
 if(id==='周期筛选'){filter=value;render();}
 if(id==='方向筛选'){track=value;render();}
 if(id==='专注分钟'){timer.duration=+value;timer.left=+value*60;writeTimer();tick();}
 if(id==='focusTask'){timer.task=value;writeTimer();}
});
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-do]');if(!b)return;
 const [cmd,arg,id]=b.dataset.do.split(':');
 if(cmd==='lab-save')return saveRun();
 if(cmd==='lab-export')return exportRun();
 if(cmd==='lab-replay')return replayRun(arg);
 if(cmd==='edit')return openEditor(arg,id);
 if(cmd==='go'){page=arg;window.scrollTo(0,0);}
 if(cmd==='tab')tab=arg;
 if(cmd==='advance'){const x=db.tasks.find(t=>t.id===arg);x.status=statuses[statuses.indexOf(x.status)+1];if(x.status==='已完成')x.completed=date();persist();}
 if(cmd==='day')selected=arg;
 if(cmd==='today'){selected=date();month=selected.slice(0,7);}
 if(cmd==='month'){const [y,m]=month.split('-').map(Number);month=new Date(Date.UTC(y,m-1+Number(arg),1)).toISOString().slice(0,7);selected=month+'-01';}
 if(cmd==='daytask')return openEditor('tasks',null,{start:selected,due:selected});
 if(cmd==='capacity'){const x=prompt('未来一周可用于计划的小时数',db.capacity);if(x!==null&&x.trim()&&Number.isFinite(+x)&&+x>=0&&+x<=168){db.capacity=+x;persist();}}
 if(cmd==='adopt')return openEditor('tasks',null,{...plan().chosen[Number(arg)],level:'周',start:date(),due:shift(date(),7)});
 if(cmd==='report')reportMode=arg;
 if(cmd==='saveReport')return openEditor('reports',null,{title:date()+' '+reportMode+'报',notes:report()});
 if(cmd==='timer'){tick();if(timer.end)timer.end=0;else{if(!timer.left)timer.left=timer.duration*60;timer.end=Date.now()+timer.left*1000;}writeTimer();}
 if(cmd==='reset'){timer.end=0;timer.left=timer.duration*60;writeTimer();}
 render();
});
render();
tick();
setInterval(tick,250);
