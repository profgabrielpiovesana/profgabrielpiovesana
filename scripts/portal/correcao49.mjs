import katex from '../katex/katex.mjs';

function mostrarResposta(p, resposta) {
  for (const [i, trecho] of resposta.split(/\\\((.*?)\\\)/gs).entries()) {
    if (i % 2 === 0) p.append(trecho);
    else {
      const span = document.createElement('span');
      katex.render(trecho, span, {throwOnError:false, trust:false});
      p.append(span);
    }
  }
}

export function montarCorrecao(client) {
  const el = id => document.getElementById(id);
  const modal = el('correcao49');
  const itens = el('itens49');
  const placar = el('placar49');
  let geracao = 0;
  function limpar() {
    geracao++;
    itens.replaceChildren();
    placar.textContent = '';
    el('edicao49').textContent = '';
  }
  function fechar() {
    if (!modal) return;
    if (modal.open) modal.close();
    limpar();
  }
  modal?.addEventListener?.('close', () => { if (!modal.open) limpar(); });

  async function abrir(id) {
    limpar();
    const atual = geracao;
    const vigente = () => atual === geracao && modal.open;
    modal.showModal();
    modal.scrollTop = 0;
    placar.textContent = 'Conferindo seu acesso…';
    async function consultar(pos) {
      const {data,error} = await client.rpc('gabarito_lista49',{p_id:id,p_pos:pos});
      if (!vigente()) return;
      if (error) throw Error();
      if (!data) {
        limpar();
        placar.textContent = 'Gabarito indisponível. Confira se entrou na conta que gerou a lista e se o PDF ainda está disponível.';
      }
      return data;
    }
    try {
      const dados = await consultar(null);
      if (!vigente() || !dados) return;
      el('edicao49').textContent = 'Lista · ' + id.slice(0,8);
      const escolhas = new Map();
      function resumo() {
        const feitas = [...escolhas].filter(([i])=>dados[i].alternativas);
        const certas = feitas.filter(([i,v])=>dados[i].resposta===v).length;
        placar.textContent = dados.length + (dados.length===1?' questão · ':' questões · ') + certas + ' de ' + feitas.length +
          ' objetivas corretas. Marque uma opção ou confira a resposta. Suas marcações duram até fechar.';
      }
      resumo();
      dados.forEach(({alternativas,resposta},i)=>{
        const pos = i+1;
        const linha = document.createElement('section');
        const barra = document.createElement('div');
        const numero = document.createElement('strong');
        numero.textContent = 'Questão ' + String(pos).padStart(2,'0');
        linha.setAttribute('aria-label',numero.textContent);
        barra.append(numero);
        const painel = document.createElement('aside');
        const retorno = document.createElement('p');
        retorno.setAttribute('role','status');
        retorno.hidden = true;
        linha.append(barra,painel,retorno);
        function botao(texto,acao) {
          const b = document.createElement('button');
          b.type='button';
          b.textContent=texto;
          b.onclick=acao;
          barra.append(b);
          return b;
        }
        function revelar() {
          const escolha = escolhas.get(i);
          retorno.hidden=false;
          retorno.textContent = !escolha || escolha==='Não sei' ? 'Resposta: ' :
            escolha===resposta ? 'Acertou! Alternativa ' : 'Você marcou '+escolha+'. Correta: ';
          mostrarResposta(retorno,resposta);
        }
        if (alternativas) {
          const valores = [...'ABCDEFGHIJ'.slice(0,alternativas),'Não sei'];
          const opcoes = valores.map(v=>{
            const b=botao(v,()=>{
              escolhas.set(i,v);
              opcoes.forEach(o=>o.setAttribute('aria-pressed',String(o===b)));
              revelar();
              resumo();
            });
            b.setAttribute('aria-pressed','false');
            return b;
          });
        }
        botao('Ver resposta',revelar);
        const ver = botao('Ver questão',async()=>{
          if (painel.childElementCount) {
            painel.replaceChildren();
            ver.textContent='Ver questão';
            ver.setAttribute('aria-expanded','false');
            return;
          }
          ver.disabled=true;
          try {
            const src=await consultar(pos);
            if (!vigente() || !src) return;
            const img=document.createElement('img');
            img.src='data:image/webp;base64,'+src;
            img.alt='Enunciado da questão '+pos+' da lista em PDF';
            painel.replaceChildren(img);
            ver.textContent='Ocultar questão';
            ver.setAttribute('aria-expanded','true');
            revelar();
          } catch {
            if (vigente()) ver.textContent='Tentar novamente';
          } finally { ver.disabled=false; }
        });
        ver.setAttribute('aria-expanded','false');
        itens.append(linha);
      });
    } catch {
      if (vigente()) placar.textContent='Não foi possível carregar o gabarito. Abra o código novamente.';
    }
  }
  return {abrir,fechar};
}
