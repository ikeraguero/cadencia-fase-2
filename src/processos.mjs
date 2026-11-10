// Processos de negócio. Os que mexem em mais de um documento rodam numa
// transação multi-documento (emTransacao), como na Fase 1.
import {
  agregar, agregarUm, colecao, diasDepois, emTransacao, hoje, isoDe, paraData, proximoId,
} from './db.mjs';
import { buscarOpcoes, juntarTextos, normalizarData, numeroComVirgula, traduzirErro } from './crud.mjs';
import * as ui from './ui.mjs';

const DIAS_SEMANA = [
  { valor: 1, nome: 'Segunda' },
  { valor: 2, nome: 'Terça' },
  { valor: 3, nome: 'Quarta' },
  { valor: 4, nome: 'Quinta' },
  { valor: 5, nome: 'Sexta' },
  { valor: 6, nome: 'Sábado' },
  { valor: 0, nome: 'Domingo' },
];

const hojeIso = () => isoDe(hoje());
const mesesAtras = (n) => {
  const d = hoje();
  d.setUTCMonth(d.getUTCMonth() - n);
  return isoDe(d);
};
const arred = (x, casas) => Math.round((x + Number.EPSILON) * 10 ** casas) / 10 ** casas;

async function lerPeriodo() {
  const de = normalizarData(await ui.perguntar('De', mesesAtras(12))) ?? mesesAtras(12);
  const ate = normalizarData(await ui.perguntar('Até', hojeIso())) ?? hojeIso();
  return [paraData(de), paraData(ate)];
}

// ─── Registrar treino ─────────────────────────────────────────────────────────

// treinos planejados em aberto, de todos os planos do corredor
const PLANEJADOS_EM_ABERTO = (idCorredor, dataHoje) => [
  { $match: { id_corredor: idCorredor } },
  { $unwind: '$cronograma' },
  { $match: { 'cronograma.status': 'Prescrita', 'cronograma.data_planejada': { $lte: dataHoje } } },
  { $lookup: { from: 'tipos_treino', localField: 'cronograma.id_tipo_treino', foreignField: '_id', as: 'tt' } },
  { $sort: { 'cronograma.data_planejada': 1 } },
  {
    $project: {
      _id: 0,
      id: '$cronograma.id_treino_planejado',
      rotulo: {
        $concat: [
          { $dateToString: { date: '$cronograma.data_planejada', format: '%d/%m' } },
          ' · ', { $first: '$tt.nome' },
          ' · ', numeroComVirgula({ $round: ['$cronograma.distancia_alvo_km', 1] }), ' km',
          ' — ', '$nome',
        ],
      },
    },
  },
];

// um treino planejado, achatado e com o id do plano que o contém
const BUSCAR_PLANEJADO = (idPlanejado, idCorredor) => [
  { $match: { id_corredor: idCorredor, 'cronograma.id_treino_planejado': idPlanejado } },
  { $unwind: '$cronograma' },
  { $match: { 'cronograma.id_treino_planejado': idPlanejado } },
  { $replaceWith: { $mergeObjects: ['$cronograma', { id_plano: '$_id' }] } },
];

// "$" posicional: altera só o item do cronograma que casou com o filtro
const PLANEJADO = (idPlanejado) => ({ 'cronograma.id_treino_planejado': idPlanejado });
const MUDAR_STATUS_PLANEJADO = (status) => ({ $set: { 'cronograma.$.status': status } });

// distâncias em que vale recorde, com 2% de tolerância
const DISTANCIAS_OFICIAIS = [5, 10, 21.0975, 42.195];

function distanciaOficial(km) {
  const candidatas = DISTANCIAS_OFICIAIS.filter((d) => Math.abs(d - km) / d <= 0.02);
  candidatas.sort((a, b) => Math.abs(a - km) - Math.abs(b - km));
  return candidatas[0] ?? null;
}

const RECORDE_DA_DISTANCIA = (idCorredor, distancia) => ({ id_corredor: idCorredor, distancia_km: distancia });

// só troca o recorde se a marca nova for melhor (o WHERE do ON CONFLICT DO UPDATE)
const RECORDE_PIOR_QUE = (idRecorde, tempo) => ({ _id: idRecorde, melhor_tempo_seg: { $gt: tempo } });
const NOVA_MARCA = (tempo, data, idProva) => ({
  $set: { melhor_tempo_seg: tempo, data_registro: data, id_prova: idProva },
});

