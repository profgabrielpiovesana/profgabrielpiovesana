import { MODALIDADE_POR_ID } from '../campanhas/dados-oficiais.mjs'

const precos = {
  avulsa:'Avulsa por encontro',
  ...Object.fromEntries(MODALIDADE_POR_ID.individual.faixas.map(f=>['i'+f.encontros,'Individual · '+f.encontros+'× por semana'])),
  serie:'Acompanhamento por série', enem:'Preparatório ENEM', ifmg:'Preparatório IFMG'
}
export const referencia = Object.freeze({
  avulsa:6000, ...Object.fromEntries(MODALIDADE_POR_ID.individual.faixas.map(f=>['i'+f.encontros,f.valor*100])),
  serie:25000, enem:25000, ifmg:25000, indicacao:10,teto:50,irmaos2:5,irmaos3:10,
  org2:5,org3:10,org4:15,minimo:3,maximo:5,prazo:48,julho:20,tolerancia:3,antecedencia:5
})
const campos = [
  ['Valores em reais',precos,5,10000],
  ['Descontos em %',{indicacao:'Por indicação paga',teto:'Máximo por indicações',irmaos2:'Dois irmãos',irmaos3:'Três ou mais irmãos',org2:'Organizador · 2 alunos',org3:'Organizador · 3 alunos',org4:'Organizador · 4 ou mais'},0,99],
  ['Alunos por turma',{minimo:'Mínimo',maximo:'Máximo'},1,100],
  ['Reserva e cobrança',{prazo:'Convite em horas'},1,720],
  ['',{julho:'Reserva de julho (%)'},0,100],
  ['',{tolerancia:'Dias até suspensão por atraso'},0,30],
  ['',{antecedencia:'Dias de antecedência do Pix'},0,28]
]
export function cotacao39(r, plano, {ajuste=null, indicacoes=0, irmaos=1, organizados=0}={}) {
  const base = ajuste ?? r[plano]
  const grupo = ['serie','enem','ifmg'].includes(plano)
  const percentual = plano==='avulsa' ? 0 : Math.max(
    Math.min(r.teto,r.indicacao*indicacoes),
    irmaos>=3?r.irmaos3:irmaos===2?r.irmaos2:0,
    grupo && organizados>=2?r['org'+Math.min(4,organizados)]:0)
  const total = base - Math.round(base*percentual/100)
  return {base,percentual,total,reserva:plano==='avulsa'?0:Math.round(r[plano]*r.julho/100)}
}

