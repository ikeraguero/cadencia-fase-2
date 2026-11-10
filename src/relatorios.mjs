// Os quatro relatórios. Cada um é UM pipeline de agregação, executado no
// servidor — nenhuma soma ou média é feita em JavaScript.
// Parâmetros de todos: corredor, data inicial, data final.
import { agregar, hoje, isoDe, paraData } from './db.mjs';
import { juntarTextos, normalizarData, traduzirErro } from './crud.mjs';
import * as ui from './ui.mjs';

// data dentro do período, para usar em $filter / $cond
const noPeriodo = (campo, de, ate) => ({ $and: [{ $gte: [campo, de] }, { $lte: [campo, ate] }] });

// divisão que devolve null quando o divisor é zero (o CASE WHEN ... = 0 THEN NULL)
const dividirOuNulo = (dividendo, divisor, casas) => ({
  $cond: [{ $eq: [divisor, 0] }, null, { $round: [{ $divide: [dividendo, divisor] }, casas] }],
});

// R1 — Aderência ao plano: planos × treinadores × cronograma (embutido) × treinos
const R1_ADERENCIA = (idCorredor, de, ate) => [
  { $match: { id_corredor: idCorredor } },
  { $lookup: { from: 'treinadores', localField: 'id_treinador', foreignField: '_id', as: 'tr' } },
  // o realizado: treinos do corredor ligados ao plano, no período
  {
    $lookup: {
      from: 'treinos',
      localField: '_id',
      foreignField: 'id_plano',
      pipeline: [
        { $match: { id_corredor: idCorredor, data_treino: { $gte: de, $lte: ate } } },
        { $group: { _id: null, km: { $sum: '$distancia_km' }, seg: { $sum: '$duracao_seg' } } },
      ],
      as: 'realizado',
    },
  },
  // o prescrito: itens do próprio cronograma que caem no período
  {
    $set: {
      prescrito: { $filter: { input: '$cronograma', cond: noPeriodo('$$this.data_planejada', de, ate) } },
      realizado: { $first: '$realizado' },
    },
  },
  {
    $set: {
      prescritas: { $size: '$prescrito' },
      cumpridas: { $size: { $filter: { input: '$prescrito', cond: { $eq: ['$$this.status', 'Cumprida'] } } } },
      perdidas: { $size: { $filter: { input: '$prescrito', cond: { $eq: ['$$this.status', 'Perdida'] } } } },
      km_previsto: { $round: [{ $sum: '$prescrito.distancia_alvo_km' }, 2] },
      km_realizado: { $round: [{ $ifNull: ['$realizado.km', 0] }, 2] },
      duracao_total_seg: { $ifNull: ['$realizado.seg', 0] },
    },
  },
  { $match: { $or: [{ prescritas: { $gt: 0 } }, { km_realizado: { $gt: 0 } }] } },
  {
    $project: {
      _id: 0,
      plano: '$nome',
      treinador: { $ifNull: [{ $first: '$tr.nome' }, '—'] },
      prescritas: '$prescritas',
      cumpridas: '$cumpridas',
      perdidas: '$perdidas',
      // plano sem cronograma fica sem aderência
      aderencia_pct: dividirOuNulo({ $multiply: ['$cumpridas', 100] }, '$prescritas', 0),
      km_previsto: '$km_previsto',
      km_realizado: '$km_realizado',
      volume_pct: dividirOuNulo({ $multiply: ['$km_realizado', 100] }, '$km_previsto', 0),
      pace_medio_seg: dividirOuNulo('$duracao_total_seg', '$km_realizado', 0),
    },
  },
  // null fica por último na ordem decrescente (o NULLS LAST)
  { $sort: { aderencia_pct: -1, plano: 1 } },
];