async function promoverRecorde(sessao, idCorredor, idProva, distancia, tempo, data) {
  const recordes = colecao('recordes');
  const anterior = await recordes.findOne(RECORDE_DA_DISTANCIA(idCorredor, distancia), { session: sessao });
  if (!anterior) {
    await recordes.insertOne(
      {
        _id: await proximoId('recordes', sessao),
        id_corredor: idCorredor,
        id_prova: idProva,
        distancia_km: distancia,
        melhor_tempo_seg: tempo,
        data_registro: data,
      },
      { session: sessao },
    );
    return { promovido: true, anterior: null };
  }
  const r = await recordes.updateOne(RECORDE_PIOR_QUE(anterior._id, tempo), NOVA_MARCA(tempo, data, idProva), {
    session: sessao,
  });
  return { promovido: r.modifiedCount === 1, anterior: anterior.melhor_tempo_seg };
}

// lê da view vw_equipamento_uso
const ALERTAS_VIDA_UTIL = (idsEquipamentos) => [
  { $match: { id_equipamento: { $in: idsEquipamentos }, desgaste_pct: { $gte: 80 }, aposentado: false } },
];

async function registrarTreino(ctx) {
  ui.titulo('Registrar um treino');

  const planejados = await agregar('planos', PLANEJADOS_EM_ABERTO(ctx.corredorId, hoje()));
  let planejado = null;
  if (planejados.length > 0) {
    const idPlanejado = await ui.escolher('Este treino estava no seu cronograma?', planejados, {
      permitirVazio: true,
    });
    if (idPlanejado) {
      planejado = await agregarUm('planos', BUSCAR_PLANEJADO(idPlanejado, ctx.corredorId));
      if (!planejado || planejado.status !== 'Prescrita') {
        ui.erro('Esse treino do cronograma não está mais em aberto.');
        return;
      }
      ui.info(
        `O plano pedia ${ui.numeroBr(planejado.distancia_alvo_km, 1)} km no ritmo de ` +
          `${ui.paceParaTexto(planejado.pace_alvo_seg)}/km.`,
      );
    }
  } else {
    ui.info(ui.cor.fraco('Você não tem treinos pendentes no cronograma — este será um treino livre.'));
  }

  const sugestaoData = planejado?.data_planejada ?? hoje();
  const data =
    paraData(normalizarData(await ui.perguntar('Quando você correu?', ui.dataBr(sugestaoData)))) ??
    sugestaoData;

  // se veio do cronograma, tipo/percurso/plano vêm do treino planejado
  const idTipo = planejado
    ? planejado.id_tipo_treino
    : await ui.escolher('Que tipo de treino foi?', await buscarOpcoes('tipo_treino'));
  if (!idTipo) {
    return;
  }

  const idPercurso =
    planejado?.id_percurso ??
    (await ui.escolher('Onde você correu?', await buscarOpcoes('percurso', ctx.corredorId), {
      permitirVazio: true,
    }));

  const idPlano =
    planejado?.id_plano ??
    (await ui.escolher('Faz parte de algum plano? (opcional)', await buscarOpcoes('plano', ctx.corredorId), {
      permitirVazio: true,
    }));

  const distancia = Number(
    (
      await ui.perguntar(
        'Quantos quilômetros você correu?',
        planejado ? ui.numeroBr(planejado.distancia_alvo_km, 2) : '',
      )
    ).replace(',', '.'),
  );
  if (!distancia || distancia <= 0) {
    ui.erro('Distância inválida. Use algo como 8 ou 10,5.');
    return;
  }

  const duracao = ui.relogioParaSeg(
    await ui.perguntar('Em quanto tempo? (ex.: 46:20 para 46 min, 1:12:30 para 1h12)'),
  );
  if (!duracao) {
    ui.erro('Tempo inválido. Use minutos:segundos, como 46:20.');
    return;
  }
  ui.info(ui.cor.verde(`Seu ritmo nesse treino: ${ui.paceParaTexto(duracao / distancia)}/km`));

  const esforcoBruto = await ui.perguntar(
    'Como foi o esforço? 1 = bem leve, 10 = no limite (Enter pula)',
    '',
  );
  const esforco = esforcoBruto === '' ? null : Number(esforcoBruto);
  const observacao = (await ui.perguntar('Quer anotar alguma coisa? (Enter pula)', '')) || null;

  const equipamentos = await buscarOpcoes('equipamento', ctx.corredorId);
  const usados = [];
  if (equipamentos.length > 0) {
    ui.subtitulo('Com o que você correu? (escolha um por vez)');
    for (;;) {
      const restantes = equipamentos.filter((e) => !usados.includes(e.id));
      if (restantes.length === 0) {
        break;
      }
      const escolhido = await ui.escolher(
        usados.length === 0 ? 'Tênis, relógio, cinta...' : 'Mais alguma coisa?',
        restantes,
        { permitirVazio: true },
      );
      if (!escolhido) {
        break;
      }
      usados.push(escolhido);
    }
  }

  try {
    const resumo = await emTransacao(async (sessao) => {
      // O treino já nasce com os equipamentos embutidos: o que na Fase 1 eram
      // um INSERT em treino e N INSERTs em treino_equipamento é um documento só.
      const treino = {
        _id: await proximoId('treinos', sessao),
        id_corredor: ctx.corredorId,
        id_plano: idPlano ?? null,
        id_percurso: idPercurso ?? null,
        id_treino_planejado: planejado?.id_treino_planejado ?? null,
        id_tipo_treino: idTipo,
        data_treino: data,
        distancia_km: distancia,
        duracao_seg: Math.round(duracao),
        percepcao_esforco: esforco,
        observacao,
        equipamentos: usados.map((idEquipamento) => ({ id_equipamento: idEquipamento, km_atribuidos: distancia })),
      };
      await colecao('treinos').insertOne(treino, { session: sessao });

      if (planejado) {
        await colecao('planos').updateOne(
          PLANEJADO(planejado.id_treino_planejado),
          MUDAR_STATUS_PLANEJADO('Cumprida'),
          { session: sessao },
        );
      }

      // recorde só em distância oficial
      let recorde = null;
      const oficial = distanciaOficial(distancia);
      if (oficial) {
        const r = await promoverRecorde(sessao, ctx.corredorId, null, oficial, treino.duracao_seg, data);
        if (r.promovido) {
          recorde = { distancia: oficial, anterior: r.anterior };
        }
      }
      return { treino, recorde };
    });

    const alertas = usados.length > 0 ? await agregar('vw_equipamento_uso', ALERTAS_VIDA_UTIL(usados)) : [];

    ui.sucesso(
      `Treino registrado! ${ui.numeroBr(distancia, 2)} km em ${ui.segParaRelogio(duracao)} ` +
        `(${ui.paceParaTexto(duracao / distancia)}/km)` +
        (planejado ? ' — e o treino do cronograma ficou marcado como feito.' : '.'),
    );
    if (resumo.recorde) {
      const antes = resumo.recorde.anterior
        ? ` (antes era ${ui.segParaRelogio(resumo.recorde.anterior)})`
        : '';
      ui.sucesso(
        `Parabéns, é seu melhor tempo em ${ui.numeroBr(resumo.recorde.distancia, 2)} km: ` +
          `${ui.segParaRelogio(duracao)}${antes}`,
      );
    }
    for (const a of alertas) {
      ui.aviso(
        `${a.equipamento} já rodou ${ui.numeroBr(a.km_acumulados, 0)} dos ` +
          `${ui.numeroBr(a.vida_util_km, 0)} km de vida útil. Vá pensando na troca.`,
      );
    }
  } catch (e) {
    ui.erro(traduzirErro(e));
  }
}

