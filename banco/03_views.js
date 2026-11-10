// Cadência — Fase 2: views (executar com mongosh, depois do 01_criacao.js)
//
//   mongosh "mongodb://localhost:27017/?directConnection=true" --file banco/03_views.js
//
// Equivale ao sql/03_views.sql. No MongoDB uma view é um pipeline de agregação
// gravado no banco: é consultada como uma coleção (find/aggregate), mas é
// somente leitura e recalculada a cada consulta, como uma VIEW do SQL.

const banco = db.getSiblingDB(typeof NOME_BANCO !== 'undefined' ? NOME_BANCO : 'cadencia');

banco.getCollection('vw_treino_completo').drop();
banco.getCollection('vw_equipamento_uso').drop();

// vw_treino_completo — treino com corredor, tipo, plano, treinador, percurso e
// treino planejado resolvidos, e o pace calculado. Cada $lookup faz o papel de
// um JOIN; os LEFT JOIN da Fase 1 são os $lookup cujo resultado pode vir vazio.
banco.createView('vw_treino_completo', 'treinos', [
  { $lookup: { from: 'corredores', localField: 'id_corredor', foreignField: '_id', as: 'c' } },
  { $lookup: { from: 'tipos_treino', localField: 'id_tipo_treino', foreignField: '_id', as: 'tt' } },
  { $lookup: { from: 'percursos', localField: 'id_percurso', foreignField: '_id', as: 'pc' } },
  // o plano traz junto, do seu cronograma, só o treino planejado deste treino
  {
    $lookup: {
      from: 'planos',
      localField: 'id_plano',
      foreignField: '_id',
      let: { id_planejado: '$id_treino_planejado' },
      pipeline: [
        {
          $project: {
            nome: 1,
            id_treinador: 1,
            planejado: {
              $first: {
                $filter: {
                  input: '$cronograma',
                  cond: { $eq: ['$$this.id_treino_planejado', '$$id_planejado'] },
                },
              },
            },
          },
        },
        { $lookup: { from: 'treinadores', localField: 'id_treinador', foreignField: '_id', as: 'tr' } },
      ],
      as: 'p',
    },
  },
  { $set: { c: { $first: '$c' }, tt: { $first: '$tt' }, pc: { $first: '$pc' }, p: { $first: '$p' } } },
  {
    $project: {
      _id: 0,
      id_treino: '$_id',
      id_corredor: '$id_corredor',
      corredor: '$c.nome',
      data_treino: '$data_treino',
      tipo_treino: '$tt.nome',
      intensidade: '$tt.intensidade',
      distancia_km: '$distancia_km',
      duracao_seg: '$duracao_seg',
      pace_medio_seg: { $round: [{ $divide: ['$duracao_seg', '$distancia_km'] }, 0] },
      percepcao_esforco: '$percepcao_esforco',
      id_plano: '$id_plano',
      plano: { $ifNull: ['$p.nome', null] },
      treinador: { $ifNull: [{ $first: '$p.tr.nome' }, null] },
      id_percurso: '$id_percurso',
      percurso: { $ifNull: ['$pc.nome', null] },
      terreno: { $ifNull: ['$pc.terreno', null] },
      ganho_elevacao_m: { $ifNull: ['$pc.ganho_elevacao_m', null] },
      id_treino_planejado: '$id_treino_planejado',
      distancia_alvo_km: { $ifNull: ['$p.planejado.distancia_alvo_km', null] },
      pace_alvo_seg: { $ifNull: ['$p.planejado.pace_alvo_seg', null] },
      observacao: '$observacao',
      equipamentos: '$equipamentos',
    },
  },
]);
print('  view vw_treino_completo');

// vw_equipamento_uso — quilometragem acumulada e desgaste de cada equipamento,
// somando os km lançados nos treinos que o têm no array "equipamentos".
banco.createView('vw_equipamento_uso', 'equipamentos', [
  {
    $lookup: {
      from: 'treinos',
      localField: '_id',
      foreignField: 'equipamentos.id_equipamento',
      let: { id: '$_id' },
      pipeline: [
        { $unwind: '$equipamentos' },
        { $match: { $expr: { $eq: ['$equipamentos.id_equipamento', '$$id'] } } },
        { $project: { _id: 0, data_treino: 1, km: '$equipamentos.km_atribuidos' } },
      ],
      as: 'usos',
    },
  },
  { $set: { km_acumulados: { $round: [{ $sum: '$usos.km' }, 2] } } },
  {
    $project: {
      _id: 0,
      id_equipamento: '$_id',
      id_corredor: '$id_corredor',
      equipamento: { $concat: ['$marca', ' ', '$modelo'] },
      tipo: '$tipo',
      vida_util_km: '$vida_util_km',
      aposentado: '$aposentado',
      km_acumulados: '$km_acumulados',
      treinos_realizados: { $size: '$usos' },
      desgaste_pct: {
        $round: [{ $multiply: [{ $divide: ['$km_acumulados', '$vida_util_km'] }, 100] }, 1],
      },
      km_restantes: { $max: [{ $subtract: ['$vida_util_km', '$km_acumulados'] }, 0] },
      ultimo_uso: { $max: '$usos.data_treino' },
    },
  },
]);
print('  view vw_equipamento_uso');

print('\nViews criadas.');
