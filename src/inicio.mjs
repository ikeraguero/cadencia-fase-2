import { agregar, agregarUm, diasDepois, hoje } from './db.mjs';
import * as ui from './ui.mjs';

// soma condicional: o SUM(...) FILTER (WHERE ...) da Fase 1
const somaSe = (condicao, valor) => ({ $sum: { $cond: [condicao, valor, 0] } });

const RESUMO_DA_SEMANA = (idCorredor, dataHoje) => {
  const seteDias = diasDepois(dataHoje, -7);
  const quatorzeDias = diasDepois(dataHoje, -14);
  const naSemana = { $gt: ['$data_treino', seteDias] };
  return [
    { $match: { id_corredor: idCorredor, data_treino: { $gt: quatorzeDias } } },
    {
      $group: {
        _id: null,
        treinos_semana: somaSe(naSemana, 1),
        km_semana: somaSe(naSemana, '$distancia_km'),
        seg_semana: somaSe(naSemana, '$duracao_seg'),
        km_semana_anterior: somaSe({ $lte: ['$data_treino', seteDias] }, '$distancia_km'),
      },
    },
  ];
};

// o cronograma está embutido nos planos: $unwind abre um documento por treino planejado
const PROXIMOS_TREINOS = (idCorredor, dataHoje) => [
  { $match: { id_corredor: idCorredor } },
  { $unwind: '$cronograma' },
  { $replaceWith: '$cronograma' },
  { $match: { status: 'Prescrita', data_planejada: { $gte: diasDepois(dataHoje, -7) } } },
  { $sort: { data_planejada: 1 } },
  { $limit: 4 },
  { $lookup: { from: 'tipos_treino', localField: 'id_tipo_treino', foreignField: '_id', as: 'tt' } },
  { $lookup: { from: 'percursos', localField: 'id_percurso', foreignField: '_id', as: 'pc' } },
  {
    $project: {
      _id: 0,
      data_planejada: '$data_planejada',
      tipo: { $first: '$tt.nome' },
      distancia_alvo_km: '$distancia_alvo_km',
      pace_alvo_seg: '$pace_alvo_seg',
      percurso: { $ifNull: [{ $first: '$pc.nome' }, 'a definir'] },
      em_dias: { $dateDiff: { startDate: dataHoje, endDate: '$data_planejada', unit: 'day' } },
    },
  },
];

// lê da view vw_equipamento_uso
const DESGASTE_DOS_TENIS = (idCorredor) => [
  { $match: { id_corredor: idCorredor, aposentado: false, tipo: 'Tênis' } },
  { $sort: { desgaste_pct: -1 } },
  {
    $project: {
      equipamento: 1, km_acumulados: 1, vida_util_km: 1, desgaste_pct: 1, km_restantes: 1,
    },
  },
];

const PROXIMA_PROVA = (idCorredor, dataHoje) => [
  { $match: { id_corredor: idCorredor, status: { $in: ['Inscrito', 'Confirmado'] } } },
  { $lookup: { from: 'provas', localField: 'id_prova', foreignField: '_id', as: 'pv' } },
  { $unwind: '$pv' },
  { $match: { 'pv.data_prova': { $gte: dataHoje } } },
  { $sort: { 'pv.data_prova': 1 } },
  { $limit: 1 },
  {
    $project: {
      _id: 0,
      nome: '$pv.nome',
      data_prova: '$pv.data_prova',
      distancia_km: '$pv.distancia_km',
      local: { $concat: ['$pv.cidade', '/', '$pv.uf'] },
      em_dias: { $dateDiff: { startDate: dataHoje, endDate: '$pv.data_prova', unit: 'day' } },
      status: '$status',
    },
  },
];

const MEUS_RECORDES = (idCorredor) => [
  { $match: { id_corredor: idCorredor } },
  { $sort: { distancia_km: 1 } },
  {
    $project: {
      _id: 0,
      distancia_km: 1,
      melhor_tempo_seg: 1,
      pace_seg: { $round: [{ $divide: ['$melhor_tempo_seg', '$distancia_km'] }, 0] },
    },
  },
];

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

function quando(data, emDias) {
  const d = Number(emDias);
  if (d === 0) return 'hoje';
  if (d === 1) return 'amanhã';
  if (d === -1) return 'ontem';
  if (d > 1 && d < 7) return DIAS[data.getUTCDay()];
  if (d < 0) return `há ${Math.abs(d)} dias`;
  return ui.dataBr(data);
}

