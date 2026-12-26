// S1: sete máscaras de 32 meias horas, segunda a domingo, das 06h às 22h.
// Prefixo de 60 caracteres + 140 livres no campo existente de 200.
export const dias=['Segunda','Terça','Quarta','Quinta','Sexta','Sábado','Domingo'];
export const hora=i=>String(6+Math.floor(i/2)).padStart(2,'0')+(i%2?':30':':00');
export function faixas(bits){
  const lista=[];
  for(let i=0;i<32;i++){
    if(bits[i]!=='1')continue;
    const inicio=i;
    while(bits[i+1]==='1')i++;
    lista.push(hora(inicio)+'–'+hora(i+1));
  }
  return lista.join(', ');
}
export function gravarSemana(semana,nota){
  if(!semana.some(bits=>bits.includes('1')))return nota.trim();
  const hex=semana.map(bits=>parseInt(bits,2).toString(16).padStart(8,'0')).join('');
  return 'S1:'+hex+'|'+nota.trim();
}
export function lerSemana(texto){
  const m=/^S1:([0-9a-f]{56})\|([\s\S]*)$/.exec(texto);
  if(!m)return {linhas:[],nota:texto};
  const linhas=[];
  dias.forEach((dia,i)=>{
    const bits=parseInt(m[1].slice(i*8,i*8+8),16).toString(2).padStart(32,'0');
    if(bits.includes('1'))linhas.push(dia+' · '+faixas(bits));
  });
  return {linhas,nota:m[2]};
}
export function instalarSemana(form){
  const box=form.querySelector('#grade-semana');
  if(!box)return;
  const inputs=[];
  for(const dia of dias){
    const linha=document.createElement('details');
    const titulo=document.createElement('summary');
    const resumo=document.createElement('span');
    titulo.append(dia,resumo);
    linha.append(titulo);
    const checks=[];
    inputs.push(checks);
    const atualizar=()=>{resumo.textContent=faixas(bits(checks))||'Selecionar'};
    for(const [nome,a,b] of [['Manhã',0,12],['Tarde',12,24],['Noite',24,32]]){
      const grupo=document.createElement('div');
      grupo.className='semana-faixas';
      const todos=document.createElement('button');
      todos.type='button';
      todos.onclick=()=>{
        const marcar=!checks.slice(a,b).every(c=>c.checked);
        for(const c of checks.slice(a,b))c.checked=marcar;
        atualizar();
      };
      const estado=()=>{todos.textContent=nome+' · '+(checks.slice(a,b).every(c=>c.checked)?'Desmarcar período':'Marcar período')};
      linha.addEventListener('change',estado);
      todos.addEventListener('click',estado);
      form.addEventListener('reset',()=>queueMicrotask(estado));
      grupo.append(todos);
      for(let i=a;i<b;i++){
        const label=document.createElement('label');
        const check=document.createElement('input');
        check.type='checkbox';
        const txt=hora(i)+'–'+hora(i+1);
        check.setAttribute('aria-label',dia+' '+txt);
        const span=document.createElement('span');
        span.textContent=txt;
        label.append(check,span);
        checks.push(check);
        grupo.append(label);
      }
      estado();
      linha.append(grupo);
    }
    linha.addEventListener('change',atualizar);
    form.addEventListener('reset',()=>{linha.open=false;queueMicrotask(atualizar)});
    atualizar();
    box.append(linha);
  }
  function bits(checks){return checks.map(c=>c.checked?'1':'0').join('')}
  return ()=>gravarSemana(inputs.map(bits),form.disponibilidade.value);
}
