let lastGoodAt=null,historyMode=false,historyCursor=[null],historyRequest=0
let faultsOnly=false
function linkProblem(){
 if(!ready)return 'Нет связи с сервером'
 if(live.health==='offline')return 'Нет связи с БД'
 if(live.health==='loading')return 'Подключение…'
 if(!live.latest.some(r=>r.value!=null&&Date.now()-r.at<=35000))return 'Нет свежих данных'
 return ''
}
function liveStatus(){
 const problem=linkProblem()
 const events=[...trips,...live.faults]
 const alarms=trips.filter(t=>!t.warning)
 const first=alarms.find(t=>!acks[t.id])||alarms[0]
 const pendingCount=events.filter(t=>!acks[t.id]).length
 const lines=['Сейчас']
 if(problem)lines.push(problem,'Достоверные данные: '+(lastGoodAt?label(lastGoodAt):'нет'))
 if(live.journalFailed)lines.push('Ошибка записи журнала')
 if(first)lines.push((problem?'До потери связи: ':'Аварии: ')+alarms.length,'№ '+first.tank+' · '+channels[first.channel]+(first.side>0?' выше порога':' ниже порога'))
 if(events.length&&live.health==="ok")lines.push('События: '+events.length+' · без квитирования: '+pendingCount)
 if(!problem&&!events.length&&!live.journalFailed)lines.push('Нет активных событий')
 const text=lines.join('\n')
 for(const box of document.querySelectorAll('.liveStatus')){
  if(box.textContent!==text)box.textContent=text
  const level=problem||first||live.journalFailed?'critical':events.length?'warn':'ok'
  if(box.dataset.level!==level)box.dataset.level=level
 }
}
function currentJournal(){
 if(d.open)d.close()
 if(archive!==null)goLive()
 historyMode=false;filter='all';navigate(1)
}
function historyMessage(e){
 return channels[e.channel]+' · '+e.reason+(e.threshold==null?'':' '+String(e.threshold).replace('.',',')+(e.channel===2?' %':' °C'))
}
function incidentValue(e){
 return e.value==null?'—':readValue(e.value,e.channel)+(e.channel===2?' %':'')
}
function archiveNotice(){
 if(archive===null)return ''
 if(!cache||archive<cache.from||archive>cache.to)return pending?'Загрузка архива…':'Архив недоступен'
 if(!cache.events)return 'История событий недоступна'
 if(archive<cache.events.first)return 'На эту дату история событий не велась'
 if(cache.events.more)return 'Показана часть событий · откройте историю'
 return ''
}
async function loadEvents(from,at,signal){
 try{
  const r=await fetch('/api/history?from='+from+'&at='+at,{signal})
  return r.ok?await r.json():null
 }catch{return null}
}
function switchJournal(history){
 historyMode=history;historyCursor=[null];filter='all';logPage()
}
async function historyPage(move=0,before=null){
 if(move>0)historyCursor.push(before)
 if(move<0&&historyCursor.length>1)historyCursor.pop()
 const id=++historyRequest,work=$('#work'),cursor=historyCursor.at(-1),at=archive
 const tools='<div class="tools"><button onclick="switchJournal(false)">'+(at===null?'Активные':'На момент архива')+'</button><button class="primary" onclick="switchJournal(true)">История</button><small>По времени возникновения'+(at===null?'':' · до '+when(at))+'</small></div>'
 work.innerHTML=tools+'<div class="sheet">Загрузка…</div>'
 try{
  const query=new URLSearchParams()
  if(at!==null)query.set('at',at)
  if(cursor)query.set('before',cursor)
  const r=await fetch('/api/history?'+query)
  if(!r.ok)throw Error()
  const {first,rows,more}=await r.json()
  if(!work.isConnected||id!==historyRequest)return
  const body=rows.map(({event:e,ack,ended,endReason})=>{
   const done=ended!=null&&(at===null||ended<=at)
   const acknowledged=ack&&(at===null||ack.time<=at)
   const caption={restart:'Перезапуск',settings:'Изменение порогов',clear:'Снято',lost:'Потеря данных'}[endReason]
   return '<tr><td>'+when(e.since)+'</td><td>№ '+e.tank+'</td><td class="'+e.type+'">'+(e.type==='alarm'?'Авария':'Предупреждение')+'<br>'+esc(historyMessage(e))+'</td><td>'+incidentValue(e)+'</td><td>'+(acknowledged?when(ack.time)+'<br>'+esc(ack.user)+(ack.comment?' · '+esc(ack.comment):''):'—')+'</td><td>'+(done?caption+'<br>'+when(ended):'Не снято')+'</td></tr>'
  }).join('')
  work.innerHTML=tools+'<div class="sheet"><table><thead><tr><th>Возникновение</th><th>Чан</th><th>Событие</th><th>При появлении</th><th>Квитирование</th><th>Завершение</th></tr></thead><tbody>'+body+'</tbody></table>'+(body?'':'<p>'+(at!==null&&at<first?'На эту дату история событий не велась':'Нет записей')+'</p>')+'</div><div class="tools"><button onclick="historyPage(-1)" '+(cursor?'':'disabled')+'>Новее</button><button onclick="historyPage(1,'+(rows.at(-1)?.event.id||0)+')" '+(more?'':'disabled')+'>Старее</button><button onclick="switchJournal(true)">Обновить</button><small>История с '+when(first)+'</small></div>'
 }catch{
  if(id===historyRequest&&work.isConnected)work.innerHTML=tools+'<p>История недоступна. Нажмите «История» для повтора.</p>'
 }
}
function diag(){
 const work=$('#work')
 if(!$('#diagRows')){
  work.innerHTML='<div class="tools"><span id="diagSummary"></span><button id="onlyFaults">Только неисправные</button><button onclick="sync().then(refreshView)">Обновить</button></div><div class="sheet"><table><thead><tr><th>Чан</th><th>Канал</th><th>Параметр</th><th>Показание</th><th>Состояние</th><th>Измерение</th></tr></thead><tbody id="diagRows"></tbody></table><p id="diagEmpty" hidden>Неисправных каналов нет</p></div>'
  $('#diagRows').innerHTML=active.map(n=>channels.map((name,i)=>'<tr><td>№ '+n+'</td><td>'+['TE','TE','LE'][i]+'-'+String(n).padStart(2,'0')+['-H','-L',''][i]+'</td><td>'+name+'</td><td></td><td></td><td></td></tr>').join('')).join('')
  $('#onlyFaults').onclick=()=>{faultsOnly=!faultsOnly;diag()}
 }
 const problem=archive===null?linkProblem():''
 $('#diagSummary').textContent=(problem?problem+' · ':'')+good+' из 42 каналов · '+stamp
 $('#onlyFaults').classList.toggle('primary',faultsOnly)
 $('#onlyFaults').setAttribute('aria-pressed',String(faultsOnly))
 $('#diagEmpty').hidden=!faultsOnly||good!==42
 const rows=$('#diagRows').rows
 active.forEach((n,j)=>data[n].forEach((v,i)=>{
  const row=rows[j*3+i],bad=v==='—',r=snapshot[n][i]
  row.hidden=faultsOnly&&!bad
  const cells=[v+(i===2&&!bad?' %':''),!r&&problem?problem:quality(n,i),r?when(r.at):'—']
  cells.forEach((text,k)=>{if(row.cells[k+3].textContent!==text)row.cells[k+3].textContent=text})
  row.cells[4].classList.toggle('warning',bad)
 }))
}