// ─── Consultar e apagar treinos ───────────────────────────────────────────────

// lê da view vw_treino_completo e resolve os nomes dos equipamentos embutidos
const LISTAR_TREINOS = (idCorredor, de, ate) => [
  { $match: { id_corredor: idCorredor, data_treino: { $gte: de, $lte: ate } } },
  { $lookup: { from: 'equipamentos', localField: 'equipamentos.id_equipamento', foreignField: '_id', as: 'eq' } },
  { $sort: { data_treino: -1, id_treino: -1 } },
  {
    $project: {
      id_treino: '$id_treino',
      data_treino: '$data_treino',
      tipo_treino: '$tipo_treino',
      distancia_km: '$distancia_km',
      duracao_seg: '$duracao_seg',
      pace_medio_seg: '$pace_medio_seg',
      percurso: { $ifNull: ['$percurso', '—'] },
      plano: { $ifNull: ['$plano', '—'] },
      origem: { $cond: [{ $eq: ['$id_treino_planejado', null] }, 'Avulso', 'Cronograma'] },
      equipamentos: juntarTextos({
        $sortArray: { input: { $map: { input: '$eq', in: { $concat: ['$$this.marca', ' ', '$$this.modelo'] } } }, sortBy: 1 },
      }),
    },
  },
];

async function listarTreinos(ctx) {
  ui.titulo('Meus treinos');
  const [de, ate] = await lerPeriodo();
  ui.tabela(await agregar('vw_treino_completo', LISTAR_TREINOS(ctx.corredorId, de, ate)), {
    vazio: 'Nenhum treino registrado nesse período.',
  });
}

async function excluirTreino(ctx) {
  ui.titulo('Apagar um treino');
  const [de, ate] = await lerPeriodo();
  const linhas = await agregar('vw_treino_completo', LISTAR_TREINOS(ctx.corredorId, de, ate));
  const escolhido = await ui.escolherDaLista(linhas, 'Qual treino você quer apagar?', {
    vazio: 'Nenhum treino registrado nesse período.',
  });
  if (!escolhido || !(await ui.confirmar('Tem certeza? Isso não pode ser desfeito.'))) {
    return;
  }

  await emTransacao(async (sessao) => {
    const treino = await colecao('treinos').findOne({ _id: escolhido.id_treino }, { session: sessao });
    // reabre o treino planejado antes de apagar
    if (treino?.id_treino_planejado) {
      await colecao('planos').updateOne(
        PLANEJADO(treino.id_treino_planejado),
        MUDAR_STATUS_PLANEJADO('Prescrita'),
        { session: sessao },
      );
    }
    // os equipamentos estão embutidos: saem junto com o documento
    await colecao('treinos').deleteOne({ _id: escolhido.id_treino }, { session: sessao });
  });
  ui.sucesso('Treino apagado. Se ele vinha do cronograma, o dia voltou a ficar pendente.');
}