// R2 — Desgaste dos equipamentos: equipamentos × treinos (com o array embutido)
const R2_DESGASTE = (idCorredor, de, ate) => [
  { $match: { id_corredor: idCorredor } },
  // cada uso do equipamento: um item do array "equipamentos" de algum treino
  {
    $lookup: {
      from: 'treinos',
      localField: '_id',
      foreignField: 'equipamentos.id_equipamento',
      let: { id: '$_id' },
      pipeline: [
        { $match: { id_corredor: idCorredor } },
        { $unwind: '$equipamentos' },
        { $match: { $expr: { $eq: ['$equipamentos.id_equipamento', '$$id'] } } },
        { $project: { _id: 0, data_treino: 1, km: '$equipamentos.km_atribuidos' } },
      ],
      as: 'usos',
    },
  },
  { $set: { usos_periodo: { $filter: { input: '$usos', cond: noPeriodo('$$this.data_treino', de, ate) } } } },
  { $set: { km_acumulados: { $round: [{ $sum: '$usos.km' }, 2] } } },
  {
    $project: {
      _id: 0,
      equipamento: { $concat: ['$marca', ' ', '$modelo'] },
      tipo: '$tipo',
      km_periodo: { $round: [{ $sum: '$usos_periodo.km' }, 2] },
      treinos_periodo: { $size: '$usos_periodo' },
      km_acumulados: '$km_acumulados',
      vida_util_km: '$vida_util_km',
      desgaste_pct: { $round: [{ $divide: [{ $multiply: ['$km_acumulados', 100] }, '$vida_util_km'] }, 1] },
      km_restantes: { $max: [{ $subtract: ['$vida_util_km', '$km_acumulados'] }, 0] },
      ultimo_uso: { $ifNull: [{ $max: '$usos_periodo.data_treino' }, null] },
      alerta: {
        $switch: {
          branches: [
            { case: '$aposentado', then: 'Aposentado' },
            { case: { $gte: ['$km_acumulados', '$vida_util_km'] }, then: 'Trocar' },
            { case: { $gte: ['$km_acumulados', { $multiply: ['$vida_util_km', 0.8] }] }, then: 'Atenção' },
          ],
          default: 'OK',
        },
      },
    },
  },
  { $sort: { desgaste_pct: -1, equipamento: 1 } },
];

// R3 — Desempenho em provas: inscrições × provas × planos × recordes × treinos
const R3_PROVAS = (idCorredor, de, ate) => [
  { $match: { id_corredor: idCorredor, status: { $ne: 'Cancelado' } } },
  { $lookup: { from: 'provas', localField: 'id_prova', foreignField: '_id', as: 'pv' } },
  { $unwind: '$pv' },
  { $match: { 'pv.data_prova': { $gte: de, $lte: ate } } },
  { $lookup: { from: 'planos', localField: 'id_plano', foreignField: '_id', pipeline: [{ $project: { nome: 1 } }], as: 'pl' } },
  // km treinados no plano de preparação até o dia da prova (sem plano, nada)
  {
    $lookup: {
      from: 'treinos',
      localField: 'id_plano',
      foreignField: 'id_plano',
      let: { id_plano: '$id_plano', data_prova: '$pv.data_prova' },
      pipeline: [
        { $match: { $expr: { $and: [{ $ne: ['$$id_plano', null] }, { $lte: ['$data_treino', '$$data_prova'] }] } } },
        { $group: { _id: null, km: { $sum: '$distancia_km' } } },
      ],
      as: 'preparacao',
    },
  },
  // o recorde do corredor na distância da prova
  {
    $lookup: {
      from: 'recordes',
      localField: 'id_corredor',
      foreignField: 'id_corredor',
      let: { distancia: '$pv.distancia_km' },
      pipeline: [{ $match: { $expr: { $eq: ['$distancia_km', '$$distancia'] } } }],
      as: 'r',
    },
  },
  { $set: { recorde_seg: { $ifNull: [{ $first: '$r.melhor_tempo_seg' }, null] } } },
  { $sort: { 'pv.data_prova': -1 } },
  {
    $project: {
      _id: 0,
      prova: '$pv.nome',
      data_prova: '$pv.data_prova',
      local: { $concat: ['$pv.cidade', '/', '$pv.uf'] },
      distancia_km: '$pv.distancia_km',
      plano_preparacao: { $ifNull: [{ $first: '$pl.nome' }, '—'] },
      km_preparacao: { $round: [{ $ifNull: [{ $first: '$preparacao.km' }, 0] }, 2] },
      numero_peito: '$numero_peito',
      categoria: '$categoria',
      status: '$status',
      tempo_liquido_seg: '$tempo_liquido_seg',
      pace_seg: {
        $cond: [{ $eq: ['$tempo_liquido_seg', null] }, null, { $round: [{ $divide: ['$tempo_liquido_seg', '$pv.distancia_km'] }, 0] }],
      },
      colocacao_geral: '$colocacao_geral',
      colocacao_categoria: '$colocacao_categoria',
      recorde_distancia_seg: '$recorde_seg',
      diferenca_recorde_seg: {
        $cond: [
          { $or: [{ $eq: ['$tempo_liquido_seg', null] }, { $eq: ['$recorde_seg', null] }] },
          null,
          { $subtract: ['$tempo_liquido_seg', '$recorde_seg'] },
        ],
      },
      e_recorde: { $and: [{ $ne: ['$tempo_liquido_seg', null] }, { $eq: ['$tempo_liquido_seg', '$recorde_seg'] }] },
      valor_pago: '$valor_pago',
    },
  },
];

