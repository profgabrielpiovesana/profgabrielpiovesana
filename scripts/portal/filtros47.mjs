const nomes = {
  fisica:'Física', matematica:'Matemática', objetiva_simples:'Objetiva', discursiva:'Discursiva',
  reforco:'Reforço', ampla:'Preparação geral', enem:'ENEM', ita:'ITA', ime:'IME',
};
const campos = [
  ['disciplina','Disciplina','Todas'], ['tema','Tema','Todos'], ['tipo','Tipo','Todos'],
  ['dificuldade','Dificuldade','Qualquer nível'], ['objetivo','Objetivo','Todos'],
];

export function montarFiltros(client, form, submit) {
  const area = form.querySelector('#blocos47');
  if (!area) return null;
  const add = form.querySelector('#adicionar47');
  const resumo = form.querySelector('#resumo47');
  const retry = form.querySelector('#consultar47');
  let blocos, menu, seq = 0, bloqueado = true, valido = false;
  const total = () => blocos.reduce((s,b) => s+b.quantidade,0);
  const sync = () => { submit.disabled = bloqueado || !valido; };
  function desenhar() {
    area.replaceChildren(...blocos.map((b,i) => {
      const grupo = document.createElement('fieldset');
      const titulo = document.createElement('legend');
      titulo.textContent = 'Bloco ' + (i+1);
      grupo.append(titulo);
      const opcoes = menu.filter(x => !b.disciplina || x.disciplina === b.disciplina);
      for (const [k,label,vazio] of [['quantidade','Questões'],...campos]) {
        const linha = document.createElement('label');
        linha.textContent = label;
        const sel = document.createElement('select');
        sel.dataset.campo = k;
        const valores = k === 'quantidade' ? [1,2,3,4,5] :
          [...new Set((k==='disciplina'?menu:opcoes).flatMap(x =>
            k==='objetivo'?x.objetivos:x[k==='dificuldade'?'nivel':k]).filter(Boolean))].sort();
        if (vazio) sel.add(new Option(vazio,''));
        if (b[k] && !valores.includes(b[k])) valores.push(b[k]);
        for (const v of valores) sel.add(new Option(k==='dificuldade'?'Nível '+v:nomes[v]||v,v));
        sel.value = b[k] ?? '';
        sel.onchange = () => {
          if (sel.value) b[k] = k==='quantidade'?Number(sel.value):sel.value;
          else delete b[k];
          if (k==='disciplina') {
            delete b.tema;
            desenhar();
            area.children[i].querySelector('[data-campo=disciplina]').focus();
          }
          consultar();
        };
        linha.append(sel);
        grupo.append(linha);
      }
      const saldo = document.createElement('small');
      grupo.append(saldo);
      if (blocos.length>1) {
        const remover = document.createElement('button');
        remover.type='button';
        remover.className='btn outline';
        remover.textContent='Remover bloco '+(i+1);
        remover.onclick=()=>{ blocos.splice(i,1); desenhar(); consultar(); add.focus(); };
        grupo.append(remover);
      }
      return grupo;
    }));
  }
  async function consultar() {
    const atual = ++seq;
    valido = false;
    sync();
    retry.hidden = true;
    add.disabled = total()>=5;
    area.querySelectorAll('small').forEach(el=>el.textContent='');
    if (total()>5) {
      resumo.textContent='Você escolheu '+total()+' questões. Reduza para até 5 por PDF.';
      return;
    }
    resumo.textContent='Conferindo disponibilidade…';
    try {
      const {data,error} = await client.rpc('previa_lista47',{
        p_blocos:structuredClone(blocos), p_repetir:form.elements.repetir.checked,
      });
      if (atual!==seq) return;
      if (error || !data) throw Error();
      if (!area.childElementCount || JSON.stringify(menu)!==JSON.stringify(data.menu)) { menu=data.menu; desenhar(); }
      const insuficiente = data.estoques.some((n,i)=>n<blocos[i].quantidade);
      area.querySelectorAll('small').forEach((el,i)=>{
        const n=data.estoques[i];
        el.textContent=n+' '+(n===1?'disponível':'disponíveis')+' · pedido de '+blocos[i].quantidade;
      });
      valido=data.viavel===true;
      const {minutos_min:min,minutos_max:max}=data;
      const tempo=min && max?' · '+(min===max?min:min+'–'+max)+' min estimados':'';
      resumo.textContent=valido?total()+(total()===1?' questão':' questões')+tempo:
        insuficiente?'Faltam questões. Reduza a quantidade ou ajuste os filtros do bloco.':
        'Os blocos disputam as mesmas questões. Altere um filtro ou reduza a quantidade.';
      sync();
    } catch {
      if (atual!==seq) return;
      resumo.textContent='Não foi possível conferir o estoque.';
      retry.hidden=false;
    }
  }
  retry.onclick=consultar;
  add.onclick=()=>{ blocos.push({quantidade:1}); desenhar(); consultar(); area.lastChild.querySelector('select').focus(); };
  form.elements.repetir.onchange=consultar;
  return {
    consultar,
    bloquear(v){ bloqueado=v; sync(); },
    pedido(){ return {p_blocos:structuredClone(blocos),p_progressiva:form.elements.progressiva.checked}; },
    total,
    reset(p){
      seq++;
      bloqueado=true;
      valido=false;
      menu=[];
      blocos=p?.p_blocos || [{quantidade:3}];
      form.elements.repetir.checked=!!p?.p_repetir;
      form.elements.progressiva.checked=!!p?.p_progressiva;
      area.replaceChildren();
      resumo.textContent='';
      sync();
    },
  };
}
