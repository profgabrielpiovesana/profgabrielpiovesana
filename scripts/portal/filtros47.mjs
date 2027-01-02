const nomes = {fisica:'Física', matematica:'Matemática', reforco:'Reforço', ampla:'Preparação geral', enem:'ENEM', ita:'ITA', ime:'IME'};
const normal = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const chave = x => JSON.stringify([x.disciplina,x.tema]);
const texto = x => (nomes[x.disciplina] || x.disciplina)+' · '+x.tema;

export function montarFiltros(client,form,submit) {
  const el = id => form.querySelector('#'+id);
  const nav = el('etapas47');
  if (!nav) return null;
  const f = form.elements;
  const paginas = [...form.querySelectorAll('section')];
  const busca = el('busca47');
  const resumo = el('resumo47');
  const selecionados = new Map();
  let temas=[], etapa=0, seq=0, bloqueado=true, valido=false;
  let quantidade=0;
  const total = () => quantidade;
  function pedido() {
    const filtro={tamanho:f.tamanho.value,quantidade:total()};
    for (const k of ['objetivo','tipo','dificuldade']) if (f[k].value) filtro[k]=f[k].value;
    if (selecionados.size || temas.length) filtro.conteudos=selecionados.size?[...selecionados.values()].sort((a,b)=>chave(a).localeCompare(chave(b))):[...temas];
    return {p_blocos:[filtro],p_progressiva:f.progressiva.checked};
  }
  function sync() {
    submit.disabled=bloqueado || !valido || etapa!==2;
    el('avancar47').disabled=!temas.length;
  }
  function ir(i,focar=true) {
    etapa=i;
    paginas.forEach((p,j)=>{
      p.hidden=i!==j;
      nav.children[j].toggleAttribute('aria-current',i===j);
      if (i===j) nav.children[j].setAttribute('aria-current','step');
    });
    el('voltar47').disabled=i===0;
    el('avancar47').hidden=i===2;
    submit.hidden=i!==2;
    if (i===2) {
      const itens=[...selecionados.values()].map(texto);
      const linhas=[
        {pequena:'Pequena',media:'Média',grande:'Grande'}[f.tamanho.value],
        [f.tipo,f.objetivo,f.dificuldade].map(s=>s.selectedOptions[0]?.text).join(' · '),
        itens.length?itens.join(' / '):'Todos os conteúdos disponíveis',
        f.progressiva.checked?'Do mais fácil ao mais difícil':'Ordem variada',
        f.repetir.checked?'Pode incluir questões já recebidas':'Somente questões inéditas',
      ];
      el('detalhes47').replaceChildren(...linhas.map(t=>{
        const p=document.createElement('p'); p.textContent=t; return p;
      }));
    }
    sync();
    if (focar) paginas[i].querySelector('h3').focus();
  }
  function botao(rotulo,acao) {
    const b=document.createElement('button');
    b.type='button'; b.textContent=rotulo; b.onclick=acao;
    return b;
  }
  function marcar(lista,ativo) {
    for (const x of lista) {
      if (ativo) selecionados.set(chave(x),x);
      else selecionados.delete(chave(x));
    }
    render();
    consultar();
  }
  function render() {
    const area=el('temas47');
    const scroll=area.scrollTop;
    const foco=document.activeElement?.dataset.tema;
    const n=selecionados.size;
    el('selecao47').textContent=n?n+(n===1?' tema selecionado':' temas selecionados'):'Sem seleção, entram todos os temas';
    el('limpar47').hidden=!n;
    el('chips47').replaceChildren(...[...selecionados.values()].map(x=>{
      const b=botao(x.tema+' ×',()=>{marcar([x],false); busca.focus();});
      b.setAttribute('aria-label','Remover '+texto(x)); return b;
    }));
    area.replaceChildren();
    const termo=normal(busca.value);
    const visiveis=temas.filter(x=>normal(texto(x)).includes(termo));
    if (!visiveis.length) area.textContent='Nenhum tema encontrado.';
    for (const d of new Set(visiveis.map(x=>x.disciplina))) {
      const grupo=visiveis.filter(x=>x.disciplina===d);
      const todos=grupo.every(x=>selecionados.has(chave(x)));
      const artigo=document.createElement('article');
      const cab=document.createElement('div');
      cab.className='linha47';
      const nome=document.createElement('strong');
      nome.textContent=nomes[d]||d;
      const b=botao((todos?'Desmarcar':'Selecionar')+(termo?' resultados':' todos'),()=>marcar(grupo,!todos));
      b.dataset.tema=d;
      cab.append(nome,b); artigo.append(cab);
      for (const x of grupo) {
        const l=document.createElement('label');
        const c=document.createElement('input');
        c.type='checkbox'; c.dataset.tema=chave(x); c.checked=selecionados.has(chave(x));
        c.onchange=()=>marcar([x],c.checked);
        l.append(c,x.tema); artigo.append(l);
      }
      area.append(artigo);
    }
    area.scrollTop=scroll;
    if (foco) [...area.querySelectorAll('[data-tema]')].find(e=>e.dataset.tema===foco)?.focus({preventScroll:true});
  }
  async function consultar() {
    const atual=++seq;
    valido=false; sync();
    el('consultar47').hidden=true;
    resumo.textContent='Conferindo disponibilidade…';
    try {
      const {data,error}=await client.rpc('previa_lista47',{p_blocos:pedido().p_blocos,p_repetir:f.repetir.checked});
      if (atual!==seq) return;
      if (error || !data) throw Error();
      temas=[...new Map(data.menu.map(({disciplina,tema})=>[chave({disciplina,tema}),{disciplina,tema}])).values()]
        .sort((a,b)=>texto(a).localeCompare(texto(b),'pt-BR'));
      for (const v of new Set(data.menu.flatMap(x=>x.objetivos))) {
        if (![...f.objetivo.options].some(o=>o.value===v)) f.objetivo.add(new Option(nomes[v]||v,v));
      }
      render();
      valido=data.viavel===true;
      quantidade=data.quantidade;
      for (const radio of f.tamanho) {
        radio.parentElement.querySelector('strong').textContent=data.metas[radio.value]+' questões';
      }
      const detalhes=el('distribuicao47');
      detalhes.replaceChildren(...data.distribuicao.map(x=>{
        const linha=document.createElement('li');
        linha.textContent=texto(x)+' — '+x.quantidade+(x.quantidade===1?' questão':' questões');
        return linha;
      }));
      const {minutos_min:min,minutos_max:max}=data;
      const tempo=min && max?' · '+(min===max?min:min+'–'+max)+' min estimados':'';
      const qtd=data.estoques[0];
      const universo=selecionados.size || temas.length;
      const cobertos=Math.min(total(),data.temas_disponiveis);
      const cobertura=universo>1?' · '+cobertos+' de '+universo+' temas nesta lista':'';
      const parcial=valido && quantidade<data.alvo;
      const contagem=parcial
        ? 'Encontramos '+quantidade+' das '+data.alvo+' questões previstas. Você pode continuar ou adicionar outros conteúdos.'
        : qtd+(qtd===1?' disponível':' disponíveis')+' · '+total()+(total()===1?' questão':' questões');
      resumo.textContent=contagem+(valido?tempo+cobertura:' · Ajuste os filtros ou os temas.');
      sync();
    } catch {
      if (atual!==seq) return;
      resumo.textContent='Não foi possível conferir o estoque.';
      el('consultar47').hidden=false;
    }
  }
  [...nav.children].forEach((b,i)=>b.onclick=()=>ir(i));
  el('voltar47').onclick=()=>ir(etapa-1);
  el('avancar47').onclick=()=>ir(etapa+1);
  el('limpar47').onclick=()=>{selecionados.clear(); busca.value=''; render(); consultar(); busca.focus();};
  el('consultar47').onclick=consultar;
  busca.oninput=render;
  busca.onkeydown=e=>{if(e.key==='Enter') e.preventDefault();};
  for (const radio of f.tamanho) radio.onchange=consultar;
  for (const k of ['objetivo','tipo','dificuldade','repetir']) f[k].onchange=consultar;
  return {
    consultar, pedido, total,
    bloquear(v){bloqueado=v; sync();},
    reset(p){
      seq++; bloqueado=true; valido=false; temas=[]; reiniciar();
      quantidade=0;
      el('distribuicao47').replaceChildren();
      const anterior=p?.p_blocos?.[0]?.tamanho?p.p_blocos[0]:null;
      if (anterior) {
        for (const x of anterior.conteudos||[]) selecionados.set(chave(x),x);
        if (anterior.objetivo) f.objetivo.add(new Option(nomes[anterior.objetivo]||anterior.objetivo,anterior.objetivo));
        for (const k of ['objetivo','tipo','dificuldade','tamanho']) f[k].value=anterior[k]??'';
        f.repetir.checked=!!p.p_repetir; f.progressiva.checked=!!p.p_progressiva;
      }
      render(); ir(anterior?2:0,false);
    },
  };
  function reiniciar(){
    selecionados.clear(); form.reset(); f.objetivo.length=1; resumo.textContent='';
  }
}
