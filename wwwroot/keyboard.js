(()=>{
 const selector='#rules input[type=number],#note,input[type=password],input[name=login],input[name=fullName]'
 const pad=document.createElement('dialog')
 pad.id='keyboard'
 pad.setAttribute('aria-labelledby','keyTitle')
 pad.innerHTML='<div class="keyHead"><b id="keyTitle"></b><button type="button" aria-label="Отменить ввод">×</button></div><input id="keyEdit" inputmode="none" autocomplete="off" spellcheck="false" aria-labelledby="keyTitle"><div id="keyError" role="status"></div><div id="keyRows"></div>'
 document.body.append(pad)
 const edit=pad.querySelector('input'),rows=pad.querySelector('#keyRows'),error=pad.querySelector('#keyError')
 let target=null,numeric,pin,integer,signed,upper,symbols,lang
 const layouts={ru:['йцукенгшщзхъ','фывапролджэ','ячсмитьбюё'],en:['qwertyuiop','asdfghjkl','zxcvbnm'],symbols:['!@#$%^&*()','-_=+.,:;?/','[]{}<>"\'|~№\\']}
 function paint(){
  rows.replaceChildren()
  const line=keys=>{
   const div=document.createElement('div')
   keys.forEach(key=>{
    const button=document.createElement('button')
    button.type='button';button.textContent=key
    button.className=key==='Готово'?'done':key==='Пробел'?'space':key.length>1||'⌫⇧±'.includes(key)?'fn':''
    if(key==='⇧'&&upper)button.classList.add('shift')
    button.onclick=()=>press(key)
    div.append(button)
   })
   rows.append(div)
  }
  if(numeric){
   for(const digits of ['789','456','123'])line([...digits])
   line([integer?'Стереть':',','0','⌫'])
   line([...(signed?['±']:[]),...(integer?[]:['Стереть']),'Готово'])
  }else{
   line([...'1234567890','⌫'])
   for(const row of layouts[symbols?'symbols':lang])line([...(upper&&!symbols?row.toUpperCase():row)])
   line(['⇧',lang==='ru'?'EN':'РУ',symbols?'АБВ':'!#1',',','Пробел','.','Готово'])
  }
 }
 function close(){
  pad.close();target=null;edit.value='';error.textContent=''
 }
 function commit(){
  if(!target?.isConnected||target.matches(':disabled')){close();return}
  let v=edit.value.trim()
  if(numeric&&v){
   v=v.replace(',','.')
   if(!(integer?/^\d+$/:/^-?(?:\d+(?:\.\d*)?|\.\d+)$/).test(v)||(!signed&&v.startsWith('-'))||!Number.isFinite(+v)){
    error.textContent=integer?'Введите только цифры':'Проверьте число';return
   }
   if(!pin)v=String(Number(v))
  }
  if(!numeric)v=edit.value
  const el=target
  close()
  if(el.value!==v){el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))}
 }
 function press(k){
  error.textContent=''
  if(k==='Готово')return commit()
  if(['EN','РУ','⇧','АБВ','!#1'].includes(k)){
   if(k==='⇧'){upper=!upper;symbols=false}
   else if(k==='EN'||k==='РУ'){lang=k==='EN'?'en':'ru';symbols=false}
   else symbols=!symbols
   paint();edit.focus();return
  }
  let a=edit.selectionStart,b=edit.selectionEnd,v=edit.value
  if(k==='Стереть')edit.value=''
  else if(k==='±')edit.value=v.startsWith('-')?v.slice(1):'-'+v
  else{
   if(k==='⌫'){if(a===b&&a)a-=Array.from(v.slice(0,a)).pop().length;k=''}
   if(k==='Пробел')k=' '
   if(numeric&&k===','){
    if(/[.,]/.test(v.slice(0,a)+v.slice(b)))return
    if(a===0||v.slice(0,a)==='-')k='0,'
   }
   if(v.length-b+a+k.length>edit.maxLength)return
   edit.setRangeText(k,a,b,'end')
  }
  edit.focus()
 }
 function open(el){
  target=el;pin=el.type==='password';numeric=pin||el.type==='number'
  integer=pin||el.step==='1'
  signed=numeric&&!integer&&/°C/.test(el.getAttribute('aria-label')||'')&&!/Гистерезис/.test(el.getAttribute('aria-label')||'')
  lang=el.name==='login'?'en':'ru';symbols=upper=false
  pad.className=numeric?'digits':'letters'
  pad.querySelector('b').textContent=pin?(el.getAttribute('aria-label')||'Код доступа'):el.name==='fullName'?'ФИО':el.id==='note'?'Комментарий к событию':el.name==='login'?'Логин':channels[channel]+' · '+el.getAttribute('aria-label')
  edit.type=pin?'password':'text'
  edit.maxLength=el.maxLength>0?el.maxLength:numeric?32:100
  edit.value=numeric?el.value.replace('.',','):el.value
  error.textContent=''
  paint();pad.showModal();edit.focus()
  if(numeric)edit.select()
  else edit.setSelectionRange(edit.value.length,edit.value.length)
 }
 document.addEventListener('pointerdown',e=>{if(e.target.matches(selector))e.target.inputMode='none'},true)
 document.addEventListener('click',e=>{
  if(e.target.matches(selector)&&!e.target.matches(':disabled')&&!e.target.readOnly&&!pad.open)open(e.target)
 })
 pad.querySelector('button').onclick=close
 pad.oncancel=e=>{e.preventDefault();close()}
 pad.onpointerdown=e=>{
  if(e.target.closest('button'))e.preventDefault()
  if(e.target===pad){const r=pad.getBoundingClientRect();if(e.clientY<r.top||e.clientX<r.left||e.clientX>r.right)close()}
 }
 edit.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();commit()}}
 edit.oninput=()=>{error.textContent='';if(pin)edit.value=edit.value.replace(/\D/g,'')}
 new MutationObserver(()=>{if(target&&!target.isConnected)close()}).observe(document.querySelector('#page'),{childList:true,subtree:true})
})()