// ─── Montar cronograma ────────────────────────────────────────────────────────

// Acrescenta os itens ao cronograma em uma única atualização do documento do
// plano. O filtro roda no servidor, contra o data_fim atual do plano: itens
// depois do fim do plano são descartados (o NOT EXISTS da Fase 1).
const GERAR_CRONOGRAMA = (itens) => [
  {
    $set: {
      cronograma: {
        $concatArrays: [
          '$cronograma',
          {
            $filter: {
              input: { $literal: itens },
              as: 'novo',
              cond: { $or: [{ $eq: ['$data_fim', null] }, { $lte: ['$$novo.data_planejada', '$data_fim'] }] },
            },
          },
        ],
      },
    },
  },
];

const TAMANHO_DO_CRONOGRAMA = { projection: { n: { $size: '$cronograma' } } };

// semanas × semana-tipo: o CROSS JOIN de generate_series com UNNEST da Fase 1
function expandirSemanaTipo(inicio, semanas, progressao, modelo) {
  const itens = [];
  for (let n = 0; n < semanas; n++) {
    for (const m of modelo) {
      // avança até o primeiro dia-da-semana pedido, depois soma as semanas
      const deslocamento = ((m.dia - inicio.getUTCDay() + 7) % 7) + n * 7;
      itens.push({
        id_percurso: m.idPercurso ?? null,
        id_tipo_treino: m.idTipo,
        data_planejada: diasDepois(inicio, deslocamento),
        distancia_alvo_km: arred(m.km * (1 + (progressao / 100) * n), 2),
        pace_alvo_seg: m.pace ? Math.round(m.pace) : null,
        status: 'Prescrita',
        orientacao: null,
      });
    }
  }
  return itens;
}

async function montarCronograma(ctx) {
  ui.titulo('Montar meu cronograma');

  const idPlano = await ui.escolher('Para qual plano?', await buscarOpcoes('plano', ctx.corredorId));
  if (!idPlano) {
    return;
  }

  const plano = await colecao('planos').findOne({ _id: idPlano });
  const inicio =
    paraData(normalizarData(await ui.perguntar('A partir de quando?', ui.dataBr(plano.data_inicio)))) ??
    plano.data_inicio;
  const semanas = Number(await ui.perguntar('Por quantas semanas?', '4'));
  if (!semanas || semanas < 1) {
    ui.erro('Número de semanas inválido.');
    return;
  }
  ui.info('A cada semana o volume pode subir um pouco. 0 mantém tudo igual.');
  const progressao = Number(await ui.perguntar('Aumento por semana (%)', '5')) || 0;

  // Semana-tipo
  const tipos = await buscarOpcoes('tipo_treino');
  const percursos = await buscarOpcoes('percurso', ctx.corredorId);
  const modelo = [];

  ui.subtitulo('Como é a sua semana? (adicione um treino por vez)');
  for (;;) {
    const dia = await ui.escolher(
      modelo.length === 0 ? 'Em que dia você treina?' : 'Mais algum dia?',
      DIAS_SEMANA.map((d) => ({ id: d.valor, rotulo: d.nome })),
      { permitirVazio: true },
    );
    if (dia === null) {
      break;
    }
    const idTipo = await ui.escolher('Que tipo de treino?', tipos);
    if (!idTipo) {
      break;
    }
    const idPercurso = await ui.escolher('Em que percurso?', percursos, { permitirVazio: true });
    const km = Number((await ui.perguntar('Quantos km?', '8')).replace(',', '.'));
    const pace = ui.relogioParaSeg(await ui.perguntar('Em que ritmo? (ex.: 5:30, Enter pula)', ''));

    modelo.push({ dia, idTipo, idPercurso, km, pace });
    ui.info(ui.cor.fraco(`${modelo.length} treino(s) por semana até agora.`));
  }

  if (modelo.length === 0) {
    ui.aviso('Nenhum treino informado — nada a gerar.');
    return;
  }

  const totalKm = modelo.reduce((acc, m) => acc + m.km, 0);
  const previsto = Array.from(
    { length: semanas },
    (_, n) => totalKm * (1 + (progressao / 100) * n),
  ).reduce((a, b) => a + b, 0);
  ui.info(
    `Vou criar ${modelo.length * semanas} treinos no seu cronograma, ` +
      `somando cerca de ${ui.numeroBr(previsto, 1)} km.`,
  );
  if (!(await ui.confirmar('Pode gerar?'))) {
    return;
  }

  try {
    const itens = expandirSemanaTipo(inicio, semanas, progressao, modelo);
    const criadas = await emTransacao(async (sessao) => {
      // reserva um bloco de ids para os novos treinos planejados
      const primeiro = await proximoId('treinos_planejados', sessao, itens.length);
      const comIds = itens.map((item, i) => ({ id_treino_planejado: primeiro + i, ...item }));
      const planos = colecao('planos');
      const antes = await planos.findOne({ _id: idPlano }, { ...TAMANHO_DO_CRONOGRAMA, session: sessao });
      const depois = await planos.findOneAndUpdate({ _id: idPlano }, GERAR_CRONOGRAMA(comIds), {
        ...TAMANHO_DO_CRONOGRAMA,
        returnDocument: 'after',
        session: sessao,
      });
      return depois.n - antes.n;
    });
    ui.sucesso(`Pronto! ${criadas} treinos agendados.`);
    if (criadas < itens.length) {
      ui.info(ui.cor.fraco(`${itens.length - criadas} ficaram de fora por cair depois do fim do plano.`));
    }
  } catch (e) {
    ui.erro(traduzirErro(e));
  }
}

