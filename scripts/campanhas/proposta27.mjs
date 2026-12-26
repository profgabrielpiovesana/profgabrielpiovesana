import {MODALIDADE_POR_ID} from './dados-oficiais.mjs'
import {CalendarioFeriados,calcularProximoVencimentoNominal,calcularVencimentoEfetivo} from './calendario27.mjs'
const calendario=new CalendarioFeriados({autoCarregarNacionais:true})
const moeda=v=>(v/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const data=s=>s.split('-').reverse().join('/')
const nomes={nenhum:'Sem desconto',indicacao:'Indicação',organizador:'Organização de turma',irmaos:'Irmãos'}
function exigir(ok,msg){if(!ok)throw Error(msg)}
export function calcular({modalidade,frequencia,valorAjustado,indicadosPagos=[],organizadosEmDia=[],irmaos=1}){
 const grupo=['turma-ifmg','turma-enem','turma-serie'].includes(modalidade)
 const tabela=grupo?25000:modalidade==='individual'?MODALIDADE_POR_ID.individual.faixas.find(f=>f.encontros===frequencia)?.valor*100:0
 exigir(tabela>0,'Confira a modalidade e a frequência.')
 const base=typeof valorAjustado==='string'&&!valorAjustado.trim()?tabela:valorAjustado??tabela
 exigir(Number.isSafeInteger(base)&&base>0&&base<=99999999,'Confira o valor ajustado.')
 const n=new Set(organizadosEmDia).size
 const beneficios={nenhum:0,indicacao:Math.min(50,10*new Set(indicadosPagos).size),
  organizador:grupo?Math.min(15,Math.max(0,n-1)*5):0,irmaos:irmaos>=3?10:irmaos===2?5:0}
 const [beneficio,percentual]=Object.entries(beneficios).sort((a,b)=>b[1]-a[1])[0]
 const desconto=Math.round(base*percentual/100)
 exigir(base>desconto,'O total deve ser positivo.')
 const total=base-desconto
 const foraFaixaPix=total<500||total>1000000
 return {tabela,base,beneficio,percentual,desconto,total,foraFaixaPix,requerConferenciaDocente:foraFaixaPix}
}
export function cotar(d,beneficios={}){
 const valores=calcular({...beneficios,modalidade:d.modalidade,frequencia:d.frequencia,valorAjustado:d.valorAjustado})
 exigir(/^2027-\d\d-\d\d$/.test(d.inicio),'Escolha uma data de início em 2027.')
 exigir(d.inicio.slice(5,7)!=='07','Julho é mês de recesso. Escolha outra data.')
 const {vencimentoNominal}=calcularProximoVencimentoNominal(d.inicio)
 const nominal=vencimentoNominal.slice(5,7)==='07'?
 calcularProximoVencimentoNominal(vencimentoNominal,+d.inicio.slice(-2)).vencimentoNominal:vencimentoNominal
 return {valores,competencia:d.inicio.slice(0,7),nominal,proxima:calcularVencimentoEfetivo(nominal,calendario).vencimentoEfetivo}
}
export function resumo(d,plano){
 const v=plano.valores
 const freq=d.modalidade==='individual'?d.frequencia:2
 const linhas=[MODALIDADE_POR_ID[d.modalidade].nomeCurto+' · '+freq+(freq===1?' encontro':' encontros')+' por semana',
  'Início em '+data(d.inicio)+' · '+d.horario,
  'Tabela '+moeda(v.tabela)+(v.base!==v.tabela?' · Ajustado para '+moeda(v.base):''),
  nomes[v.beneficio]+(v.desconto?' · '+v.percentual+'% (−'+moeda(v.desconto)+')':''),
  'Primeira mensalidade de '+data(plano.competencia)+' · '+moeda(v.total)+' via Pix na matrícula',
  'Próximo vencimento previsto em '+data(plano.proxima),
  'A vaga depende da reserva e da confirmação do pagamento integral.']
 if(v.foraFaixaPix)linhas.push('Valor final fora da faixa Pix (R$ 5,00 a R$ 10.000,00) — requer conferência docente antes de emitir Pix.')
 return linhas.join('\n')
}
