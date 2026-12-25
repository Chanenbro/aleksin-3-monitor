const $=q=>document.querySelector(q), grid=$('article'),d=$('dialog')
const layout=[0,0,0,0,0,0,16,13,10,7,4,1,27,25,23,21,19,0,17,14,11,8,5,2,0,26,24,22,20,0,18,15,12,9,6,3]
const active=layout.filter(n=>n&&![4,5,6,25].includes(n)&&(n<10||n>18)).sort((a,b)=>a-b)
let demoStart=Date.now()
const priority={alarm:0,warning:1}
function compareEvents(a,b){
 return priority[a.severity]-priority[b.severity] || b.startedAt-a.startedAt || a.n-b.n
}
let alerts=[]
function updateEvents(){
 alerts=[]
 if(archive!==null){
  if(cache&&archive>=cache.from&&archive<=cache.to){
   for(const {event:e,ended,ack} of cache.events?.rows||[]){
    if(e.since>archive||ended!=null&&ended<=archive)continue
    alerts.push({id:e.id,n:e.tank,channel:e.channel,severity:e.type==='alarm'?'alarm':'warning',type:e.type,startedAt:e.since,msg:historyMessage(e),value:incidentValue(e),ack:ack&&ack.time<=archive?ack:null})
   }
  }
  alerts.sort(compareEvents)
  return
 }
 if(live.health!=='ok')return
 for(const f of live.faults){
  const n=f.tank,i=f.channel
  alerts.push({id:f.id,n,channel:i,severity:'warning',type:'fault',startedAt:f.since,msg:channels[i]+' · '+quality(n,i),value:'—'})
 }
 for(const t of trips){
 const value=data[t.tank][t.channel]
 alerts.push({id:t.id,n:t.tank,channel:t.channel,severity:t.warning?'warning':'alarm',type:t.warning?'warning':'alarm',startedAt:t.since,msg:channels[t.channel]+(t.side>0?' выше порога':' ниже порога'),value:value+(t.channel===2?' %':'')})
 }
 alerts.sort(compareEvents)
}
function row(a){
 return `<button class="row ${a.type}" onclick="showTank(${a.n})"><b>Чан № ${a.n}</b><span><small>${a.severity==='alarm'?'Авария':'Предупреждение'} · <time datetime="${new Date(a.startedAt).toISOString()}">${new Date(a.startedAt).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'})}</time></small>${a.msg}</span><b>${a.value}</b> ›</button>`
}
function journal(){navigate(1)}
const data={}
let live={health:'loading',latest:[],faults:[]},cache=null,pending=null,signalStatus='',good=0,snapshot={}
const readValue=(v,i)=>v==null?'—':v.toFixed(1).replace('.',',')+(i===2?'':' °C')
const percent=v=>v==='—'?'—':v+' %'
function quality(n,i){
 const r=snapshot[n]?.[i]
 if(!r)return 'Нет данных'
 if((archive??Date.now())-r.at>35000)return 'Нет обновлений'
 return r.value==null?'Ошибка '+r.error:'Есть данные'
}
function group(rows){
 const map={}
 for(const r of rows)((map[r.tank]??=[[],[],[]])[r.channel]).push(r)
 return map
}
function previous(arr,t){
 if(!arr)return null
 let lo=0,hi=arr.length
 while(lo<hi){const mid=(lo+hi)>>1;if(arr[mid].at<=t)lo=mid+1;else hi=mid}
 return arr[lo-1]
}
function sample(){
 const at=archive??Date.now()
 const valid=archive===null||cache&&at>=cache.from&&at<=cache.to
 const source=archive===null?group(live.latest):valid?cache.map:{}
 good=0;let newest=0
 for(const n of active){
 snapshot[n]=[0,1,2].map(i=>previous(source[n]?.[i],at))
 data[n]=snapshot[n].map((r,i)=>{
 if(r)newest=Math.max(newest,r.at)
 if(!r||at-r.at>35000||r.value==null)return '—'
 good++;return readValue(r.value,i)
 })
 }
 stamp=newest?label(newest):'—'
 signalStatus=archive===null?linkProblem():(valid?(good?'':'Нет данных за это время'):pending?'Загрузка архива…':'Архив недоступен')
}
function refreshView(){
 sample();render()
 if(d.open&&current)showTank(current)
 if(index===3)diag()
 if(index===1&&archive!==null)logPage()
}
async function loadArchive(){
 const t=archive
 if(cache&&t>=cache.from&&t<=cache.to){refreshView();return}
 if(pending&&t>=pending.from&&t<=pending.to){refreshView();return}
 pending?.abort.abort()
 const job={from:Math.max(0,t-60000),to:Math.min(Date.now(),t+900000),abort:new AbortController()}
 pending=job;refreshView()
 try{
 const events=loadEvents(job.from,job.to,job.abort.signal)
 const r=await fetch('/api/readings?start='+Math.max(0,job.from-35000)+'&end='+job.to,{signal:job.abort.signal})
 if(!r.ok)throw Error()
 const map=group(await r.json())
 const recorded=await events
 if(job===pending)cache={...job,map,events:recorded}
 }catch{if(job===pending)pause()}
 finally{if(job===pending){pending=null;if(archive!==null)refreshView()}}
}
let mode=0, focusOnly=false
const time=()=>new Date().toLocaleTimeString('ru-RU')
let stamp=time()
let archive=null
const head=$('main>header'),normal=head.innerHTML
const back='<button class="live" onclick="goLive()">К текущим показаниям →</button>'
const localDate=t=>new Date(t-new Date(t).getTimezoneOffset()*60000).toISOString().slice(0,16)
const label=t=>new Date(t).toLocaleString('ru-RU',{dateStyle:'short',timeStyle:'medium'})
let timer=null, speed=60
function pause(){
 clearInterval(timer);timer=null
 if($('#play')) $('#play').textContent='▶ Пуск'
}
function play(){
 if(timer!==null)return pause()
 let last=performance.now(),cursor=archive
 $('#play').textContent='Ⅱ Пауза'
 timer=setInterval(()=>{
 const now=performance.now()
 cursor+=(now-last)*speed;last=now
 if(Math.floor(cursor/1000)>Math.floor(archive/1000))seek(cursor,true)
 },200)
}
function goLive(){
 pause()
 pending?.abort.abort();pending=null;cache=null
 archive=null
 sync().then(()=>{if(archive===null)refreshView()})
 if(d.open)d.close()
 document.body.classList.remove('history')
 head.innerHTML=normal+'<button class="enter" onclick="openArchive()">◷ &nbsp; Архив</button>'
 sample();render()
}
function openArchive(){focusOnly=false;
 document.body.classList.add('history')
 head.innerHTML='<b>◷ &nbsp; АРХИВ</b><time></time><span>Местное время</span>'+back
 $('footer').innerHTML=`<input type="datetime-local" aria-label="Дата и время" required><button onclick="stepTime(-60)">−1 ч</button><button onclick="stepTime(-1)">−1 мин</button><button id="play" onclick="play()">▶ Пуск</button><select aria-label="Скорость воспроизведения" onchange="speed=Number(this.value)">${[1,5,10,30,60,300,600].map(x=>'<option value="'+x+'" '+(x===speed?'selected':'')+'>'+x+'×</option>').join('')}</select><input type="range" min="0" max="1439" aria-label="Минута суток"><button onclick="stepTime(1)">+1 мин</button><button onclick="stepTime(60)">+1 ч</button>`
 const field=$('footer input'),slider=$('footer input[type=range]')
 field.onfocus=pause
 field.onchange=()=>{
 const t=new Date(field.value).getTime()
 if(!field.checkValidity()||!Number.isFinite(t)||t>Date.now()){field.reportValidity();field.value=localDate(archive);return}
 seek(t)
 }
 slider.oninput=()=>seek(new Date(archive).setHours(0,+slider.value,0,0))
 seek(Math.floor(Date.now()/60000)*60000-3600000)
}
function stepTime(m){seek(archive+m*60000)}
function seek(t,playing=false){
 if(!playing)pause()
 archive=Math.floor(Math.min(Date.now(),t)/1000)*1000
 const end=archive>=Math.floor(Date.now()/1000)*1000
 if(end)pause()
 $('#play').disabled=end
 if(end)$('#play').textContent='В конце'
 const now=new Date(),date=new Date(archive),slider=$('footer input[type=range]')
 $('footer input').max=localDate(+now)
 $('footer input').value=localDate(archive)
 slider.max=date.toDateString()===now.toDateString()?now.getHours()*60+now.getMinutes():1439
 slider.value=date.getHours()*60+date.getMinutes()
 $('main time').textContent=label(archive)
 document.querySelectorAll('footer button:not(#play)').forEach((el,i)=>el.disabled=i>=2&&end)
 loadArchive()
}
function vessel(n){
 const off=!data[n], [hi,lo,v]=data[n]||['','',0],y=139-Math.min(100,Math.max(0,parseFloat(String(v).replace(',','.'))||0))*1.14
 return `<div class="vessel"><svg viewBox="0 0 110 164" preserveAspectRatio="none" aria-hidden="true">
 <defs>
 <linearGradient id="steel${n}"><stop stop-color="#677e92"/><stop offset=".14" stop-color="#bbcbd7"/><stop offset=".32" stop-color="#f8fcff"/><stop offset=".65" stop-color="#c5d2dd"/><stop offset=".95" stop-color="#8298ad"/><stop offset="1" stop-color="#526d86"/></linearGradient>
 <linearGradient id="water${n}"><stop stop-color="#006497"/><stop offset=".23" stop-color="#52b6df"/><stop offset=".75" stop-color="#188abe"/><stop offset="1" stop-color="#07577f"/></linearGradient>
 </defs>
 <g fill="url(#steel${n})" stroke="#71899d" stroke-width=".9">
 <rect x="17" y="140" width="12" height="19" rx="2"/><rect x="81" y="140" width="12" height="19" rx="2"/>
 <path d="M7 19 Q55 -1 103 19V142Q55 166 7 142Z"/>
 <path fill="#dbe6ed" d="M11 24Q55 34 99 24V137Q55 155 11 137Z"/>
 ${off||v==='—'?'':`<path fill="url(#water${n})" stroke="none" d="M11 ${y}H99V137Q55 155 11 137Z"/><ellipse fill="#74d2ee" stroke="#2285ae" cx="55" cy="${y}" rx="44" ry="3"/>`}
 <path d="M4 16Q55 27 106 16V23Q55 34 4 23ZM4 136Q55 155 106 136V143Q55 163 4 143Z"/>
 <rect x="40" y="6" width="30" height="8" rx="2"/><rect x="36" y="3" width="38" height="4" rx="2"/>
 </g>
 ${off?'':Array.from({length:11},(_,k)=>`<path stroke="#334e63" stroke-width="1.3" d="M99 ${138-k*11}h-${k%5?5:10}"/>`).join('')}
 </svg>${off?'':`<em>${hi}</em><em>${lo}</em>`}</div>`
}
// Keep SVG nodes intact when the displayed readings have not changed.
const tankViews=new Map()
function render(){
 updateEvents()
 $('#events').innerHTML=`<div class="title">${archive===null?'Активные события':'События в архиве'} <small>${archive===null?(live.health==="ok"?alerts.filter(a=>!acks[a.id??a.n]).length+" без квитирования":"Статус неизвестен"):(archiveNotice()?"—":alerts.length)}</small><button onclick="journal()">Все события →</button></div>`+alerts.slice(0,2).map(row).join('')
 if(!alerts.length)$('#events').insertAdjacentHTML('beforeend','<div class="emptyEvent">'+(archiveNotice()||signalStatus||(archive!==null?'Архив показаний · '+good+' из 42 каналов':'Нет активных событий'))+'</div>')
 if(grid.dataset.mode!==String(mode)){
 $('#modes').innerHTML=['Все параметры','Уровень','Температуры'].map((m,i)=>`<button class="${i===mode?'selected':''}" onclick="mode=${i};render()">${m}</button>`).join('')
 grid.dataset.mode=mode
 }
 layout.forEach((n,j)=>{
 if(!n)return
 const off=!data[n],a=alerts.find(x=>x.n===n)
 let el=tankViews.get(n)?.element
 if(!el){el=document.createElement('button');el.id='t'+n;el.onclick=()=>showTank(n);el.disabled=off;el.style.gridArea=(1+Math.floor(j/12))+'/'+(1+j%12);grid.append(el)}
 const classes='tank '+(a?.msg.startsWith('Уровень')?'levelAlert ':'')+(a?.channel===1?'lowAlert ':'')+(a?.type||'')+(archive===null&&alerts.some(x=>x.n===n&&!acks[x.id??n])?' pending':'')+(!off&&data[n].includes('—')?' missing':'')+(focusOnly&&!a?' dim':'')
 if(el.className!==classes)el.className=classes
 const previousValues=tankViews.get(n)?.values
 const values=data[n]
 if(previousValues && (off ? previousValues.length===0 : values.every((v,i)=>v===previousValues[i])))return
 tankViews.set(n,{element:el,values:off?[]:values.slice()})
 el.innerHTML=`<b>№ ${n}<span></span></b>${vessel(n)}<strong>${off?'Откл.':percent(data[n][2])}</strong>`
 })
 if(archive===null) $('footer').innerHTML=`<span>${signalStatus||'Опрос · 10 с'}</span><span>Обновлено в ${stamp}</span><span>Каналы с данными <b>${good} / 42</b></span><button onclick="focusOnly=!focusOnly;render()">${focusOnly?'Показать все чаны':live.health==='ok'?'Выделить чаны · '+new Set(alerts.map(a=>a.n)).size:'Статус неизвестен'}</button>`
}
function modal(title,body){pause();const focused=d.open?document.activeElement.textContent:null;
 d.innerHTML=`${archive===null?'':'<div class=historyBar>АРХИВ · '+label(archive)+back+'</div>'}<header>${title}<button onclick="d.close()">Закрыть ×</button></header>${body}`
 if(!d.querySelector('.liveStatus'))d.insertAdjacentHTML('afterbegin','<div class="liveStatus" role="status"></div>')
 liveStatus();if(!d.open)d.showModal();else Array.from(d.querySelectorAll("button")).find(b=>b.textContent===focused)?.focus()
}
let current=null;d.onclose=()=>current=null;function showTank(n){current=n;
 const [hi,lo,v]=data[n],items=alerts.filter(x=>x.n===n),idx=active.indexOf(n)
 const notes=items.map(a=>'<p class="'+a.type+'">'+(a.severity==='alarm'?'Авария':'Предупреждение')+' · '+esc(a.msg)+' · '+((archive===null?acks[a.id]:a.ack)?'Квитировано':'Не квитировано')+'</p>')
 snapshot[n].forEach((r,i)=>{
  if(data[n][i]==='—'&&!items.some(a=>a.channel===i&&a.type==='fault'))notes.push('<p class="fault">'+channels[i]+' · '+quality(n,i)+'</p>')
 })
 const status=archive!==null?archiveNotice()||'Архив показаний':signalStatus||(!notes.length?'Без отклонений':'')
 modal('Чан № '+n,`<div class="tankNotes">${notes.join('')}<small>${status?status+" · ":""}${stamp}</small></div><div class="detail">${vessel(n).replaceAll("steel","detailSteel").replaceAll("water","detailWater")}<div>${['Верхняя температура','Нижняя температура','Уровень заполнения'].map((m,i)=>`<p>${m}<b>${[hi,lo,percent(v)][i]}</b></p>`).join('')}</div></div><nav><button onclick="showTank(${active[(idx+13)%14]})">‹ Предыдущий</button><button onclick="d.close();compareTanks=[];tank=${n};navigate(2)">Графики</button><button onclick="showTank(${active[(idx+1)%14]})">Следующий ›</button></nav>`)
}