// ─── Acompanhar o cronograma ──────────────────────────────────────────────────

const LISTAR_CRONOGRAMA = (idCorredor, de, ate) => [
  { $match: { id_corredor: idCorredor } },
  { $unwind: '$cronograma' },
  { $match: { 'cronograma.data_planejada': { $gte: de, $lte: ate } } },
  { $lookup: { from: 'tipos_treino', localField: 'cronograma.id_tipo_treino', foreignField: '_id', as: 'tt' } },
  { $lookup: { from: 'percursos', localField: 'cronograma.id_percurso', foreignField: '_id', as: 'pc' } },
  { $lookup: { from: 'treinadores', localField: 'id_treinador', foreignField: '_id', as: 'tr' } },
  {
    $lookup: {
      from: 'treinos',
      localField: 'cronograma.id_treino_planejado',
      foreignField: 'id_treino_planejado',
      pipeline: [{ $project: { distancia_km: 1 } }],
      as: 't',
    },
  },
  { $sort: { 'cronograma.data_planejada': 1, 'cronograma.id_treino_planejado': 1 } },
  {
    $project: {
      _id: 0,
      id_treino_planejado: '$cronograma.id_treino_planejado',
      data_planejada: '$cronograma.data_planejada',
      plano: '$nome',
      tipo_treino: { $first: '$tt.nome' },
      distancia_alvo_km: '$cronograma.distancia_alvo_km',
      pace_alvo_seg: '$cronograma.pace_alvo_seg',
      percurso: { $ifNull: [{ $first: '$pc.nome' }, '—'] },
      treinador: { $ifNull: [{ $first: '$tr.nome' }, '—'] },
      status: '$cronograma.status',
      km_realizado: { $ifNull: [{ $first: '$t.distancia_km' }, null] },
    },
  },
];

// itens vencidos, em aberto e sem treino que os cumpra
const VENCIDO_SEM_TREINO = (dataHoje, comTreino) => ({
  status: 'Prescrita',
  data_planejada: { $lt: dataHoje },
  id_treino_planejado: { $nin: comTreino },
});

const CONTAR_VENCIDAS = (idCorredor, criterio) => [
  { $match: { id_corredor: idCorredor } },
  { $unwind: '$cronograma' },
  { $replaceWith: '$cronograma' },
  { $match: criterio },
  { $count: 'n' },
];

// arrayFilters: altera, em todos os planos do corredor, só os itens que casam
const comPrefixo = (prefixo, criterio) =>
  Object.fromEntries(Object.entries(criterio).map(([campo, valor]) => [`${prefixo}.${campo}`, valor]));

async function fecharVencidas(ctx) {
  ui.titulo('Treinos que não foram feitos');
  const fechadas = await emTransacao(async (sessao) => {
    const comTreino = await colecao('treinos').distinct(
      'id_treino_planejado',
      { id_corredor: ctx.corredorId, id_treino_planejado: { $ne: null } },
      { session: sessao },
    );
    const criterio = VENCIDO_SEM_TREINO(hoje(), comTreino);
    const contagem = await agregarUm('planos', CONTAR_VENCIDAS(ctx.corredorId, criterio), sessao);
    await colecao('planos').updateMany(
      { id_corredor: ctx.corredorId },
      { $set: { 'cronograma.$[s].status': 'Perdida' } },
      { arrayFilters: [comPrefixo('s', criterio)], session: sessao },
    );
    return contagem?.n ?? 0;
  });
  if (fechadas === 0) {
    ui.info(ui.cor.fraco('Nada pendente para trás. Em dia!'));
  } else {
    ui.sucesso(`${fechadas} treino(s) do passado marcados como perdidos.`);
  }
}