export async function mostrarInicio(ctx) {
  ui.titulo(`Olá, ${ctx.corredorNome.split(' ')[0]}`);
  const dataHoje = hoje();
  const [semana, proximos, tenis, prova, recordes] = await Promise.all([
    agregarUm('treinos', RESUMO_DA_SEMANA(ctx.corredorId, dataHoje)),
    agregar('planos', PROXIMOS_TREINOS(ctx.corredorId, dataHoje)),
    agregar('vw_equipamento_uso', DESGASTE_DOS_TENIS(ctx.corredorId)),
    agregarUm('inscricoes', PROXIMA_PROVA(ctx.corredorId, dataHoje)),
    agregar('recordes', MEUS_RECORDES(ctx.corredorId)),
  ]);

  ui.subtitulo('Sua semana');
  const km = Number(semana?.km_semana ?? 0);
  const anterior = Number(semana?.km_semana_anterior ?? 0);
  const treinos = Number(semana?.treinos_semana ?? 0);
  const seg = Number(semana?.seg_semana ?? 0);

  if (treinos === 0) {
    ui.info(ui.cor.fraco('Nenhum treino nos últimos 7 dias. Bora?'));
  } else {
    const pace = km > 0 ? ui.paceParaTexto(seg / km) : '—';
    ui.info(
      `${ui.cor.negrito(treinos + (treinos === 1 ? ' treino' : ' treinos'))}  ·  ` +
        `${ui.cor.negrito(km.toFixed(1).replace('.', ',') + ' km')}  ·  ritmo médio ${ui.cor.negrito(pace + '/km')}`,
    );
    if (anterior > 0) {
      const variacao = Math.round(((km - anterior) / anterior) * 100);
      const seta = variacao > 0 ? '▲' : variacao < 0 ? '▼' : '=';
      const pinta = variacao > 0 ? ui.cor.verde : variacao < 0 ? ui.cor.laranja : ui.cor.fraco;
      ui.info(
        pinta(`${seta} ${variacao > 0 ? '+' : ''}${variacao}%`) +
          ui.cor.fraco(` em relação à semana anterior (${anterior.toFixed(1).replace('.', ',')} km)`),
      );
    }
  }

  ui.subtitulo('Seu cronograma');
  if (proximos.length === 0) {
    ui.info(ui.cor.fraco('Nada prescrito. Monte um cronograma em "Meu cronograma".'));
  } else {
    for (const s of proximos) {
      const atrasado = Number(s.em_dias) < 0;
      const etiqueta = quando(s.data_planejada, s.em_dias).padEnd(11);
      const linha =
        `  ${etiqueta}${String(s.tipo).padEnd(15)}` +
        `${(Number(s.distancia_alvo_km).toFixed(1).replace('.', ',') + ' km').padStart(8)}   ` +
        ui.cor.fraco(s.percurso);
      console.log('  ' + (atrasado ? ui.cor.laranja(linha) : linha));
    }
  }

  if (tenis.length > 0) {
    ui.subtitulo('Seus tênis');
    for (const e of tenis) {
      const pct = Number(e.desgaste_pct);
      const restam = Number(e.km_restantes).toFixed(0);
      const recado =
        pct >= 100
          ? ui.cor.vermelho('hora de trocar')
          : pct >= 80
            ? ui.cor.laranja(`só mais ${restam} km`)
            : ui.cor.fraco(`ainda dá para ${restam} km`);
      console.log(
        `   ${String(e.equipamento).padEnd(24)} ${ui.barra(pct)} ${String(pct.toFixed(0) + '%').padStart(5)}  ${recado}`,
      );
    }
  }

  if (prova) {
    ui.subtitulo('Sua próxima prova');
    const faltam = Number(prova.em_dias);
    ui.info(
      `${ui.cor.negrito(prova.nome)}  ·  ${Number(prova.distancia_km).toFixed(1).replace('.', ',')} km  ·  ${prova.local}`,
    );
    ui.info(
      ui.cor.azul(faltam === 0 ? 'É hoje!' : `Faltam ${faltam} dias`) +
        ui.cor.fraco(`  (${ui.dataBr(prova.data_prova)} · inscrição ${prova.status.toLowerCase()})`),
    );
  }

  if (recordes.length > 0) {
    ui.subtitulo('Seus recordes');
    const partes = recordes.map(
      (r) =>
        `${Number(r.distancia_km).toFixed(r.distancia_km % 1 === 0 ? 0 : 1).replace('.', ',')} km ` +
        ui.cor.negrito(ui.segParaRelogio(r.melhor_tempo_seg)),
    );
    ui.info(partes.join(ui.cor.fraco('   ·   ')));
  }

  console.log();
}
