// Cálculo PURO das métricas do painel a partir de registos já carregados.
import type {
  AntesDepois,
  Baseline,
  Consulta,
  Documento,
  Factura,
  Metricas,
  PedidoExame,
  Prioridade,
  Tarefa,
} from '../tipos.js';

// Só os campos que o cálculo usa. As linhas completas da base cabem aqui,
// e nos testes basta montar o mínimo.
type PedidoM = Pick<PedidoExame, 'prioridade' | 'estado' | 'solicitadoEm'> & Partial<Pick<PedidoExame, 'id' | 'concluidoEm'>>;
type FacturaM = Pick<Factura, 'estado' | 'emitidaEm'> & Partial<Pick<Factura, 'aprovacao' | 'aprovadaEm'>>;
type TarefaM = Pick<Tarefa, 'tipo' | 'estado' | 'equipa' | 'prazo'> &
  Partial<Pick<Tarefa, 'concluidaEm' | 'escalada' | 'refId' | 'createdAt'>>;
type DocumentoM = Pick<Documento, 'estado'> & Partial<Pick<Documento, 'validacao'>>;
type ConsultaM = Partial<Pick<Consulta, 'chegadaEm' | 'atendidoEm'>>;

export interface EntradaMetricas {
  pedidos?: PedidoM[];
  facturas?: FacturaM[];
  tarefas?: TarefaM[];
  documentos?: DocumentoM[];
  consultas?: ConsultaM[];
  agora?: Date;
  baseline?: Baseline;
}

const media = (xs: number[]): number | null => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const minutos = (a: Date, b: Date): number => (new Date(b).getTime() - new Date(a).getTime()) / 60000;

export function calcularMetricas({
  pedidos = [],
  facturas = [],
  tarefas = [],
  documentos = [],
  consultas = [],
  agora = new Date(),
  baseline,
}: EntradaMetricas): Metricas {
  // Exames
  const concl = pedidos.filter((p) => p.concluidoEm);
  const tempoConcluido = (p: PedidoM): number => minutos(p.solicitadoEm, p.concluidoEm as Date);
  const exames: Metricas['exames'] = {
    total: pedidos.length,
    concluidos: concl.length,
    pendentes: pedidos.filter((p) => !p.concluidoEm && p.estado !== 'cancelado').length,
    tempoMedioMin: media(concl.map(tempoConcluido)),
    porPrioridade: (['urgente', 'normal'] as Prioridade[]).map((prioridade) => {
      const c = concl.filter((p) => p.prioridade === prioridade);
      return { prioridade, concluidos: c.length, tempoMedioMin: media(c.map(tempoConcluido)) };
    }),
  };

  // Facturas
  const decididas = facturas.filter((f) => f.aprovadaEm);
  const auto = decididas.filter((f) => f.aprovacao === 'automatica').length;
  const facturasM: Metricas['facturas'] = {
    total: facturas.length,
    automaticas: auto,
    manuais: decididas.length - auto,
    pendentes: facturas.filter((f) => f.estado === 'pendente-aprovacao').length,
    rejeitadas: facturas.filter((f) => f.estado === 'rejeitada').length,
    autoPct: decididas.length ? (auto / decididas.length) * 100 : null,
    tempoMedioMin: media(decididas.map((f) => minutos(f.emitidaEm, f.aprovadaEm as Date))),
  };

  // Documentos
  const autoDocs = documentos.filter((d) => d.estado === 'validado' && d.validacao === 'automatica').length;
  const revistos = documentos.filter((d) => d.validacao === 'manual').length;
  const docs: Metricas['documentos'] = {
    total: documentos.length,
    emRevisao: documentos.filter((d) => d.estado === 'revisao').length,
    rejeitados: documentos.filter((d) => d.estado === 'rejeitado').length,
    validadosAuto: autoDocs,
    validadosManual: revistos,
    autoPct: documentos.length ? (autoDocs / documentos.length) * 100 : null,
  };

  // Tarefas e gargalos
  const abertas = tarefas.filter((t) => t.estado === 'aberta');
  const atrasada = (t: TarefaM): boolean => t.prazo !== null && new Date(t.prazo) < agora;
  const equipas = [...new Set(tarefas.map((t) => t.equipa))].sort();
  const exameFechadas = tarefas.filter((t) => t.tipo === 'exame' && t.estado === 'concluida');
  const noPrazo = (t: TarefaM): boolean => !!t.concluidaEm && !!t.prazo && new Date(t.concluidaEm) <= new Date(t.prazo);
  const tarefasM: Metricas['tarefas'] = {
    abertas: abertas.length,
    atrasadas: abertas.filter(atrasada).length,
    escaladas: abertas.filter((t) => t.escalada).length,
    slaExamesPct: exameFechadas.length ? (exameFechadas.filter(noPrazo).length / exameFechadas.length) * 100 : null,
    porEquipa: equipas.map((equipa) => {
      const a = abertas.filter((t) => t.equipa === equipa);
      return { equipa, abertas: a.length, atrasadas: a.filter(atrasada).length };
    }),
  };

  // Espera em consultas
  const atendidas = consultas.filter((c) => c.chegadaEm && c.atendidoEm);
  const espera: Metricas['espera'] = {
    atendidas: atendidas.length,
    tempoMedioMin: media(atendidas.map((c) => minutos(c.chegadaEm as Date, c.atendidoEm as Date))),
  };

  // Tempo entre o pedido e a tarefa aparecer à equipa certa
  const pedidoPorId = new Map(pedidos.map((p) => [p.id, p]));
  const encaminhamentos = tarefas.flatMap((t) => {
    const pedido = t.refId ? pedidoPorId.get(t.refId) : undefined;
    return t.tipo === 'exame' && t.createdAt && pedido ? [minutos(pedido.solicitadoEm, t.createdAt)] : [];
  });

  // Antes (linha de base manual, PRESSUPOSTO configurável) vs depois (medido).
  // Só entram processos que o sistema altera de facto. O tempo que o laboratório
  // demora a fazer um exame é trabalho humano e não entra aqui.
  const antesDepois: AntesDepois[] = baseline
    ? [
        {
          id: 'encaminhamento',
          nome: 'Encaminhamento do pedido para a equipa',
          antes: baseline.encaminhamentoMin,
          depois: media(encaminhamentos),
          nota: 'Tempo até a tarefa aparecer à equipa. Por construção, a regra cria-a no instante do pedido.',
        },
        {
          id: 'factura',
          nome: 'Aprovação de facturas',
          antes: baseline.aprovacaoFacturaMin,
          depois: facturasM.tempoMedioMin,
          nota: 'Facturas abaixo do limite são aprovadas na hora.',
        },
        {
          id: 'documento',
          nome: 'Registo de cada documento',
          antes: baseline.registoDocumentoMin,
          depois: documentos.length ? (revistos * baseline.revisaoDocumentoMin) / documentos.length : null,
          nota: 'Estimativa: só os documentos de baixa confiança exigem revisão.',
        },
      ]
    : [];

  return { geradoEm: agora, exames, facturas: facturasM, documentos: docs, tarefas: tarefasM, espera, antesDepois };
}
