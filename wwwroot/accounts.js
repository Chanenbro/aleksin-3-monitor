let role=null
const roles={viewer:'Просмотр',operator:'Оператор',energy:'Главный энергетик',engineer:'Наладчик',reset:'Смена кода'}
const rights={viewer:'Просмотр показаний, графиков и журнала',operator:'Просмотр, квитирование и настройка порогов',energy:'Права оператора и управление пользователями, кроме наладчиков',engineer:'Права оператора и управление всеми ролями'}
const canOperate=()=>['operator','energy','engineer'].includes(role)
const manages=()=>['energy','engineer'].includes(role)
const pinField=(key,label,required=true)=>`<label>${label}<input type="password" aria-label="${label}" autocomplete="new-password" name="${key}" inputmode="none" maxlength="12" ${required?'required':''}></label>`
function flash(msg){const out=$('#work #msg');if(out)out.textContent=msg}
async function request(path,data){
 try{return await post(path,data)}catch{return null}
}
function admin(tab='users'){
 const work=$('#work')
 if(!user){
 work.innerHTML=`<div class="box account"><h2>Вход в систему</h2><p>Гостевой доступ · только просмотр</p><form><label>Логин<input name="login" maxlength="36" autocomplete="username" required></label>${pinField('pin','Код доступа')}<button class="primary">Войти</button></form><p id="msg" role="status"></p></div>`
 $('#work form').onsubmit=async e=>{
 e.preventDefault();const f=e.target
 const r=await request('login',{name:f.login.value,pin:f.pin.value})
 f.pin.value=''
 if(!r?.ok){flash(r?.status===429?'Повторите через минуту':r?.status===401?'Неверный логин или код':'Нет связи с сервером');return}
 await sync()
 navigate(role==='reset'?5:returnSettings?4:manages()?5:1);returnSettings=false
 }
 return
 }
 if(!manages())tab='code'
 work.innerHTML=`<div class="tools">${manages()?['Пользователи','Журнал действий','Мой код'].map((s,i)=>{const k=['users','audit','code'][i];return `<button class="${tab===k?'primary':''}" onclick="admin('${k}')">${s}</button>`}).join(''):''}<span style="margin-left:auto">${esc(user)} · ${roles[role]}</span><button id="logout">Выйти</button></div><div id="msg" role="status"></div><div id="directory"></div>`
 $('#logout').onclick=async()=>{if(!(await request('logout'))?.ok)return flash('Не удалось выйти');await sync();navigate(5)}
 const area=$('#directory')
 if(tab==='code'){
 area.innerHTML=`<div class="box account"><h2>${role==='reset'?'Замените временный код':'Сменить свой код'}</h2><p>${rights[role]||'До смены кода доступен только просмотр.'}</p><p>От 6 до 12 цифр. Затем войдите заново.</p><form>${pinField('current','Текущий код')}${pinField('newPin','Новый код')}${pinField('repeat','Повторите код')}<button class="primary">Сменить код</button></form></div>`
 $('#directory form').onsubmit=async e=>{
 e.preventDefault();const f=e.target
 if(f.newPin.value!==f.repeat.value)return flash('Коды не совпадают')
 const r=await request('code',{current:f.current.value,pin:f.newPin.value})
 if(!r?.ok)return flash(r?.status===429?'Повторите через минуту':r?.status===401?'Проверьте текущий код':'Нужен новый код из 6–12 цифр')
 await request('logout');await sync();navigate(5);flash('Код изменён. Войдите с новым кодом.')
 }
 }else usersTable(area,tab)
}
async function usersTable(area,tab){
 const r=await fetch('/api/users').catch(()=>null)
 if(!area.isConnected)return
 if(!r?.ok)return flash('Список недоступен. Проверьте права и подключение.')
 const {users,audit}=await r.json()
 if(tab==='audit'){
 area.innerHTML='<div class="sheet"><table><thead><tr><th>Время</th><th>Кто</th><th>Действие</th><th>Учётная запись</th></tr></thead><tbody>'+audit.map(a=>`<tr><td>${when(a.at)}</td><td>${esc(a.actor)}</td><td>${esc(a.action.replace(/operator|engineer|energy|viewer/g,k=>roles[k]))}</td><td>${esc(a.subject)}</td></tr>`).join('')+'</tbody></table></div>'
 return
 }
 area.innerHTML=`<div class="tools"><b>Пользователи · ${users.length}</b><button style="margin-left:auto" class="primary" id="create">+ Добавить пользователя</button></div><div class="sheet"><table><thead><tr><th>ФИО</th><th>Логин</th><th>Роль</th><th>Последний вход</th><th>Статус</th><th></th></tr></thead><tbody>${users.map((m,i)=>`<tr><td>${esc(m.fullName)}</td><td>${esc(m.login)}</td><td>${roles[m.role]}</td><td>${m.last?when(m.last):'—'}</td><td>${!m.enabled?'Отключён':m.reset?'Требуется смена кода':'Активен'}</td><td>${m.login===user?'<button onclick="admin(\'code\')">Мой код</button>':m.role==='engineer'&&role!=='engineer'?'—':'<button data-index="'+i+'">Изменить</button>'}</td></tr>`).join('')}</tbody></table></div>`
 $('#create').onclick=()=>editor(null)
 area.querySelectorAll('[data-index]').forEach(b=>b.onclick=()=>editor(users[+b.dataset.index]))
}
function editor(m){
 flash('')
 const area=$('#directory')
 area.innerHTML=`<div class="box account"><h2>${m?'Изменить пользователя':'Новый пользователь'}</h2><form>
 <label>ФИО<input name="fullName" aria-label="ФИО" maxlength="90" required></label>
 <label>Логин<input name="login" maxlength="36" minlength="2" required ${m?'readonly':''}></label>
 <label>Роль<select name="type">${Object.keys(rights).filter(k=>k!=='engineer'||role==='engineer').map(k=>`<option value="${k}">${roles[k]}</option>`).join('')}</select></label><small id="rights"></small>
 ${pinField('newPin',m?'Новый код':'Код доступа',!m)}${pinField('repeat','Повторите код',!m)}
 <small>6–12 цифр.${m?' Оставьте оба поля пустыми, чтобы сохранить код.':''}</small>
 <label>Активен<input name="enabled" type="checkbox"></label>
 <label>Сменить код при следующем входе<input name="resetCode" type="checkbox"></label>
 <button type="button" onclick="admin()">Отмена</button> <button class="primary">Сохранить</button></form></div>`
 const f=$('#directory form')
 f.fullName.value=m?.fullName||'';f.login.value=m?.login||''
 f.type.value=m?.role||'operator';f.enabled.checked=m?.enabled??true;f.resetCode.checked=m?.reset??true
 f.type.onchange=()=>$('#rights').textContent=rights[f.type.value];f.type.onchange()
 f.onsubmit=async e=>{
 e.preventDefault()
 if(f.newPin.value!==f.repeat.value)return flash('Коды не совпадают')
 if(f.newPin.value&&!/^[0-9]{6,12}$/.test(f.newPin.value))return flash('Код должен содержать 6–12 цифр')
 const r=await request('users',{login:f.login.value,fullName:f.fullName.value,role:f.type.value,pin:f.newPin.value,enabled:f.enabled.checked,reset:f.resetCode.checked,version:m?.version})
 if(!r?.ok)return flash(r?.status===409?'Логин занят или запись изменилась':r?.status===403?'Недостаточно прав':r?.status===401?'Войдите заново':'Проверьте ФИО, логин и код. В логине допустимы буквы, цифры, точка, дефис и подчёркивание.')
 admin();flash('Учётная запись сохранена')
 }
}