async function verCronograma(ctx) {
  ui.titulo('O que tenho para fazer');
  const [de, ate] = await lerPeriodo();
  ui.tabela(await agregar('planos', LISTAR_CRONOGRAMA(ctx.corredorId, de, ate)), {
    vazio: 'Nada no cronograma para esse período.',
  });
}

async function alterarStatusPlanejado(ctx) {
  ui.titulo('Corrigir a situação de um treino');
  const [de, ate] = await lerPeriodo();
  const linhas = await agregar('planos', LISTAR_CRONOGRAMA(ctx.corredorId, de, ate));
  const escolhida = await ui.escolherDaLista(linhas, 'Qual treino do cronograma?', {
    vazio: 'Nada no cronograma para esse período.',
  });
  if (!escolhida) {
    return;
  }
  const status = await ui.escolher('Passar para qual situação?', [
    { id: 'Prescrita', rotulo: 'A fazer' },
    { id: 'Cumprida', rotulo: 'Já fiz' },
    { id: 'Perdida', rotulo: 'Perdi este treino' },
  ]);
  if (!status) {
    return;
  }
  await colecao('planos').updateOne(PLANEJADO(escolhida.id_treino_planejado), MUDAR_STATUS_PLANEJADO(status));
  ui.sucesso(`Pronto, o treino de ${ui.dataBr(escolhida.data_planejada)} agora está como "${status}".`);
}

// ─── Inscrever em prova ───────────────────────────────────────────────────────

const INSCRICAO_ATIVA_NA_PROVA = (idCorredor, idProva) => ({
  id_corredor: idCorredor,
  id_prova: idProva,
  status: { $ne: 'Cancelado' },
});

async function inscreverProva(ctx) {
  ui.titulo('Me inscrever em uma prova');

  const idProva = await ui.escolher('Em qual prova você quer correr?', await buscarOpcoes('prova'));
  if (!idProva) {
    return;
  }

  const existente = await colecao('inscricoes').findOne(INSCRICAO_ATIVA_NA_PROVA(ctx.corredorId, idProva));
  if (existente) {
    ui.erro(
      `Você já está inscrito nessa prova (situação: ${existente.status.toLowerCase()}). ` +
        'Cancele a inscrição atual antes de se inscrever de novo.',
    );
    return;
  }

  const idPlano = await ui.escolher(
    'Vai se preparar com algum plano? (opcional)',
    await buscarOpcoes('plano', ctx.corredorId),
    { permitirVazio: true },
  );
  const data =
    paraData(normalizarData(await ui.perguntar('Quando você se inscreveu?', ui.dataBr(hojeIso())))) ?? hoje();
  const valor = Number((await ui.perguntar('Quanto custou? (R$)', '0')).replace(',', '.'));
  if (Number.isNaN(valor) || valor < 0) {
    ui.erro('Valor inválido. Use algo como 120 ou 119,90.');
    return;
  }
  const peito = (await ui.perguntar('Seu número de peito, se já souber (Enter pula)', '')) || null;
  const categoria = (await ui.perguntar('Sua categoria (Enter pula)', '')) || null;
  const status = await ui.escolher('Como está a inscrição?', [
    { id: 'Inscrito', rotulo: 'Inscrito — ainda não confirmada' },
    { id: 'Confirmado', rotulo: 'Confirmado — pagamento em dia' },
  ]);
  if (!status) {
    return;
  }

  try {
    // o índice único parcial uq_inscricao_ativa recusa uma segunda inscrição ativa
    await colecao('inscricoes').insertOne({
      _id: await proximoId('inscricoes'),
      id_corredor: ctx.corredorId,
      id_prova: idProva,
      id_plano: idPlano ?? null,
      data_inscricao: data,
      valor_pago: valor,
      numero_peito: peito,
      categoria,
      status,
      tempo_liquido_seg: null,
      colocacao_geral: null,
      colocacao_categoria: null,
    });
    ui.sucesso('Inscrição registrada. Boa prova!');
  } catch (e) {
    ui.erro(traduzirErro(e));
  }
}

// ─── Registrar o resultado da prova ───────────────────────────────────────────

const PROVAS_AGUARDANDO_RESULTADO = (idCorredor, dataHoje) => [
  { $match: { id_corredor: idCorredor, status: { $in: ['Inscrito', 'Confirmado'] } } },
  { $lookup: { from: 'provas', localField: 'id_prova', foreignField: '_id', as: 'pv' } },
  { $unwind: '$pv' },
  { $match: { 'pv.data_prova': { $lte: dataHoje } } },
  { $sort: { 'pv.data_prova': 1 } },
  {
    $project: {
      _id: 0,
      id: '$_id',
      rotulo: { $concat: ['$pv.nome', ' — ', { $dateToString: { date: '$pv.data_prova', format: '%d/%m/%Y' } }] },
    },
  },
];

