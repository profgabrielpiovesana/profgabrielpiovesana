const nomes = {
  'turma-serie':'Acompanhamento por série', 'turma-enem':'Preparatório ENEM', 'turma-ifmg':'Preparatório IFMG',
  online:'Online', presencial:'Presencial', manha:'Manhã', tarde:'Tarde', indefinido:'A definir',
};
function el(tag,text='',cls='') {
  const item=document.createElement(tag);
  item.textContent=text;
  item.className=cls;
  return item;
}
function button(text,fn,primary=false) {
  const b=el('button',text,primary?'btn dark':'btn outline');
  b.type='button';
  b.onclick=fn;
  return b;
}
function picker(label,items) {
  const select=el('select');
  select.setAttribute('aria-label',label);
  select.add(new Option(label,''));
  for(const [id,name] of items) select.add(new Option(name,id));
  return select;
}

export function mountTurmas(root,api,students,onSend,onDestination) {
  const get=id=>root.querySelector('#'+id);
  const form=get('tur-form'),grid=get('tur-grid'),status=get('tur-status'),target=get('tur-target');
  let groups=[],editing=null,epoch=0,saving=false;
  const current=()=>groups.find(g=>g.id===target.value && !g.encerrada_em);
  const recipients=()=>students().filter(s=>s.ativo && current()?.alunos.includes(s.user_id));
  const close=()=>{form.reset();form.hidden=true;editing=null;};
  function edit(t) {
    close();
    editing=t;
    get('tur-heading').textContent=t?'Editar turma':'Nova turma';
    form.elements.modalidade.disabled=!!t;
    if(t) for(const field of ['nome','turno','formato','capacidade','modalidade']) form.elements[field].value=t[field];
    form.hidden=false;
    form.elements.nome.focus();
  }
  async function load(message='') {
    const version=++epoch;
    status.textContent='Atualizando turmas…';
    try {
      const rows=await api.turmas('listar');
      if(version!==epoch)return;
      const old=current();
      groups=rows;
      target.replaceChildren(new Option('Selecione a turma',''));
      for(const t of rows.filter(g=>!g.encerrada_em)) target.add(new Option(t.nome,t.id));
      if(old && rows.some(g=>g.id===old.id && g.versao===old.versao)) target.value=old.id;
      onDestination();
      render();
      status.textContent=old && !target.value ? (message+' A turma mudou. Selecione novamente os destinatários antes de enviar.').trim() : message;
    } catch(e) {if(version===epoch)status.textContent=e.message;}
  }
  async function save(acao,t,fields={},question='') {
    if(saving || (question && !confirm(question)))return;
    const version=epoch;
    saving=true;
    status.textContent='Salvando…';
    try {
      await api.turmas(acao,{id:t?.id,versao:t?.versao,...fields});
      if(version!==epoch)return;
      if(['criar','editar'].includes(acao))close();
      await load('Alterações salvas.');
    } catch(e) {if(version===epoch)status.textContent=e.message;}
    finally {saving=false;}
  }
  function render() {
    grid.replaceChildren();
    const people=new Map(students().map(s=>[s.user_id,s]));
    const identify=id=>people.has(id)?people.get(id).nome:'Conta indisponível';
    for(const t of groups) {
      const closed=!!t.encerrada_em;
      if(closed && !get('tur-closed').checked)continue;
      const card=el('article','','tur-card'),head=el('div','','tur-head');
      head.append(el('h4',t.nome),el('span',closed?'Encerrada':t.alunos.length===t.capacidade?'Lotada':t.alunos.length<3?'Em formação':'Formada','tur-badge'));
      card.append(head,el('small',nomes[t.modalidade]),el('p','Turno · '+nomes[t.turno]+' | Formato · '+nomes[t.formato]),el('small','Horário a definir'));
      if(!closed) {
        const progress=el('progress');
        progress.max=t.capacidade; progress.value=t.alunos.length;
        progress.setAttribute('aria-label','Ocupação da turma');
        card.append(el('p',t.alunos.length+' de '+t.capacidade+' lugares ocupados'),progress);
        const actions=el('div','','actions');
        actions.append(button('Enviar PDF',()=>{
          if(!t.alunos.some(id=>people.get(id)?.ativo)){status.textContent='Inclua um aluno ativo primeiro.';return;}
          target.value=t.id;
          onSend();
        },true),button('Editar',()=>edit(t)),button('Encerrar',()=>save('encerrar',t,{},'Encerrar '+t.nome+'? Os envios anteriores e os contratos serão preservados.')));
        card.append(actions);
        if(t.alunos.length<t.capacidade) {
          const used=new Set(groups.filter(g=>!g.encerrada_em&&g.modalidade===t.modalidade).flatMap(g=>g.alunos));
          const select=picker('Selecionar aluno',students().filter(s=>s.ativo&&!used.has(s.user_id)).map(s=>[s.user_id,s.nome+' · '+s.email]));
          const row=el('div','','tur-row');
          row.append(select,button('Adicionar',()=>select.value?save('adicionar',t,{aluno:select.value}):select.focus()));
          card.append(row);
        }
        for(const aluno of t.alunos) {
          const details=el('details'),person=people.get(aluno);
          details.append(el('summary',identify(aluno)+(person?.ativo?'':' · Inativo')),el('small',person?.email));
          const destinations=groups.filter(d=>!d.encerrada_em&&d.modalidade===t.modalidade&&d.id!==t.id&&d.alunos.length<d.capacidade);
          if(destinations.length&&person?.ativo) {
            const select=picker('Turma de destino',destinations.map(d=>[d.id,d.nome]));
            details.append(select,button('Transferir',()=>{
              const d=destinations.find(g=>g.id===select.value);
              if(!d)return select.focus();
              save('transferir',t,{aluno,destino:d.id,destinoVersao:d.versao},'Transferir '+person.nome+' para '+d.nome+'? Os envios anteriores são mantidos.');
            }));
          }
          details.append(button('Remover da turma',()=>save('remover',t,{aluno},'Remover '+identify(aluno)+' da turma? A conta e os envios anteriores serão mantidos.')));
          card.append(details);
        }
      }
      const history=el('details');
      history.append(el('summary','PDFs enviados ('+t.envios.length+')'));
      if(!t.envios.length)history.append(el('p','Nenhum PDF enviado até agora.'));
      for(const item of t.envios) history.append(el('p',item.titulo),el('small',new Date(item.data).toLocaleString('pt-BR')+' · '+item.alunos.map(identify).join(', ')));
      card.append(history);grid.append(card);
    }
    if(!grid.children.length)grid.append(el('p','Nenhuma turma nesta seleção. Use Nova turma para começar.'));
  }
  form.onsubmit=e=>{
    e.preventDefault();
    const fields=Object.fromEntries(new FormData(form));
    if(!fields.nome.trim()){form.elements.nome.focus();return;}
    save(editing?'editar':'criar',editing,fields);
  };
  get('tur-cancel').onclick=close;
  get('tur-new').onclick=()=>edit(null);
  get('tur-refresh').onclick=()=>{if(!saving)void load();};
  get('tur-closed').onchange=render;
  target.onchange=onDestination;
  return {load,current,recipients,clear(){
    epoch++;groups=[];close();grid.replaceChildren();target.replaceChildren();status.textContent='';
  }};
}
