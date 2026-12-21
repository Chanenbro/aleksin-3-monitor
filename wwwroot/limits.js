const channels=['Верхняя температура','Нижняя температура','Уровень']
const numbers=Array.from({length:27},(_,i)=>i+1)
let returnSettings=false,source=1,config,dirty=false,section=0,revision=-1,trips=[]
const blank=()=>Array.from({length:6},()=>({enabled:false,low:null,high:null,delay:0,hysteresis:0}))
const changes=r=>r.map((v,i)=>channels[i%3]+' · '+kind(i)+': '+(v.enabled?'вкл.':'выкл.')+' · '+(v.low??'—')+' … '+(v.high??'—')+(i%3===2?' %':' °C')+' · '+v.delay+' с · гист. '+v.hysteresis).join('<br>')
function abandon(){return !dirty||confirm('Отменить несохранённые изменения порогов?')}
async function settings(tab=section){
 if(!abandon())return
 dirty=false;section=tab
 const work=$('#work')
 work.innerHTML='<div class="tools">'+['Пороги сигнализации','История изменений','Экран оператора'].map((name,i)=>`<button class="${i===tab?'primary':''}" onclick="settings(${i})">${name}</button>`).join('')+'</div><div id="limits">Загрузка…</div>'
 if(tab===2){screenSettings();return}
 try{
 const res=await fetch('/api/limits')
 if(!res.ok)throw Error()
 const x=await res.json()
 if(!work.isConnected||section!==tab)return
 config=x
 if(!tab)editLimits()
 else $('#limits').innerHTML=config.history.length?`<table><thead><tr><th>Время / оператор</th><th>Чан</th><th>До</th><th>После</th></tr></thead><tbody>${config.history.slice().reverse().map(c=>`<tr><td>${when(c.time)}<br>${esc(c.user)}</td><td>№ ${c.tank}${c.tank!==c.source?'<br>из № '+c.source:''}</td><td>${changes(c.before)}</td><td>${changes(c.after)}</td></tr>`).join('')}</tbody></table>`:'<p>Изменений пока нет</p>'
 }catch{if(work.isConnected)$('#limits').textContent='Не удалось прочитать настройки. Повторите загрузку.'}
}
function editLimits(message=''){
 const can=canOperate()&&ready&&archive===null
 draft=structuredClone(config.tanks[source]||blank())
 $('#limits').innerHTML=`<div class="bar"><label>Чан <select id="source" onchange="if(abandon()){dirty=false;source=+this.value;editLimits()}else this.value=source">${numbers.map(n=>`<option value="${n}" ${n===source?'selected':''}>№ ${n}</option>`).join('')}</select></label>
 <small>${active.includes(source)?'Подключён':'Нет подключения · настройки сохранятся'}</small>
 ${can?'':archive!==null?'Архив · только просмотр':user?'Только просмотр':'<button onclick="returnSettings=true;navigate(5)">Войти для изменения</button>'}</div>
 ${!can&&archive===null?'<div class="readOnly" role="note">Только просмотр. '+(user?'Для изменения настроек нужна роль оператора или выше.':'Для изменения настроек требуется авторизация.')+'</div>':''}
 <div id="channelTabs"></div>
 <form id="rules" novalidate><fieldset ${can?'':'disabled'}>
 <div id="pairs"></div><details id="more"><summary>Подробнее · задержка и гистерезис</summary><div id="tuning"></div></details>
 ${can?`<details id="copy"><summary>Копировать на другие чаны · все 3 канала и оба уровня <span id="count"></span></summary>
 <div class="bar"><b>Копировать все три канала</b><button type="button" onclick="pick(true)">Все подключённые</button><button type="button" onclick="pick(false)">Снять выбор</button></div>
 <div id="targets">${numbers.filter(n=>n!==source).map(n=>`<label class="${active.includes(n)?'':'offline'}"><input type="checkbox" value="${n}">№ ${n}</label>`).join('')}</div>
 <div class="bar"><small>Серым отмечены неподключённые чаны</small></div></details><div class="bar"><button type="button" onclick="dirty=false;editLimits()">Сбросить правки</button><button class="primary">Сохранить</button></div>
 `:''}</fieldset><div role="status" id="notice"></div></form>`
 drawChannels();$('#notice').textContent=message
 $('#rules').oninput=()=>{dirty=true;countTargets();$('#notice').textContent='Есть несохранённые изменения'}
 $('#rules').onsubmit=saveLimits
}
let draft,channel=0
const kind=i=>i>=3?'Предупреждение':'Авария'
function countTargets(){
 if($('#count'))$('#count').textContent=' · выбрано '+document.querySelectorAll('#targets input:checked').length
}
function drawChannels(){
 const unit=channel===2?'%':'°C'
 $('#channelTabs').innerHTML=channels.map((name,i)=>`<button type="button" aria-pressed="${channel===i}" onclick="channel=${i};drawChannels()">${name}<small>${['Контроль выключен','Только предупреждение','Только авария','Оба уровня включены'][Number(draft[i+3].enabled)+2*Number(draft[i].enabled)]}</small></button>`).join('')
 const field=(i,k,title)=>`<label>${title}<input type="number" step="${k==='delay'?1:'any'}" inputmode="decimal" aria-label="${kind(i)} · ${title}" placeholder="—" value="${draft[i][k]??''}" oninput="draft[${i}]['${k}']=this.value===''?null:this.valueAsNumber"></label>`
 const ids=[channel+3,channel]
 $('#pairs').innerHTML=ids.map(i=>`<div class="pair tier${i>=3?1:2}"><label class="switch"><input type="checkbox" role="switch" ${draft[i].enabled?'checked':''} onchange="draft[${i}].enabled=this.checked;dirty=true;drawChannels()">${kind(i)}</label>${draft[i].enabled?field(i,'low','Ниже, '+unit)+field(i,'high','Выше, '+unit):'<small>Выключено</small>'}</div>`).join('')
 if($('#rules fieldset').disabled && archive===null&&!user){
  document.querySelectorAll('#pairs .switch').forEach((label,j)=>{
   const name=kind(ids[j])
   label.classList.add('locked')
   label.tabIndex=0
   label.setAttribute('role','button')
   label.setAttribute('aria-label',name+' · войти для изменения')
   label.querySelector('input').setAttribute('aria-hidden','true')
   label.onclick=e=>{
    e.preventDefault()
    modal('Требуется авторизация',`<p>Чан № ${source} · ${channels[channel]}</p><p>Чтобы изменить настройку «${name}», войдите как оператор.</p><div class="loginActions"><button onclick="d.close()">Отмена</button><button onclick="d.close();returnSettings=true;navigate(5)">Войти</button></div>`)
   }
   label.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();label.click()}}
  })
 }
 $('#more').hidden=!ids.some(i=>draft[i].enabled)
 $('#tuning').innerHTML=ids.filter(i=>draft[i].enabled).map(i=>`<div class="pair tier${i>=3?1:2}"><b>${kind(i)}</b>${field(i,'delay','Задержка, с')}${field(i,'hysteresis','Гистерезис, '+unit)}</div>`).join('')
}
function pick(all){
 document.querySelectorAll('#targets input').forEach(e=>e.checked=all&&active.includes(+e.value))
 dirty=true;countTargets()
}
async function saveLimits(e){
 e.preventDefault()
 const form=e.target,note=$('#notice')
 const rules=draft
 for(const [i,r] of rules.entries()){
 const fail=text=>{channel=i%3;drawChannels();note.textContent=channels[channel]+' · '+kind(i)+' · '+text;note.scrollIntoView({block:'nearest'})}
 if(!Number.isInteger(r.delay)||r.delay<0||r.delay>2147483647||r.hysteresis==null||r.hysteresis<0){$('#more').open=true;return fail('проверьте задержку и гистерезис')}
 if(i%3===2&&[r.low,r.high].some(x=>x!=null&&(x<0||x>100)))return fail('допустимо от 0 до 100 %')
 if(i>=3&&r.enabled&&rules[i-3].enabled&&r.low!=null&&r.high!=null&&(rules[i-3].low>=r.low||rules[i-3].high<=r.high))return fail('аварийный диапазон должен быть шире предупредительного')
 if(r.enabled&&(r.low===null||r.high===null))return fail('задайте оба порога')
 if(r.low!==null&&r.high!==null){
 if(r.low>=r.high)return fail('нижний порог должен быть меньше верхнего')
 if(r.hysteresis*2>=r.high-r.low)return fail('гистерезис должен быть меньше половины диапазона')
 }
 }
 const targets=[source,...[...form.querySelectorAll('#targets input:checked')].map(el=>+el.value)]
 if(targets.length>1&&!confirm('Сохранить чан № '+source+' и заменить оба уровня для всех трёх каналов у чанов № '+targets.slice(1).join(', ')+'?'))return
 $('#source').disabled=true
 form.querySelector('fieldset').disabled=true
 const r=await post('limits',{revision:config.revision,source,targets,rules}).catch(()=>null)
 if(!r?.ok){
 $('#source').disabled=false;form.querySelector('fieldset').disabled=false
 note.textContent=r?.status===409?'Настройки уже изменены. Откройте раздел заново.':r?.status===401?'Требуется повторный вход':'Не сохранено. Проверьте параметры и подключение.'
 return
 }
 await sync();sample();render()
 if(!form.isConnected)return
 dirty=false;await settings(0)
 if($('#notice'))$('#notice').textContent='Сохранено · чаны № '+targets.join(', ')
}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}})








