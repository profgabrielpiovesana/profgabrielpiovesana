import { calcular } from '../campanhas/proposta27.mjs'
import { MODALIDADE_POR_ID as tabela } from '../campanhas/dados-oficiais.mjs'
import { calcularReservaJulho } from './indicacoes-motor.mjs?v=36'

export function iniciarComercial($, moeda) {
  if (new URLSearchParams(location.search).get('comercial') !== '1') return () => {}
  $('comercial').hidden = false
  document.querySelector('#ind-sidebar [aria-current]')?.removeAttribute('aria-current')
  $('com-link').setAttribute('aria-current', 'page')
  document.querySelector('h1').textContent = document.title = 'Configurações comerciais'
  $('com-avulsa').textContent = tabela.avulsa.precoLabel
  const plano = $('com-plano')
  for (const faixa of tabela.individual.faixas) {
    plano.add(new Option('Individual · ' + faixa.label, String(faixa.encontros)))
  }
  for (const id of ['turma-serie','turma-enem','turma-ifmg']) {
    plano.add(new Option(tabela[id].nome + ' · ' + tabela[id].precoLabel, id))
  }
  const form = $('com-form')
  const ids = id => Array.from({length: $(id).valueAsNumber}, (_, i) => i)
  function simular() {
    const turma = plano.value.startsWith('turma-')
    $('com-org').disabled = $('com-org').parentElement.hidden = !turma
    const total = $('com-total')
    if (!form.checkValidity()) {
      total.textContent = 'Confira os campos da simulação.'
      return
    }
    const r = calcular({
      modalidade: turma ? plano.value : 'individual',
      frequencia: Number(plano.value),
      valorAjustado: $('com-base').value ? Math.round($('com-base').valueAsNumber * 100) : null,
      indicadosPagos: ids('com-ind'),
      irmaos: $('com-irmaos').valueAsNumber,
      organizadosEmDia: turma ? ids('com-org') : []
    })
    total.textContent = 'Base ' + moeda(r.base) + ' · Desconto ' + r.percentual + '% (' +
      moeda(r.desconto) + ') · Mensalidade ' + moeda(r.total) +
      (r.foraFaixaPix ? ' · Fora da faixa do Pix' : '')
  }
  form.onsubmit = e => e.preventDefault()
  form.oninput = simular
  simular()

  return ({planosBase, reservasJulho, alunosMap}) => {
    const reservas = new Map()
    for (const r of reservasJulho) {
      if (Number(r.ano) !== 2027) continue
      const antiga = reservas.get(r.aluno_id)
      if (!antiga || ['paga','emitida'].includes(r.status)) reservas.set(r.aluno_id, r)
    }
    const box = $('com-retornos')
    function listar() {
      box.replaceChildren()
      for (const p of planosBase) {
        if (!p.recesso_julho || ($('com-pendentes').checked && p.retorno_agosto_confirmado)) continue
        const r = reservas.get(p.aluno_id)
        const linha = document.createElement('article')
        const nome = document.createElement('strong')
        nome.textContent = alunosMap.get(p.aluno_id)?.label || 'Cadastro indisponível'
        const julho = document.createElement('span')
        const valor = p.base_confiavel && p.valor_bruto_centavos > 0 && p.valor_bruto_centavos <= 99999999 && p.reserva_julho_pct !== 0
          ? moeda(calcularReservaJulho({baseCentavos:p.valor_bruto_centavos, percentual:p.reserva_julho_pct ?? 20}).reservaCentavos)
          : 'conferir base'
        julho.textContent = r ? 'Reserva ' + r.status + ' · ' + moeda(r.valor_centavos) : 'Sem reserva · ' + valor
        const editar = document.createElement('button')
        editar.type = 'button'
        editar.className = 'btn outline'
        editar.textContent = p.retorno_agosto_confirmado ? 'Agosto confirmado' : 'Revisar retorno'
        editar.disabled = !alunosMap.has(p.aluno_id)
        editar.onclick = () => {
          const campo = $('ind-plano-aluno')
          campo.value = p.aluno_id
          campo.dispatchEvent(new Event('change'))
          $('ind-plano-retorno-agosto').focus()
        }
        linha.append(nome, julho, editar)
        box.append(linha)
      }
      if (!box.childElementCount) box.textContent = 'Nenhum plano com recesso nesta seleção.'
    }
    $('com-pendentes').onchange = listar
    listar()
  }
}
