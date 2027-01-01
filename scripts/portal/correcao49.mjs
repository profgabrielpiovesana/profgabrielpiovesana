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
      placar.textContent='Escolha a questão para conferir a correção.';
      const seletor=document.createElement('select');
      seletor.setAttribute('aria-label','Questão');
      dados.forEach((_,i)=>seletor.add(new Option('Questão '+(i+1)+' de '+dados.length,i)));
      const linha=document.createElement('section');
      itens.append(seletor,linha);
      let versao=0;
      async function exibir() {
        const turno=++versao;
        const ativa=()=>vigente() && turno===versao;
        const indice=seletor.selectedIndex;
        const video=document.createElement('div');
        video.textContent='Ainda não há vídeo disponível para esta questão.';
        const ver=document.createElement('button');
        ver.textContent='Ver resposta correta';
        ver.setAttribute('aria-expanded','false');
        const painel=document.createElement('aside');
        linha.replaceChildren(video,ver,painel);
        ver.onclick=async()=>{
          if (painel.childElementCount) {
            painel.replaceChildren();
            ver.textContent='Ver resposta correta';
            ver.setAttribute('aria-expanded','false');
            return;
          }
          ver.disabled=true;
          try {
            const item=await consultar(indice+1);
            if (!ativa() || !item) return;
            const img=document.createElement('img');
            img.src='data:image/webp;base64,'+item.imagem;
            img.alt='Enunciado da questão '+(indice+1);
            const resposta=document.createElement('p');
            resposta.setAttribute('role','status');
            resposta.textContent=item.alternativas?'✓ Alternativa correta: ':'✓ Resposta: ';
            mostrarResposta(resposta,item.resposta);
            painel.append(img,resposta);
            ver.textContent='Ocultar resposta';
            ver.setAttribute('aria-expanded','true');
          } catch {
            if (ativa()) ver.textContent='Tentar novamente';
          } finally { ver.disabled=false; }
        };
        const aula=dados[indice].aula;
        if (!aula) return;
        video.textContent='Carregando vídeo…';
        try {
          // A leitura pela sessão do aluno preserva a política de acesso às aulas.
          const {data,error}=await client.from('aulas_portal').select('youtube_id')
            .eq('id',aula).eq('publicado',true).maybeSingle();
          if (!ativa()) return;
          if (error || !/^[a-zA-Z0-9_-]{11}$/.test(data?.youtube_id || '')) throw Error();
          const frame=document.createElement('iframe');
          frame.title='Resolução em vídeo da questão '+(indice+1);
          frame.allowFullscreen=true;
          frame.referrerPolicy='strict-origin-when-cross-origin';
          frame.src='https://www.youtube-nocookie.com/embed/'+data.youtube_id;
          video.replaceChildren(frame);
        } catch {
          if (ativa()) video.textContent='Vídeo indisponível no momento.';
        }
      }
      seletor.onchange=exibir;
      await exibir();
    } catch {
      if (vigente()) placar.textContent='Não foi possível carregar a correção. Abra o código novamente.';
    }
  }
  return {abrir,fechar};
}
