const page=$('#page'),links=[...document.querySelectorAll('aside div')]
let user=null,acks={},index=0,tank=1,hours=1,filter='all',ready=false
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const post=(url,body={})=>fetch('/api/'+url,{method:'POST',headers:{'X-Panel':'1','Content-Type':'application/json'},body:JSON.stringify(body)})
let syncSeq=0
async function sync(){
 const seq=++syncSeq
 const controller=new AbortController()
 const timeout=setTimeout(()=>controller.abort(),8000)
 const priorRole=role
 try{
 const r=await fetch('/api/state',{signal:controller.signal})
 if(!r.ok)throw Error()
 const x=await r.json()
 if(seq!==syncSeq)return
 if(x.revision===undefined)throw Error()
 lastGoodAt=x.lastGood??lastGoodAt;live=x;role=x.role;revision=x.revision;trips=x.trips;user=x.user;acks=x.state.acks;demoStart=x.state.start;ready=true
 }catch{if(seq!==syncSeq)return;live={health:"server",latest:[],faults:[]};trips=[];ready=false;user=null;role=null}finally{clearTimeout(timeout)}
 liveStatus()
 if(priorRole==='engineer'&&role!=='engineer'&&$('#trendStatus'))$('#trendStatus').textContent=''
 $('#account').textContent=!ready?'Сервер недоступен':user?roles[role]+' · '+user:'Гость · Войти'
}
links.forEach((el,i)=>{el.tabIndex=0;el.role='button';el.onclick=()=>navigate(i);el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();navigate(i)}}})
function navigate(i){
 if(!abandon())return;dirty=false;pause();if(i===1){historyMode=false;historyCursor=[null];filter="all"}index=i;if(archive!==null&&filter==="pending")filter="all"
 links.forEach((el,j)=>el.classList.toggle('chosen',i===j))
 $('main').hidden=!!i;page.hidden=!i
 if(!i){sample();render();return}
 page.innerHTML=`<header>${links[i].textContent}<small>Алексин · Комплекс 3</small>${archive===null?'':'<b>АРХИВ · '+label(archive)+'</b><button onclick="goLive();navigate(0)">К текущим показаниям →</button>'}</header><div id="work"></div>`
 ;[null,logPage,graphs,diag,settings,admin][i]()
}
const when=t=>new Date(t).toLocaleString('ru-RU')
function logPage(){
 if(historyMode)return historyPage()
 historyRequest++
 const unknown=archive===null&&(!ready||live.health!=='ok')
 const can=canOperate()&&archive===null&&!unknown
 const list=alerts.filter(a=>filter==='all'||filter===a.severity||filter==='pending'&&!acks[a.id??a.n])
 $('#work').innerHTML=`<div class="tools"><button onclick="switchJournal(true)">История</button>${[['all','Все'],['alarm','Аварии'],['warning','Предупреждения'],...(archive===null?[['pending','Не квитированы']]:[])].map(([id,title])=>`<button class="${filter===id?'primary':''}" onclick="filter='${id}';logPage()">${title}</button>`).join('')}<small>${unknown?'Статус неизвестен':archiveNotice()||list.length+' из '+alerts.length}</small></div>
 <div class="sheet"><table><thead><tr><th>Приоритет</th><th>Возникновение</th><th>Чан</th><th>Событие</th><th>Значение</th><th>Квитирование</th></tr></thead><tbody>
 ${list.map(a=>{const ack=archive===null?acks[a.id??a.n]:a.ack;return `<tr data-event="${a.id}"><td class="${a.severity}">${a.severity==='alarm'?'Авария':'Предупреждение'}</td><td>${when(a.startedAt)}</td><td><button onclick="showTank(${a.n})">№ ${a.n}</button></td><td>${a.msg}</td><td>${a.value}</td><td>${ack?'✓ '+esc(ack.user)+'<br>'+when(ack.time)+'<br>'+esc(ack.comment):archive!==null?'Не квитировано':can?'<label><input type="checkbox" value="'+(a.id??a.n)+'"> Выбрать</label>':'Ожидает'}</td></tr>`}).join('')}</tbody></table>${list.length?'':'<p>'+(unknown?linkProblem():archiveNotice()||'Нет событий по выбранному фильтру')+'</p>'}</div>
 <div class="tools">${can?'<input id="note" maxlength="250" placeholder="Комментарий (необязательно)"><button class="primary" onclick="acknowledge()">Квитировать выбранные</button>':archive!==null?'Архив доступен только для просмотра':unknown?'Квитирование недоступно · '+linkProblem():user?'Эта роль не разрешает квитирование':'Для квитирования требуется вход оператора <button onclick="navigate(5)">Войти</button>'}<span role="status" id="msg"></span></div>`
}
async function acknowledge(){
 const ids=[...page.querySelectorAll('input:checked')].map(e=>+e.value)
 if(!ids.length){$('#msg').textContent='Выберите события';return}
 const r=await post('ack',{ids,start:demoStart,comment:$('#note').value}).catch(()=>null)
 await sync();render()
 if(index===1&&!historyMode){logPage();$('#msg').textContent=r?.ok?'Сохранено · '+ids.length:r?.status===409?'Список изменился. Проверьте выбор.':'Не сохранено. Проверьте подключение и вход.'}
}
function screenSettings(){
 $('#limits').innerHTML=`<div class="box"><h2>Экран оператора</h2><p>Отображение при открытии мнемосхемы</p><select aria-label="Начальный режим" onchange="localStorage.view=this.value;mode=+this.value;render()">${['Все параметры','Уровень','Температуры'].map((m,i)=>`<option value="${i}" ${+(localStorage.view||0)===i?'selected':''}>${m}</option>`).join('')}</select></div>`
}
let trendRequest,compareTanks=[]
const trendColors=['#1565c0','#bf4810','#008573','#863ab5','#ac315c','#647315','#007b9f','#90592f','#3943ab','#ad6900','#555c68','#207446','#953149','#44317e']
const trendCache=new Map()
function collectTrends(rows,missing,start){
 const byTank={}
 for(const n of missing)byTank[n]=[[],[],[]]
 for(const row of rows){
  const channel=byTank[row.tank][row.channel]
  if(!row.offsets){channel.push(row);continue}
  for(let i=0;i<row.offsets.length;i++)channel.push({at:start+row.offsets[i],value:row.values[i]})
 }
 return byTank
}
function rememberTrend(key,rows){
 trendCache.delete(key)
 trendCache.set(key,{rows,until:Date.now()+120000})
 let size=0
 for(const [k,v] of [...trendCache].reverse()){
  for(const channel of v.rows)size+=channel.length
  if(size>220000||v.until<Date.now())trendCache.delete(k)
 }
 while(trendCache.size>100)trendCache.delete(trendCache.keys().next().value)
}
const steps=[['auto','Авто'],[60,'1 минута'],[300,'5 минут'],[900,'15 минут'],[1800,'30 минут'],[3600,'1 час'],[21600,'6 часов'],[86400,'Сутки'],[0,'Без усреднения']]
function graphs(){
 const work=$('#work')
 work.innerHTML=`<div class="trendLayout"><div class="trendForm">
 <div class="compareHead"><b>Чаны</b><button id="allUnits">Все</button><button id="resetUnits">Снять выбор</button></div>
 <div id="unit">${active.map(n=>`<button style="--ink:${trendColors[active.indexOf(n)]}" aria-label="Чан № ${n}" data-tank="${n}" aria-pressed="${(compareTanks.length?compareTanks:[tank]).includes(n)}">${n}</button>`).join('')}</div>
  <div class="ranges">${[.25,1,3,12,24,168].map(h=>`<button data-period="${h}">${h===.25?'15 мин':h===168?'7 дней':h+' ч'}</button>`).join('')}</div>
 <label>С<input type="datetime-local" id="from"></label><label>По<input type="datetime-local" id="until"></label>
 <label>Усреднение<select id="step">${steps.map(([v,title])=>`<option value="${v}">${title}</option>`).join('')}</select></label>
 <div id="traces">${channels.map((s,i)=>`<label><input type="checkbox" checked value="${i}">${s}</label>`).join('')}</div>
 <button class="primary" id="build">Построить</button><small id="rangeHint"></small><small id="trendStatus" role="status"></small></div>
 <div id="plots"></div></div>`
 const from=$('#from'),until=$('#until'),step=$('#step'),plots=$('#plots'),unit=$('#unit')
 const endTime=()=>archive??Date.now()
 const ranges=work.querySelectorAll('[data-period]')
 let preset=location.hash==="#trends"?0.25:24
 function range(h){
 preset=h
 const t=endTime()
 from.value=localDate(t-h*3600000);until.value=localDate(t)
 ranges.forEach(b=>b.classList.toggle('primary',+b.dataset.period===h))
 }
 function interval(){
 const h=(Date.parse(until.value)-Date.parse(from.value))/3600000
 return step.value==='auto'?(h<=1?60:h<=3?300:h<=6?900:h<=12?1800:h<=48?3600:h<=336?21600:86400):+step.value
 }
 function hint(){ $('#rangeHint').textContent=interval()?'Среднее за интервал · '+steps.find(s=>s[0]===interval())[1]:'Исходные измерения · до 2 суток' }
 for(const b of ranges)b.onclick=()=>{range(+b.dataset.period);build()}
 for(const input of [from,until])input.oninput=()=>{preset=null;ranges.forEach(b=>b.classList.remove('primary'));hint();sequence++;trendRequest?.abort();plots.textContent='Выберите период и нажмите «Построить»'}
 let delay,sequence=0,flight=null
 const status=$('#trendStatus')
 const choose=()=>{
  clearTimeout(delay)
  compareTanks=[...unit.querySelectorAll('[aria-pressed=true]')].map(e=>+e.dataset.tank)
  sequence++
  status.textContent='Выбрано чанов · '+compareTanks.length
  delay=setTimeout(()=>{if(work.isConnected)build()},400)
 }
 unit.querySelectorAll('button').forEach(b=>b.onclick=()=>{b.setAttribute('aria-pressed',String(b.getAttribute('aria-pressed')!=='true'));choose()})
 $('#allUnits').onclick=()=>{unit.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed','true'));choose();build()}
 $('#resetUnits').onclick=()=>{unit.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed','false'));choose();build()}
 step.onchange=build
 work.querySelectorAll('#traces input').forEach(el=>el.onchange=build)
 $('#build').onclick=()=>build(true)
 range(preset);build()
 async function build(force=false){
 clearTimeout(delay)
 if(!work.isConnected)return
 const seq=++sequence
 const began=performance.now()
 status.textContent=''
 if(preset&&force===true)range(preset)
 hint()
 const start=Date.parse(from.value),end=Date.parse(until.value),seconds=interval(),span=end-start
 const tanks=[...unit.querySelectorAll('[aria-pressed=true]')].map(e=>+e.dataset.tank)
 if(!tanks.length){plots.textContent='Выберите хотя бы один чан';return}
 tank=tanks[0]
 const selected=[...work.querySelectorAll('#traces input:checked')].map(e=>+e.value)
 if(!selected.length){plots.textContent='Выберите хотя бы один параметр';return}
 if(!(span>0)||start<0||end>endTime()){plots.textContent='Проверьте начало и конец периода';return}
 if(span>(seconds?Math.min(90*86400000,seconds*3000000):172800000)){plots.textContent='Сократите период или увеличьте интервал усреднения. Максимальный период — 90 суток.';return}
 if(seconds*1000>=span)$('#rangeHint').textContent='Одна средняя точка за период. Для линии уменьшите интервал.'
 const rangeKey=[start,end,seconds].join(':')
 if(flight&&flight.key!==rangeKey){flight.req.abort();flight=null}
 const current=()=>seq===sequence&&work.isConnected
 if(flight){
  status.textContent='Загрузка данных…'
  try{await flight.task}catch{}
  if(!current())return
 }
 const req=trendRequest=new AbortController()
 const loaded={},missing=[],key=n=>[n,start,end,seconds].join(':')
 for(const n of tanks){
 const hit=trendCache.get(key(n))
 if(hit&&hit.until>Date.now())loaded[n]=hit.rows
 else missing.push(n)
 }
 try{
 if(missing.length){
 status.textContent='Загрузка данных…'
 if(!plots.querySelector('svg'))plots.textContent='Загрузка показаний…'
 const entry=flight={key:rangeKey,req}
 entry.task=(async()=>{
 const query=missing.map(n=>'tank='+n).join('&')
 const r=await fetch('/api/trends?compact=true&'+query+'&start='+start+'&end='+end+'&seconds='+seconds,{signal:req.signal})
 if(!r.ok)throw Error()
 const rows=await r.json()
 if(!work.isConnected||req.signal.aborted)return
 Object.assign(loaded,collectTrends(rows,missing,start))
 for(const n of missing)if(loaded[n].some(channel=>channel.length))rememberTrend(key(n),loaded[n])
 })().finally(()=>{if(flight===entry)flight=null})
 await entry.task
 if(!current()||req.signal.aborted)return
 status.textContent=''
 }
 if(!tanks.some(n=>loaded[n].some(channel=>channel.length))){plots.textContent='За этот период данных нет';return}
 const beforePaint=performance.now()
 drawTrends(plots,tanks,loaded,selected,start,end,seconds*1000)
 requestAnimationFrame(()=>requestAnimationFrame(()=>{
 if(current()&&role==='engineer')status.textContent=(missing.length?'Загрузка '+Math.round(beforePaint-began)+' мс':'Из памяти')+' · график '+Math.round(performance.now()-beforePaint)+' мс'
 }))
 }catch(e){if(!current()||req.signal.aborted)return;status.textContent='';plots.textContent='Не удалось построить графики. Повторите запрос.'}
 }
}
function drawTrends(plots,tanks,loaded,params,start,end,bin){
 const series=[],selected=[],colors=[],names=['Верхняя','Нижняя','Уровень']
 const multi=tanks.length>1
 tanks.forEach((n,j)=>{
 const values=loaded[n]
 values.forEach((arr,k)=>{
 const i=j*3+k
 series[i]=arr
 colors[i]=multi?trendColors[active.indexOf(n)]:['#1565c0','#cf5310','#008573'][k]
 if(params.includes(k))selected.push(i)
 })
 })
 const x=t=>68+892*(t-start)/(end-start)
 const midpoint=t=>t+Math.min(bin,end-t)/2
 const clock=t=>new Date(t).toLocaleTimeString('ru-RU').slice(0,5)
 const day=t=>new Date(t).toLocaleDateString('ru-RU').slice(0,5)
 const legend=i=>`<span style="color:${colors[i]}">● ${names[i%3]}</span>`
 const scales={}
 function chart(ids,title){
 const cols=selected.filter(i=>ids.includes(i%3))
 if(!cols.length)return ''
 let min=Infinity,max=-Infinity
 for(const i of cols)for(const r of series[i])if(r.value!=null){if(r.value<min)min=r.value;if(r.value>max)max=r.value}
 if(!Number.isFinite(min))return '<div class="plot"><b>'+title+'</b><p>Нет достоверных показаний</p></div>'
 const step=Math.max(0.5,Math.ceil((max-min)*.6)/2)
 const mid=Math.round((max+min)/step)/2*step
 const y=v=>109-(v-mid)*42/step
 function path(i){
 scales[i]=y
 let last=null,d='',dots=''
 let bucket=-1,lo=null,hi=null,prev=null
 const dense=series[i].length>2200
 const flush=()=>{if(!lo)return
 if(lo===hi)point(lo)
 else if(lo.at<hi.at){point(lo);point(hi)}else{point(hi);point(lo)}
 lo=hi=null}
 for(const r of series[i]){
 if(r.value==null){flush();last=0;prev=null;continue}
 if(!dense){point(r);continue}
 const b=Math.floor(x(midpoint(r.at)))
 if(prev&&r.at-prev.at>(bin||35000)){flush();last=0}
 if(b!==bucket){flush();bucket=b}
 if(!lo||r.value<lo.value)lo=r
 if(!hi||r.value>hi.value)hi=r
 prev=r
 }
 flush()
 function point(r){
 const xx=x(midpoint(r.at)).toFixed(2),yy=y(r.value).toFixed(2)
 d+=(!last||(!dense&&r.at-last>(bin||35000))?'M':'L')+xx+' '+yy
 if(series[i].length<=100&&tanks.length<=5)dots+='<circle cx="'+xx+'" cy="'+yy+'" r="3.5"/>'
 last=r.at
 }
 return '<g fill="'+colors[i]+'"><path fill="none" stroke="'+colors[i]+'" stroke-width="2.5" stroke-linejoin="round" stroke-dasharray="'+(i%3===1?'9 5':'none')+' " d="'+d+'"/>'+dots+'<circle data-probe="'+i+'" r="5.5" stroke="white" stroke-width="2"/></g>'
 }
 return `<div class="plot"><div class="trendTitle"><b>${title}</b>${multi?(ids.includes(0)?[params.includes(0)?'━ Верхняя':'',params.includes(1)?'┄ Нижняя':''].join('   '):''):cols.map(legend).join('')}</div><svg viewBox="0 0 1000 248" preserveAspectRatio="none">
 ${Array.from({length:5},(_,i)=>`<path d="M68 ${25+i*42}H960" stroke="#d3dce6" stroke-dasharray="4 4"/><text x="55" y="${30+i*42}" text-anchor="end">${+(mid+(2-i)*step).toFixed(2)}</text>`).join('')}
 ${Array.from({length:7},(_,i)=>{const t=start+(end-start)*i/6;return `<path d="M${x(t)} 25V193" stroke="#d3dce6" stroke-dasharray="4 4"/><text x="${x(t)}" y="218" text-anchor="middle">${clock(t)}</text><text x="${x(t)}" y="238" text-anchor="middle">${day(t)}</text>`}).join('')}
 ${cols.map(path).join('')}<line y1="18" y2="195" stroke="#344659" stroke-dasharray="4 3"/></svg></div>`
 }
 plots.innerHTML='<div id="trendValues"></div>'+chart([0,1],'Температура, °C')+chart([2],'Уровень, %')
 const probes=[...plots.querySelectorAll('[data-probe]')].reduce((a,p)=>{a[p.dataset.probe]=p;return a},{})
 const display=plots.querySelector('#trendValues')
 display.classList.toggle('multi',multi)
 const spans={}
 display.innerHTML='<b id="trendTime"></b>'+tanks.map((n,j)=>'<div class="tankLegend" style="--ink:'+colors[3*j]+'">'+(multi?'<b>№ '+n+'</b>':'')+params.map(k=>'<span>'+(multi?['Верх','Низ','Ур.'][k]:legend(k))+' <b data-reading="'+(3*j+k)+'"></b></span>').join('')+'</div>').join('')
 display.querySelectorAll('[data-reading]').forEach(el=>spans[el.dataset.reading]=el)
 let lastAt
 const cursor=plots.querySelectorAll('line'),timeBox=display.querySelector('#trendTime')
 function read(t){
 const at=bin?start+Math.floor((Math.min(t,end-1)-start)/bin)*bin:t
 if(at===lastAt)return;lastAt=at
 const xx=x(midpoint(at))
 cursor.forEach(l=>{for(const k of ['x1','x2'])l.setAttribute(k,xx)})
 const until=Math.min(end,at+bin)
 const time=bin?day(at)+' '+clock(at)+' – '+(day(until)!==day(at)?day(until)+' ':'')+clock(until):when(at)
 timeBox.textContent=time;selected.forEach(i=>{
 const r=previous(series[i],at)
 const valid=r&&r.value!=null&&(bin?r.at===at:at-r.at<=35000)
 const marker=probes[i]
 if(marker){
 marker.style.display=valid?'':'none'
 if(valid){marker.setAttribute('cx',xx);marker.setAttribute('cy',scales[i](r.value))}
 }
 const v=valid?r.value.toFixed(bin?2:1).replace('.',',')+(i%3===2?' %':' °C'):'нет данных'
 if(spans[i].textContent!==v)spans[i].textContent=v
 })
 }
 plots.querySelectorAll('svg').forEach(svg=>{svg.onpointerdown=svg.onpointermove=e=>{const r=svg.getBoundingClientRect();read(start+Math.max(0,Math.min(1,((e.clientX-r.left)*1000/r.width-68)/892))*(end-start))}})
 read(end)
}
mode=+(localStorage.view||0)
sync().then(()=>{goLive();navigate(location.hash==="#trends"?2:location.hash==="#admin"?5:location.hash==="#limits"?4:0)})
setInterval(async()=>{
 const oldUser=user,oldTrips=alerts.map(t=>t.id).join();const prev=JSON.stringify([user,role,acks,ready,live.health]);await sync()
 if(index===5&&oldUser!==user)navigate(5)
 if(archive!==null)return
 sample();render()
 if(d.open&&current)showTank(current)
 if(index===3)diag()
 if(index===4&&oldUser!==user&&!dirty)settings()
 if(index===1&&!historyMode&&(prev!==JSON.stringify([user,role,acks,ready,live.health])||oldTrips!==alerts.map(t=>t.id).join())){
 const ids=[...page.querySelectorAll('input:checked')].map(e=>e.value),comment=$('#note')?.value
 logPage();page.querySelectorAll('input[type=checkbox]').forEach(x=>x.checked=ids.includes(x.value))
 if($('#note'))$('#note').value=comment||''
 }else if(index===1&&!historyMode){
  const values=new Map(alerts.map(a=>[String(a.id),a]))
  for(const row of page.querySelectorAll('tr[data-event]')){
   const a=values.get(row.dataset.event)
   if(a&&row.cells[4].textContent!==a.value)row.cells[4].textContent=a.value
   if(a&&row.cells[3].textContent!==a.msg)row.cells[3].textContent=a.msg
  }
 }
},10000)





