const BUSCAR_INSCRICAO = (idInscricao, idCorredor) => [
  { $match: { _id: idInscricao, id_corredor: idCorredor } },
  { $lookup: { from: 'provas', localField: 'id_prova', foreignField: '_id', as: 'pv' } },
  { $unwind: '$pv' },
  { $set: { prova: '$pv.nome', data_prova: '$pv.data_prova', distancia_km: '$pv.distancia_km' } },
  { $unset: 'pv' },
];

const REGISTRAR_RESULTADO = (tempo, geral, categoria) => ({
  $set: {
    tempo_liquido_seg: tempo,
    colocacao_geral: geral,
    colocacao_categoria: categoria,
    status: 'Concluído',
  },
});

async function registrarResultado(ctx) {
  ui.titulo('Como foi a prova?');

  const pendentes = await agregar('inscricoes', PROVAS_AGUARDANDO_RESULTADO(ctx.corredorId, hoje()));
  if (pendentes.length === 0) {
    ui.info(ui.cor.fraco('Você não tem provas aguardando resultado.'));
    return;
  }
  const idInscricao = await ui.escolher('De qual prova?', pendentes);
  if (!idInscricao) {
    return;
  }

  const inscricao = await agregarUm('inscricoes', BUSCAR_INSCRICAO(idInscricao, ctx.corredorId));
  ui.info(
    `${ui.cor.negrito(inscricao.prova)} · ${ui.numeroBr(inscricao.distancia_km, 1)} km · ` +
      ui.dataBr(inscricao.data_prova),
  );

  const tempo = ui.relogioParaSeg(await ui.perguntar('Qual foi o seu tempo? (ex.: 1:44:00)'));
  if (!tempo) {
    ui.erro('Tempo inválido. Use horas:minutos:segundos, como 1:44:00.');
    return;
  }
  const geralBruto = await ui.perguntar('Em que lugar você chegou na geral? (Enter pula)', '');
  const catBruto = await ui.perguntar('E na sua categoria? (Enter pula)', '');

  try {
    const resumo = await emTransacao(async (sessao) => {
      await colecao('inscricoes').updateOne(
        { _id: idInscricao },
        REGISTRAR_RESULTADO(
          Math.round(tempo),
          geralBruto === '' ? null : Number(geralBruto),
          catBruto === '' ? null : Number(catBruto),
        ),
        { session: sessao },
      );
      return promoverRecorde(
        sessao, ctx.corredorId, inscricao.id_prova, inscricao.distancia_km, Math.round(tempo), inscricao.data_prova,
      );
    });

    ui.sucesso(
      `Resultado guardado! Você fez ${ui.segParaRelogio(tempo)} ` +
        `(${ui.paceParaTexto(tempo / inscricao.distancia_km)}/km) em ${ui.numeroBr(inscricao.distancia_km, 1)} km.`,
    );
    if (resumo.promovido) {
      const antes = resumo.anterior ? ` Antes era ${ui.segParaRelogio(resumo.anterior)}.` : '';
      ui.sucesso(`É seu melhor tempo em ${ui.numeroBr(inscricao.distancia_km, 1)} km!${antes}`);
    } else if (resumo.anterior) {
      ui.info(
        `Seu melhor tempo nessa distância segue sendo ${ui.segParaRelogio(resumo.anterior)} ` +
          `— ficou ${ui.segParaRelogio(tempo - resumo.anterior)} atrás dele.`,
      );
    }
  } catch (e) {
    ui.erro(traduzirErro(e));
  }
}

// ─── Consultar e cancelar inscrições ──────────────────────────────────────────

const COLUNAS_DA_INSCRICAO = {
  _id: 0,
  id_inscricao: '$_id',
  prova: '$pv.nome',
  data_prova: '$pv.data_prova',
  distancia_km: '$pv.distancia_km',
  plano: { $ifNull: [{ $first: '$pl.nome' }, '—'] },
  numero_peito: '$numero_peito',
  categoria: '$categoria',
  valor_pago: '$valor_pago',
  status: '$status',
};

const LISTAR_INSCRICOES = (idCorredor) => [
  { $match: { id_corredor: idCorredor } },
  { $lookup: { from: 'provas', localField: 'id_prova', foreignField: '_id', as: 'pv' } },
  { $unwind: '$pv' },
  { $lookup: { from: 'planos', localField: 'id_plano', foreignField: '_id', pipeline: [{ $project: { nome: 1 } }], as: 'pl' } },
  { $sort: { 'pv.data_prova': -1 } },
  {
    $project: {
      ...COLUNAS_DA_INSCRICAO,
      tempo_liquido_seg: '$tempo_liquido_seg',
      pace_seg: {
        $cond: [{ $eq: ['$tempo_liquido_seg', null] }, null, { $round: [{ $divide: ['$tempo_liquido_seg', '$pv.distancia_km'] }, 0] }],
      },
      colocacao_geral: '$colocacao_geral',
    },
  },
];