// R4 — Uso e rendimento por percurso: percursos × treinos × tipos de treino
const R4_PERCURSOS = (idCorredor, de, ate) => [
  { $match: { id_corredor: idCorredor } },
  {
    $lookup: {
      from: 'treinos',
      localField: '_id',
      foreignField: 'id_percurso',
      pipeline: [
        { $match: { id_corredor: idCorredor, data_treino: { $gte: de, $lte: ate } } },
        { $lookup: { from: 'tipos_treino', localField: 'id_tipo_treino', foreignField: '_id', as: 'tt' } },
        {
          $project: {
            _id: 0,
            data_treino: 1,
            distancia_km: 1,
            duracao_seg: 1,
            percepcao_esforco: 1,
            pace: { $round: [{ $divide: ['$duracao_seg', '$distancia_km'] }, 0] },
            tipo: { $first: '$tt.nome' },
          },
        },
      ],
      as: 't',
    },
  },
  // só percursos usados no período (o JOIN interno da Fase 1)
  { $match: { 't.0': { $exists: true } } },
  { $set: { km_total: { $round: [{ $sum: '$t.distancia_km' }, 2] } } },
  {
    $project: {
      _id: 0,
      percurso: '$nome',
      terreno: '$terreno',
      ganho_elevacao_m: '$ganho_elevacao_m',
      vezes_utilizado: { $size: '$t' },
      km_total: '$km_total',
      pace_medio_seg: { $round: [{ $divide: [{ $sum: '$t.duracao_seg' }, { $sum: '$t.distancia_km' }] }, 0] },
      melhor_pace_seg: { $min: '$t.pace' },
      esforco_medio: { $round: [{ $avg: '$t.percepcao_esforco' }, 1] },
      ultimo_uso: { $max: '$t.data_treino' },
      // o STRING_AGG(DISTINCT ... ORDER BY ...)
      tipos_praticados: juntarTextos({ $sortArray: { input: { $setUnion: ['$t.tipo'] }, sortBy: 1 } }),
    },
  },
  { $sort: { km_total: -1 } },
];

const RELATORIOS = [
  { chave: 'r1', titulo: 'Estou seguindo meu plano?', colecao: 'planos', pipeline: R1_ADERENCIA,
    descricao: 'O que o plano pedia, e o que você de fato fez.' },
  { chave: 'r2', titulo: 'Quando trocar meu tênis?', colecao: 'equipamentos', pipeline: R2_DESGASTE,
    descricao: 'Quanto cada equipamento já rodou e quanto ainda dá para usar.' },
  { chave: 'r3', titulo: 'Como fui nas minhas provas?', colecao: 'inscricoes', pipeline: R3_PROVAS,
    descricao: 'Seus resultados, com a preparação e a distância para o seu recorde.' },
  { chave: 'r4', titulo: 'Onde eu corro melhor?', colecao: 'percursos', pipeline: R4_PERCURSOS,
    descricao: 'Quais rotas você mais usa e em qual o seu ritmo é melhor.' },
];

const mesesAtras = (n) => {
  const d = hoje();
  d.setUTCMonth(d.getUTCMonth() - n);
  return isoDe(d);
};

export async function menuRelatorios(ctx) {
  for (;;) {
    ui.titulo('Meu desempenho');
    const escolha = await ui.menu(
      'O que você quer saber?',
      RELATORIOS.map((r) => ({ valor: r.chave, rotulo: r.titulo })),
    );
    if (escolha === null) {
      return;
    }

    ui.info('Escolha o período (Enter aceita o sugerido).');
    const de = normalizarData(await ui.perguntar('De', mesesAtras(12))) ?? mesesAtras(12);
    const ate = normalizarData(await ui.perguntar('Até', isoDe(hoje()))) ?? isoDe(hoje());

    try {
      const relatorio = RELATORIOS.find((r) => r.chave === escolha);
      ui.titulo(relatorio.titulo);
      ui.info(relatorio.descricao);
      ui.info(ui.cor.fraco(`${ctx.corredorNome} · de ${ui.dataBr(de)} a ${ui.dataBr(ate)}`));
      const linhas = await agregar(
        relatorio.colecao,
        relatorio.pipeline(ctx.corredorId, paraData(de), paraData(ate)),
      );
      ui.tabela(linhas, { vazio: 'Sem dados nesse período.' });
    } catch (e) {
      ui.erro(traduzirErro(e));
    }
    await ui.pausar();
  }
}

export { RELATORIOS };