export function editor39($,client,moeda,negar) {
  const form=$('tc-form'), ano=$('tc-ano'), versao=$('tc-versao'), salvar=$('tc-salvar')
  const aviso={
    set textContent(texto){
      $('tc-status').textContent=texto
      $('tc-feedback').textContent=texto
    }
  }
  const saida=$('tc-saida'), plano=$('tc-plano')
  const inputs={}
  let pendente=null, historico=[], ativo=null, geracao=0, mudou=false
  for(const [titulo,grupo,min,max] of campos) {
    if(titulo) {
      const h=document.createElement('h3')
      h.textContent=titulo
      $('tc-campos').append(h)
    }
    for(const [chave,nome] of Object.entries(grupo)){
      const label=document.createElement('label')
      label.className='ind-field'
      label.textContent=nome
      const input=document.createElement('input')
      Object.assign(input,{type:'number',min,max,required:true,id:'tc-'+chave,step:grupo===precos?'0.01':'1'})
      label.append(input)
      $('tc-campos').append(label)
      inputs[chave]=input
      if(grupo===precos) plano.add(new Option(nome,chave))
    }
  }
  plano.value='i1'
  function ler(){
    const r=Object.fromEntries(Object.entries(inputs).map(([k,i])=>[k,Math.round(i.valueAsNumber*(k in precos?100:1))]))
    if([1,2,3,4].some(n=>r['i'+n]>r['i'+(n+1)]) || r.minimo>r.maximo || r.indicacao>r.teto || r.irmaos2>r.irmaos3 || r.org2>r.org3 || r.org3>r.org4) return null
    return r
  }
  function simular(){
    const org=$('tc-org')
    org.disabled=org.parentElement.hidden=!['serie','enem','ifmg'].includes(plano.value)
    const r=ler()
    if(!form.checkValidity() || !r) {
      saida.textContent='Confira os limites. Preços individuais e descontos não podem diminuir nas faixas seguintes.'
      return
    }
    const c=cotacao39(r,plano.value,{
      ajuste:$('tc-ajuste').value?Math.round($('tc-ajuste').valueAsNumber*100):null,
      indicacoes:$('tc-ind').valueAsNumber,irmaos:$('tc-irm').valueAsNumber,organizados:$('tc-org').valueAsNumber
    })
    saida.textContent='Base '+moeda(c.base)+' · Desconto '+c.percentual+'% · Total '+moeda(c.total)+
      (plano.value==='avulsa'?' por encontro':' por mês · Reserva opcional de julho sobre a tabela '+moeda(c.reserva))+
      (c.total<500?' · Abaixo do mínimo do Pix':'')
  }
  function preencher(r=historico.find(v=>v.versao===Number(versao.value))?.regras ?? referencia){
    for(const [k,i] of Object.entries(inputs)) i.value=r[k]/(k in precos?100:1)
    mudou=false
    versao.dataset.anterior=versao.value
    simular()
  }
  function travar(b){
    $('tc-edicao').disabled=b
    versao.disabled=b
    salvar.disabled=b
  }
  function limpar(){
    pendente=null
    geracao++
    historico=[]
    ativo=null
    travar(true)
    versao.replaceChildren()
    form.reset()
    ano.disabled=$('tc-abrir').disabled=false
    saida.textContent=aviso.textContent=''
    mudou=false
  }
  async function executar(gravar){
    const destino=ano.valueAsNumber
    if(!ano.reportValidity() || (gravar && ativo!==destino)) return
    const dados={p_ano:destino}
    if(gravar){
      if(!form.reportValidity() || !ler()) {simular();return}
      const ultima=historico[0]?.versao ?? 0
      if(!confirm('Salvar a versão '+(ultima+1)+' de '+destino+' para orçamentos internos? Os contratos e as cobranças permanecem iguais.')) return
      Object.assign(dados,{p_versao:ultima,p_regras:ler()})
      const conteudo=JSON.stringify(dados)
      if(pendente?.conteudo!==conteudo)pendente={conteudo,id:crypto.randomUUID()}
      dados.p_pedido=pendente.id
    } else if(mudou && !confirm('Descartar as alterações não salvas?')) return
    const ticket=++geracao
    travar(true)
    ano.disabled=$('tc-abrir').disabled=true
    aviso.textContent='Aguarde…'
    try{
      const {data,error}=await client.rpc('tabela_comercial39',dados)
      if(ticket!==geracao)return
      if(error)throw error
      pendente=null
      historico=data
      ativo=destino
      $('tc-copiar').hidden=destino===2028
      versao.replaceChildren(...data.map(v=>new Option('Versão '+v.versao+' · '+new Date(v.criado).toLocaleDateString('pt-BR'),v.versao)),new Option('Copiar tabela de 2027',0))
      travar(false)
      preencher()
      aviso.textContent=gravar?'Versão salva para '+ativo+'. Exibindo a versão mais recente ('+data[0].versao+').':data.length?'Tabela de '+ativo+' carregada.':'Ano novo. Use a tabela de 2027 como ponto de partida.'
    } catch(e){
      if(ticket!==geracao)return
      if(e.code==='42501'){negar(e);return}
      aviso.textContent=e.message?.includes('VERSAO_DESATUALIZADA')?'A tabela já foi atualizada. Reabra o ano antes de continuar.':'Operação sem confirmação. Tente de novo com os mesmos valores ou reabra o ano.'
      if(ativo===destino)travar(false)
    } finally {
      if(ticket===geracao)ano.disabled=$('tc-abrir').disabled=false
    }
  }
  $('tc-copiar').onclick=async()=>{
    if(mudou && !confirm('Substituir os valores em edição pelos do ano anterior?'))return
    const ticket=++geracao
    travar(true)
    ano.disabled=$('tc-abrir').disabled=true
    aviso.textContent='Consultando o ano anterior…'
    try {
      const {data,error}=await client.rpc('tabela_comercial39',{p_ano:ativo-1})
      if(ticket!==geracao)return
      if(error)throw error
      if(!data.length){aviso.textContent='Nenhuma versão salva no ano anterior.';return}
      versao.selectedIndex=-1
      preencher(data[0].regras)
      mudou=true
      aviso.textContent='Valores de '+(ativo-1)+' copiados. Salve para criar uma versão de '+ativo+'.'
    } catch(e) {
      if(ticket!==geracao)return
      if(e.code==='42501'){negar(e);return}
      aviso.textContent='Não foi possível consultar o ano anterior.'
    } finally {
      if(ticket===geracao){
        travar(false)
        ano.disabled=$('tc-abrir').disabled=false
      }
    }
  }
  ano.oninput=()=>{travar(true);aviso.textContent='Abra o ano para editar.'}
  $('tc-abrir').onclick=()=>executar(false)
  versao.onchange=()=>{
    if(mudou && !confirm('Descartar alterações não salvas?')){versao.value=versao.dataset.anterior;return}
    preencher()
    aviso.textContent='Salve como nova versão para usar estes valores.'
  }
  form.oninput=e=>{
    if($('tc-campos').contains(e.target)){mudou=true;aviso.textContent='Alterações não salvas.'}
    simular()
  }
  form.onsubmit=e=>{e.preventDefault();executar(true)}
  travar(true)
  return limpar
}