const LISTAR_INSCRICOES_CANCELAVEIS = (idCorredor, dataHoje) => [
  { $match: { id_corredor: idCorredor, status: { $in: ['Inscrito', 'Confirmado'] } } },
  { $lookup: { from: 'provas', localField: 'id_prova', foreignField: '_id', as: 'pv' } },
  { $unwind: '$pv' },
  { $match: { 'pv.data_prova': { $gt: dataHoje } } },
  { $lookup: { from: 'planos', localField: 'id_plano', foreignField: '_id', pipeline: [{ $project: { nome: 1 } }], as: 'pl' } },
  { $sort: { 'pv.data_prova': 1 } },
  { $project: COLUNAS_DA_INSCRICAO },
];

// cancelar não apaga o documento, só o tira do índice único parcial
const CANCELAR_INSCRICAO = { $set: { status: 'Cancelado' } };

async function listarInscricoes(ctx) {
  ui.titulo('Minhas inscrições');
  ui.tabela(await agregar('inscricoes', LISTAR_INSCRICOES(ctx.corredorId)), {
    vazio: 'Você ainda não se inscreveu em nenhuma prova.',
  });
}

async function cancelarInscricao(ctx) {
  ui.titulo('Cancelar uma inscrição');
  const linhas = await agregar('inscricoes', LISTAR_INSCRICOES_CANCELAVEIS(ctx.corredorId, hoje()));
  const escolhida = await ui.escolherDaLista(linhas, 'Qual inscrição você quer cancelar?', {
    vazio: 'Você não tem inscrições em provas futuras para cancelar.',
  });
  if (!escolhida) {
    return;
  }
  await colecao('inscricoes').updateOne({ _id: escolhida.id_inscricao }, CANCELAR_INSCRICAO);
  ui.sucesso('Inscrição cancelada. Você pode se inscrever nessa prova de novo quando quiser.');
}

// ─── Menus ────────────────────────────────────────────────────────────────────

export async function menuTreinos(ctx) {
  for (;;) {
    ui.titulo('Meus treinos');
    const escolha = await ui.menu('O que você quer fazer?', [
      { valor: 'registrar', rotulo: 'Registrar um treino que fiz' },
      { valor: 'listar', rotulo: 'Ver meus treinos' },
      { valor: 'excluir', rotulo: 'Apagar um treino' },
    ]);
    if (escolha === null) {
      return;
    }
    try {
      if (escolha === 'registrar') await registrarTreino(ctx);
      else if (escolha === 'listar') await listarTreinos(ctx);
      else await excluirTreino(ctx);
    } catch (e) {
      ui.erro(traduzirErro(e));
    }
    await ui.pausar();
  }
}

export async function menuCronograma(ctx) {
  for (;;) {
    ui.titulo('Meu cronograma');
    const escolha = await ui.menu('O que você quer fazer?', [
      { valor: 'montar', rotulo: 'Montar meu cronograma de treinos' },
      { valor: 'ver', rotulo: 'Ver o que tenho para fazer' },
      { valor: 'fechar', rotulo: 'Marcar como perdidos os treinos que não fiz' },
      { valor: 'status', rotulo: 'Corrigir a situação de um treino do cronograma' },
    ]);
    if (escolha === null) {
      return;
    }
    try {
      if (escolha === 'montar') await montarCronograma(ctx);
      else if (escolha === 'ver') await verCronograma(ctx);
      else if (escolha === 'fechar') await fecharVencidas(ctx);
      else await alterarStatusPlanejado(ctx);
    } catch (e) {
      ui.erro(traduzirErro(e));
    }
    await ui.pausar();
  }
}

export async function menuInscricoes(ctx) {
  for (;;) {
    ui.titulo('Minhas provas');
    const escolha = await ui.menu('O que você quer fazer?', [
      { valor: 'inscrever', rotulo: 'Me inscrever em uma prova' },
      { valor: 'resultado', rotulo: 'Registrar como fui em uma prova' },
      { valor: 'listar', rotulo: 'Ver minhas inscrições' },
      { valor: 'cancelar', rotulo: 'Cancelar uma inscrição' },
    ]);
    if (escolha === null) {
      return;
    }
    try {
      if (escolha === 'inscrever') await inscreverProva(ctx);
      else if (escolha === 'resultado') await registrarResultado(ctx);
      else if (escolha === 'listar') await listarInscricoes(ctx);
      else await cancelarInscricao(ctx);
    } catch (e) {
      ui.erro(traduzirErro(e));
    }
    await ui.pausar();
  }
}
