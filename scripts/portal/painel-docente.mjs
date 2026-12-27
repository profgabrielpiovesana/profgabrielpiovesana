const paths={
menu:'M3 5h18M3 12h18M3 19h18',home:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
people:'M15 21v-2a6 5 0 0 0-12 0v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 3 0 7M18 15q4 1 3 6',
doc:'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6M9 16h5',book:'M12 6Q8 2 2 4v15q6-2 10 1 4-3 10-1V4q-6-2-10 2v14',
cal:'M3 5h18v16H3zM7 3v5M17 3v5M3 11h18M8 16h2M14 16h2',folder:'M2 5h8l3 3h9v12H2z',video:'M2 5h14v14H2zM16 10l6-4v12l-6-4',
cash:'M2 5h20v14H2zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M5 12h1M18 12h1',
bell:'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zM10 21h4',sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2M12 21v2M1 12h2M21 12h2M4 4l2 2M18 18l2 2M4 20l2-2M18 6l2-2',
plus:'M12 5v14M5 12h14',next:'M9 5l7 7-7 7',clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',user:'M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21q0-14 15-6M20 13v8M16 17h8',
gear:'M3 6h7M14 6h7M3 18h11M18 18h3M3 12h2M9 12h12M10 4h4v4h-4zM5 10h4v4H5zM14 16h4v4h-4z',share:'M4 12l15-8v4M4 12l15 8v-4M7 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0'}
const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="'+paths[k]+'"/></svg>'

const zone = 'America/Sao_Paulo';
const dateKey = d => new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(d);
const money = n => (n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const labels = {'turma-serie':'Por série','turma-ifmg':'IFMG','turma-enem':'ENEM'};
const formats = {definir:'A definir',online:'On-line',presencial:'Presencial'};
export function summarize(invoices, today) {
  let paid=0, open=0, late=0;
  for(const bill of invoices) {
    if(bill.estado==='Paga' && bill.vencimento?.slice(0,7)===today.slice(0,7)) paid+=bill.valor;
    if(bill.estado==='Em aberto') {
      open++;
      if(bill.vencimento<today) late++;
    }
  }
  return {paid,open,late};
}

export function mountDashboard(root,api,client) {
  const $=id=>root.querySelector('#'+id);
  const box=$('gp-summary'), menu=$('gp-menu'), mobile=matchMedia('(max-width: 850px)');
  const expand=value=>{
    menu.setAttribute('aria-expanded',String(value));
    root.classList.toggle('gp-collapsed',!value);
  };
  expand(!mobile.matches);
  mobile.addEventListener('change',()=>expand(!mobile.matches));
  menu.onclick=()=>expand(menu.getAttribute('aria-expanded')!=='true');
  for(const el of root.querySelectorAll('[data-gp-icon]')) el.insertAdjacentHTML('afterbegin',icon(el.dataset.gpIcon));
  $('gp-bell').onclick=()=>{
    const bell=document.querySelector('#portal-notifications');
    bell.open=true;
    bell.querySelector('summary').focus();
    if(mobile.matches) expand(false);
  };
  let version=0, snapshot;
  const jump=page=>root.querySelector('[data-teacher-page="teacher-'+page+'"]').click();
  const render=(students,materials,queue,offers,bills)=>{
    const now=new Date(), today=dateKey(now);
    $('gp-date').textContent=now.toLocaleDateString('pt-BR',{dateStyle:'full',timeZone:zone});
    const pending=queue?.filter(r=>['novo','atendimento'].includes(r.estado));
    const held=queue?.filter(r=>r.estado==='reserva');
    const soon=held?.filter(r=>Date.parse(r.prazo)<=now.getTime()+86400000);
    const confirmed=queue?.filter(r=>r.estado==='confirmado');
    const finance=bills && summarize(bills,today);
    const add=(parent,tag,cls,text)=>{
      const node=document.createElement(tag);
      node.className=cls;
      if(text!=null) node.textContent=text;
      parent.append(node);
      return node;
    };
    box.replaceChildren();
    const stats=add(box,'div','gp-stats');
    function control(parent,path,cls) {
      const el=add(parent,path.startsWith('#')?'a':'button',cls);
      if(el.tagName==='A') el.href='interessados.html'+path;
      else {el.type='button';el.onclick=()=>jump(path)}
      return el;
    }
    function stat(k,label,value,hint,path,color){
      const el=control(stats,path,'gp-card gp-stat');
      const row=add(el,'span','gp-row');
      add(row,'span','gp-icon '+color).innerHTML=icon(k);
      add(row,'span','',label);
      add(el,'b','',value??'—');
      add(el,'small','',value==null?'Consulta indisponível':hint);
    }
    stat('people','Alunos ativos',students.filter(a=>a.ativo).length,'Contas habilitadas','alunos','sky');
    stat('user','Interessados',pending?.length,'Novos e em atendimento','#','purple');
    stat('clock','Reservas',held?.length,(soon?.length??0)+(soon?.length===1?' vence':' vencem')+' em até 24h','#reserva','gold');
    stat('cash','Faturas pagas',finance?money(finance.paid):bills===undefined?'…':null,'Vencimento em '+now.toLocaleDateString('pt-BR',{month:'long',year:'numeric',timeZone:zone}),'payments','green');
    const grid=add(box,'div','gp-grid');
    const card=(parent,title)=>{
      const el=add(parent,'article','gp-card');
      add(el,'h4','',title);
      return el;
    };
    function row(parent,k,title,hint,path,color){
      const el=control(parent,path,'gp-item');
      add(el,'span','gp-icon '+color).innerHTML=icon(k);
      const body=add(el,'span','',title);
      add(body,'small','',hint);
      add(el,'span','gp-arrow').innerHTML=icon('next');
    }
    const tasks=card(grid,'Prazos e pendências');
    if(queue){
      const next=held.slice().sort((a,b)=>Date.parse(a.prazo)-Date.parse(b.prazo))[0];
      row(tasks,'clock','Reservas a vencer',next?'Próxima em '+new Date(next.prazo).toLocaleString('pt-BR',{timeZone:zone,dateStyle:'short',timeStyle:'short'}):'Nenhuma reserva ativa','#reserva','gold');
      row(tasks,'user','Primeiro contato',queue.filter(r=>r.estado==='novo').length+' aguardando atendimento','#','purple');
    }else add(tasks,'p','',queue===undefined?'Consultando reservas…':'Não foi possível consultar reservas.');
    row(tasks,'cash','Cobranças em aberto',finance?finance.open+' em aberto · '+finance.late+(finance.late===1?' vencida':' vencidas'):bills===undefined?'Consultando…':'Abra o financeiro para conferir','payments','green');
    const shortcuts=card(grid,'Acesso rápido');
    row(shortcuts,'doc','Matrículas e propostas',confirmed?confirmed.length+' com confirmação':'Consultar pedidos','#matriculas','sky');
    row(shortcuts,'people','Gerenciar turmas','Integrantes e envios coletivos','turmas','sky');
    row(shortcuts,'folder','Materiais',materials.filter(m=>m.published).length+' publicados · enviar PDF','pdfs','green');
    row(shortcuts,'video','Videoaulas','Organizar temas e aulas','catalog','purple');
    const groups=card(box,'Interesse e vagas por turno');
    if(!offers||!queue) add(groups,'p','',offers===undefined?'Consultando turnos…':'Turnos indisponíveis. Atualize o resumo.');
    else {
      const list=add(groups,'div','gp-groups');
      for(const t of offers.turmas){
        const el=control(list,'#resumo-turnos','gp-group');
        const people=pending.filter(r=>r.turnos?.includes(t.id));
        const count=k=>people.filter(r=>r.contato?.formato===k).length;
        add(el,'b','',(labels[t.modalidade]||'Turma')+' · '+t.turno);
        add(el,'small','',(formats[t.formato]||'A definir')+' · '+t.vagasDisponiveis+' de 5 vagas livres');
        const bar=add(el,'span','gp-bar');
        for(let i=0;i<5;i++) add(bar,'i',i<5-t.vagasDisponiveis?'taken':'');
        add(el,'small','',people.length?'Fila · '+count('presencial')+' presencial · '+count('online')+' on-line · '+count('qualquer')+' flexível':'Sem fila');
      }
    }
  };
  async function update(students,materials){
    snapshot=[students,materials];
    if ($('teacher-home').hidden) return;
    const v=++version;
    const valid=()=>v===version&&!root.hidden;
    let queue, offers, bills;
    const paint=()=>{if(valid())render(students,materials,queue,offers,bills)};
    paint();
    const query=async name=>{
      try{const {data,error}=await client.rpc(name);return error?null:data}
      catch{return null}
    };
    const campaign=Promise.all([query('painel27'),query('ofertas27')]).then(values=>{
      [queue,offers]=values;paint();
    });
    // Limit simultaneous reads and never present a partial amount as the total.
    try{
      const rows=[];
      for(let i=0;i<students.length&&valid();i+=3){
        const batch=await Promise.all(students.slice(i,i+3).map(s=>api.billingPlan(s.user_id)));
        for(const plan of batch) rows.push(...plan.faturas);
      }
      bills=rows;
    }catch{bills=null}
    await campaign;
    paint();
  }
  $('gp-refresh').onclick=async()=>{
    const v=++version;
    try{
      const pair=await Promise.all([api.listStudents(),api.listTeacherMaterials()]);
      if(v===version&&!root.hidden) await update(...pair);
    }catch{if(v===version)box.textContent='Falha ao atualizar. Tente novamente.'}
  };
  return {update, unavailable(){
    version++; snapshot=null; box.textContent='Dados indisponíveis. Recarregue a página para tentar novamente.';
  }, navigate(id){
    if(mobile.matches)expand(false);
    if(id==='teacher-home'&&snapshot)queueMicrotask(()=>{if(snapshot&&!root.hidden)void update(...snapshot)});
    if(!root.hidden)window.scrollTo({top:0,behavior:'instant'});
  },clear(){
    version++;snapshot=null;box.replaceChildren();$('gp-date').textContent='';
  }};
}
