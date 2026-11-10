// CRUD das entidades. Cada consulta é uma constante nomeada (um pipeline de
// agregação), declarada junto da entidade que a usa.
//
// Sem chaves estrangeiras no MongoDB, as regras de ON DELETE da Fase 1
// (CASCADE, SET NULL, RESTRICT) estão escritas em "excluir" de cada entidade
// e rodam numa transação, junto com a remoção do próprio documento.
import { agregar, colecao, emTransacao, hoje, isoDe, paraData, proximoId } from './db.mjs';
import * as ui from './ui.mjs';

const TERRENOS = ['Asfalto', 'Trilha', 'Esteira', 'Pista', 'Areia', 'Misto'];
const TIPOS_EQUIPAMENTO = ['Tênis', 'Relógio', 'Cinta cardíaca', 'Vestuário', 'Outro'];

// ─── Expressões reaproveitadas nos pipelines ──────────────────────────────────

// número com vírgula: 21.0975 → "21,0975"
export const numeroComVirgula = (expr) => ({
  $replaceAll: { input: { $toString: expr }, find: '.', replacement: ',' },
});

// equivalente ao STRING_AGG(..., ', '): junta um array de textos; vazio → null
export const juntarTextos = (arrayExpr, separador = ', ') => ({
  $reduce: {
    input: arrayExpr,
    initialValue: null,
    in: { $cond: [{ $eq: ['$$value', null] }, '$$this', { $concat: ['$$value', separador, '$$this'] }] },
  },
});

// $lookup que só traz os _id, para contar com $size (o COUNT(*) da subconsulta)
export const contarRelacionados = (from, localField, foreignField, as, filtro) => ({
  $lookup: {
    from,
    localField,
    foreignField,
    pipeline: [...(filtro ? [{ $match: filtro }] : []), { $project: { _id: 1 } }],
    as,
  },
});

// idade em anos completos (o DATE_PART('year', AGE(...)) da Fase 1)
const idadeEm = (campo, dataRef) => ({
  $cond: [
    { $eq: [campo, null] },
    null,
    {
      $let: {
        vars: { anos: { $dateDiff: { startDate: campo, endDate: dataRef, unit: 'year' } } },
        in: {
          $subtract: [
            '$$anos',
            { $cond: [{ $gt: [{ $dateAdd: { startDate: campo, unit: 'year', amount: '$$anos' } }, dataRef] }, 1, 0] },
          ],
        },
      },
    },
  ],
});

// ─── Listas de escolha (os <select> das telas) ────────────────────────────────

export const OPCOES = {
  treinador: {
    colecao: 'treinadores',
    pipeline: () => [
      { $match: { ativo: true } },
      { $sort: { nome: 1 } },
      { $project: { _id: 0, id: '$_id', rotulo: '$nome' } },
    ],
  },

  tipo_treino: {
    colecao: 'tipos_treino',
    pipeline: () => [
      { $sort: { intensidade: 1, nome: 1 } },
      { $project: { _id: 0, id: '$_id', rotulo: '$nome' } },
    ],
  },

  percurso: {
    colecao: 'percursos',
    pipeline: (idCorredor) => [
      { $match: { id_corredor: idCorredor, ativo: true } },
      { $sort: { nome: 1 } },
      {
        $project: {
          _id: 0,
          id: '$_id',
          rotulo: { $concat: ['$nome', ' — ', numeroComVirgula('$distancia_km'), ' km'] },
        },
      },
    ],
  },

  equipamento: {
    colecao: 'equipamentos',
    pipeline: (idCorredor) => [
      { $match: { id_corredor: idCorredor, aposentado: false } },
      { $sort: { marca: 1, modelo: 1 } },
      { $project: { _id: 0, id: '$_id', rotulo: { $concat: ['$marca', ' ', '$modelo'] } } },
    ],
  },

  plano: {
    colecao: 'planos',
    pipeline: (idCorredor) => [
      { $match: { id_corredor: idCorredor } },
      { $sort: { data_inicio: -1 } },
      { $project: { _id: 0, id: '$_id', rotulo: '$nome' } },
    ],
  },

  prova: {
    colecao: 'provas',
    pipeline: () => [
      { $sort: { data_prova: -1 } },
      {
        $project: {
          _id: 0,
          id: '$_id',
          rotulo: { $concat: ['$nome', ' — ', numeroComVirgula('$distancia_km'), ' km'] },
        },
      },
    ],
  },
};

export function buscarOpcoes(nome, idCorredor) {
  const lista = OPCOES[nome];
  return agregar(lista.colecao, lista.pipeline(idCorredor));
}

// Erro de regra de integridade (o equivalente ao ON DELETE RESTRICT).
export class ErroDeIntegridade extends Error {}

// ─── Entidades ────────────────────────────────────────────────────────────────

export const ENTIDADES = {
  // O perfil do corredor é editado em "Minha conta" (conta.mjs).
  corredor: {
    titulo: 'Corredores',
    colecao: 'corredores',
    id: 'id_corredor',
    soNaConta: true,
    listar: () => [
      contarRelacionados('treinos', '_id', 'id_corredor', 'treinos'),
      { $sort: { nome: 1 } },
      {
        $project: {
          _id: 0,
          id_corredor: '$_id',
          nome: '$nome',
          email: '$email',
          sexo: '$sexo',
          idade: idadeEm('$data_nascimento', hoje()),
          meta_distancia_km: { $ifNull: ['$meta.distancia_km', null] },
          meta_tempo_seg: { $ifNull: ['$meta.tempo_seg', null] },
          treinos: { $size: '$treinos' },
        },
      },
    ],
    // ON DELETE CASCADE em tudo o que pertence ao corredor
    async excluir(id, sessao) {
      for (const nome of ['treinos', 'inscricoes', 'recordes', 'planos', 'percursos', 'equipamentos']) {
        await colecao(nome).deleteMany({ id_corredor: id }, { session: sessao });
      }
      return colecao('corredores').deleteOne({ _id: id }, { session: sessao });
    },
  },

  treinador: {
    titulo: 'Meus treinadores',
    colecao: 'treinadores',
    id: 'id_treinador',
    campos: [
      { chave: 'nome', rotulo: 'Nome', tipo: 'texto', req: true },
      { chave: 'cref', rotulo: 'CREF', tipo: 'texto' },
      { chave: 'email', rotulo: 'E-mail', tipo: 'texto' },
      { chave: 'telefone', rotulo: 'Telefone', tipo: 'texto' },
      { chave: 'assessoria', rotulo: 'Assessoria', tipo: 'texto' },
      { chave: 'especialidade', rotulo: 'Especialidade', tipo: 'texto' },
      { chave: 'ativo', rotulo: 'Ativo', tipo: 'bool', padrao: true },
    ],
    listar: () => [
      contarRelacionados('planos', '_id', 'id_treinador', 'planos'),
      { $sort: { nome: 1 } },
      {
        $project: {
          _id: 0,
          id_treinador: '$_id',
          nome: '$nome',
          cref: '$cref',
          assessoria: '$assessoria',
          especialidade: '$especialidade',
          contato: { $ifNull: ['$email', '$telefone'] },
          ativo: '$ativo',
          planos: { $size: '$planos' },
        },
      },
    ],
    // plano.id_treinador: ON DELETE SET NULL
    async excluir(id, sessao) {
      await colecao('planos').updateMany(
        { id_treinador: id },
        { $set: { id_treinador: null } },
        { session: sessao },
      );
      return colecao('treinadores').deleteOne({ _id: id }, { session: sessao });
    },
  },

  tipo_treino: {
    titulo: 'Tipos de treino',
    colecao: 'tipos_treino',
    id: 'id_tipo_treino',
    campos: [
      { chave: 'nome', rotulo: 'Nome', tipo: 'texto', req: true },
      { chave: 'descricao', rotulo: 'Descrição', tipo: 'texto' },
      { chave: 'intensidade', rotulo: 'Intensidade (1–5)', tipo: 'inteiro', req: true },
    ],
    listar: () => [
      contarRelacionados('treinos', '_id', 'id_tipo_treino', 'treinos'),
      // quantos itens de cronograma, em todos os planos, usam este tipo
      {
        $lookup: {
          from: 'planos',
          localField: '_id',
          foreignField: 'cronograma.id_tipo_treino',
          let: { id: '$_id' },
          pipeline: [
            {
              $project: {
                n: { $size: { $filter: { input: '$cronograma', cond: { $eq: ['$$this.id_tipo_treino', '$$id'] } } } },
              },
            },
          ],
          as: 'planejados',
        },
      },
      { $sort: { intensidade: 1, nome: 1 } },
      {
        $project: {
          _id: 0,
          id_tipo_treino: '$_id',
          nome: '$nome',
          intensidade: '$intensidade',
          descricao: '$descricao',
          treinos: { $size: '$treinos' },
          treinos_planejados: { $sum: '$planejados.n' },
        },
      },
    ],
    // treino e treino planejado: ON DELETE RESTRICT
    async excluir(id, sessao) {
      const emTreinos = await colecao('treinos').countDocuments({ id_tipo_treino: id }, { session: sessao });
      const emCronogramas = await colecao('planos').countDocuments(
        { 'cronograma.id_tipo_treino': id },
        { session: sessao },
      );
      if (emTreinos + emCronogramas > 0) {
        throw new ErroDeIntegridade(
          'Este tipo de treino está em uso em treinos ou cronogramas — remova-os antes ou ajuste o vínculo.',
        );
      }
      return colecao('tipos_treino').deleteOne({ _id: id }, { session: sessao });
    },
  },

  percurso: {
    titulo: 'Meus percursos',
    colecao: 'percursos',
    id: 'id_percurso',
    escopoCorredor: true,
    campos: [
      { chave: 'nome', rotulo: 'Nome', tipo: 'texto', req: true },
      { chave: 'distancia_km', rotulo: 'Distância (km)', tipo: 'numero', req: true },
      { chave: 'terreno', rotulo: 'Terreno', tipo: 'opcao', opcoes: TERRENOS, req: true },
      { chave: 'ganho_elevacao_m', rotulo: 'Ganho de elevação (m)', tipo: 'inteiro' },
      { chave: 'cidade', rotulo: 'Cidade', tipo: 'texto' },
      { chave: 'referencia', rotulo: 'Ponto de partida', tipo: 'texto' },
      { chave: 'ativo', rotulo: 'Ativo', tipo: 'bool', padrao: true },
    ],
    listar: (idCorredor) => [
      { $match: { id_corredor: idCorredor } },
      contarRelacionados('treinos', '_id', 'id_percurso', 'treinos'),
      { $sort: { nome: 1 } },
      {
        $project: {
          _id: 0,
          id_percurso: '$_id',
          nome: '$nome',
          distancia_km: '$distancia_km',
          terreno: '$terreno',
          ganho_elevacao_m: '$ganho_elevacao_m',
          cidade: '$cidade',
          ativo: '$ativo',
          treinos: { $size: '$treinos' },
        },
      },
    ],
    // treino.id_percurso e treino_planejado.id_percurso: ON DELETE SET NULL
    async excluir(id, sessao) {
      await colecao('treinos').updateMany(
        { id_percurso: id },
        { $set: { id_percurso: null } },
        { session: sessao },
      );
      await colecao('planos').updateMany(
        { 'cronograma.id_percurso': id },
        { $set: { 'cronograma.$[s].id_percurso': null } },
        { arrayFilters: [{ 's.id_percurso': id }], session: sessao },
      );
      return colecao('percursos').deleteOne({ _id: id }, { session: sessao });
    },
  },

  equipamento: {
    titulo: 'Meus tênis e equipamentos',
    colecao: 'equipamentos',
    // a listagem lê da view, que já soma os km lançados nos treinos
    colecaoListagem: 'vw_equipamento_uso',
    id: 'id_equipamento',
    escopoCorredor: true,
    campos: [
      { chave: 'marca', rotulo: 'Marca', tipo: 'texto', req: true },
      { chave: 'modelo', rotulo: 'Modelo', tipo: 'texto', req: true },
      { chave: 'tipo', rotulo: 'Tipo', tipo: 'opcao', opcoes: TIPOS_EQUIPAMENTO, req: true },
      { chave: 'data_aquisicao', rotulo: 'Data de aquisição', tipo: 'data' },
      { chave: 'vida_util_km', rotulo: 'Vida útil (km)', tipo: 'numero', req: true, padrao: 800 },
      { chave: 'aposentado', rotulo: 'Aposentado', tipo: 'bool', padrao: false },
      { chave: 'observacao', rotulo: 'Observação', tipo: 'texto' },
    ],
    listar: (idCorredor) => [
      { $match: { id_corredor: idCorredor } },
      { $sort: { desgaste_pct: -1 } },
      {
        $project: {
          id_equipamento: '$id_equipamento',
          equipamento: '$equipamento',
          tipo: '$tipo',
          km_acumulados: '$km_acumulados',
          vida_util_km: '$vida_util_km',
          desgaste_pct: '$desgaste_pct',
          treinos_realizados: '$treinos_realizados',
          ultimo_uso: { $ifNull: ['$ultimo_uso', null] },
          situacao: { $cond: ['$aposentado', 'Aposentado', 'Em uso'] },
        },
      },
    ],
    // os treinos em que o equipamento aparece, a partir do array embutido
    historico: (idEquipamento) => [
      { $match: { 'equipamentos.id_equipamento': idEquipamento } },
      { $unwind: '$equipamentos' },
      { $match: { 'equipamentos.id_equipamento': idEquipamento } },
      { $lookup: { from: 'tipos_treino', localField: 'id_tipo_treino', foreignField: '_id', as: 'tt' } },
      { $lookup: { from: 'percursos', localField: 'id_percurso', foreignField: '_id', as: 'pc' } },
      { $sort: { data_treino: -1 } },
      {
        $project: {
          _id: 0,
          data_treino: '$data_treino',
          tipo_treino: { $first: '$tt.nome' },
          km_atribuidos: '$equipamentos.km_atribuidos',
          percurso: { $ifNull: [{ $first: '$pc.nome' }, null] },
        },
      },
    ],
    // treino_equipamento: ON DELETE CASCADE — o vínculo sai do array de cada treino
    async excluir(id, sessao) {
      await colecao('treinos').updateMany(
        { 'equipamentos.id_equipamento': id },
        { $pull: { equipamentos: { id_equipamento: id } } },
        { session: sessao },
      );
      return colecao('equipamentos').deleteOne({ _id: id }, { session: sessao });
    },
    extras: [
      {
        rotulo: 'Ver onde este equipamento já rodou',
        async executar(ctx, entidade) {
          const id = await selecionarRegistro(ctx, entidade, 'Qual equipamento?');
          if (id === null) {
            return;
          }
          ui.tabela(await agregar('treinos', entidade.historico(id)), {
            vazio: 'Este equipamento ainda não foi usado em nenhum treino.',
          });
        },
      },
    ],
  },

  plano: {
    titulo: 'Meus planos de treino',
    colecao: 'planos',
    id: 'id_plano',
    escopoCorredor: true,
    // todo plano nasce com o cronograma vazio
    novoDocumento: () => ({ cronograma: [] }),
    campos: [
      { chave: 'id_treinador', rotulo: 'Treinador', tipo: 'fk', opcoes: 'treinador', opcional: true },
      { chave: 'nome', rotulo: 'Nome', tipo: 'texto', req: true },
      { chave: 'objetivo', rotulo: 'Objetivo', tipo: 'texto' },
      { chave: 'data_inicio', rotulo: 'Início', tipo: 'data', req: true },
      { chave: 'data_fim', rotulo: 'Fim', tipo: 'data' },
      { chave: 'descricao', rotulo: 'Descrição', tipo: 'texto' },
    ],
    listar: (idCorredor) => [
      { $match: { id_corredor: idCorredor } },
      { $lookup: { from: 'treinadores', localField: 'id_treinador', foreignField: '_id', as: 'tr' } },
      contarRelacionados('treinos', '_id', 'id_plano', 'treinos'),
      { $sort: { data_inicio: -1 } },
      {
        $project: {
          _id: 0,
          id_plano: '$_id',
          nome: '$nome',
          treinador: { $ifNull: [{ $first: '$tr.nome' }, '—'] },
          objetivo: '$objetivo',
          data_inicio: '$data_inicio',
          data_fim: '$data_fim',
          treinos_planejados: { $size: '$cronograma' },
          treinos: { $size: '$treinos' },
        },
      },
    ],
    // O cronograma vai junto com o documento (era ON DELETE CASCADE).
    // treino.id_plano, treino.id_treino_planejado e inscricao.id_plano: SET NULL
    async excluir(id, sessao) {
      await colecao('treinos').updateMany(
        { id_plano: id },
        { $set: { id_plano: null, id_treino_planejado: null } },
        { session: sessao },
      );
      await colecao('inscricoes').updateMany(
        { id_plano: id },
        { $set: { id_plano: null } },
        { session: sessao },
      );
      return colecao('planos').deleteOne({ _id: id }, { session: sessao });
    },
  },

  prova: {
    titulo: 'Provas',
    colecao: 'provas',
    id: 'id_prova',
    campos: [
      { chave: 'nome', rotulo: 'Nome', tipo: 'texto', req: true },
      { chave: 'data_prova', rotulo: 'Data', tipo: 'data', req: true },
      { chave: 'distancia_km', rotulo: 'Distância (km)', tipo: 'numero', req: true },
      { chave: 'cidade', rotulo: 'Cidade', tipo: 'texto' },
      { chave: 'uf', rotulo: 'UF', tipo: 'texto' },
      { chave: 'organizador', rotulo: 'Organizador', tipo: 'texto' },
    ],
    listar: () => [
      contarRelacionados('inscricoes', '_id', 'id_prova', 'inscritos', { status: { $ne: 'Cancelado' } }),
      { $sort: { data_prova: -1 } },
      {
        $project: {
          _id: 0,
          id_prova: '$_id',
          nome: '$nome',
          data_prova: '$data_prova',
          distancia_km: '$distancia_km',
          local: { $concat: ['$cidade', '/', '$uf'] },
          organizador: '$organizador',
          inscritos: { $size: '$inscritos' },
        },
      },
    ],
    // recorde.id_prova: SET NULL · inscricao.id_prova: CASCADE
    async excluir(id, sessao) {
      await colecao('recordes').updateMany(
        { id_prova: id },
        { $set: { id_prova: null } },
        { session: sessao },
      );
      await colecao('inscricoes').deleteMany({ id_prova: id }, { session: sessao });
      return colecao('provas').deleteOne({ _id: id }, { session: sessao });
    },
  },

  recorde: {
    titulo: 'Meus recordes',
    colecao: 'recordes',
    id: 'id_recorde',
    escopoCorredor: true,
    campos: [
      { chave: 'id_prova', rotulo: 'Prova de origem', tipo: 'fk', opcoes: 'prova', opcional: true },
      { chave: 'distancia_km', rotulo: 'Distância (km)', tipo: 'numero', req: true },
      { chave: 'melhor_tempo_seg', rotulo: 'Melhor tempo (hh:mm:ss)', tipo: 'tempo', req: true },
      { chave: 'data_registro', rotulo: 'Data do registro', tipo: 'data', req: true },
    ],
    listar: (idCorredor) => [
      { $match: { id_corredor: idCorredor } },
      { $lookup: { from: 'provas', localField: 'id_prova', foreignField: '_id', as: 'pv' } },
      { $sort: { distancia_km: 1 } },
      {
        $project: {
          _id: 0,
          id_recorde: '$_id',
          distancia_km: '$distancia_km',
          melhor_tempo_seg: '$melhor_tempo_seg',
          pace_seg: { $round: [{ $divide: ['$melhor_tempo_seg', '$distancia_km'] }, 0] },
          data_registro: '$data_registro',
          origem: { $ifNull: [{ $first: '$pv.nome' }, 'Treino'] },
        },
      },
    ],
    async excluir(id, sessao) {
      return colecao('recordes').deleteOne({ _id: id }, { session: sessao });
    },
  },
};

// ─── Operações genéricas ──────────────────────────────────────────────────────

async function lerCampo(campo, ctx, valorAtual) {
  const atual = valorAtual instanceof Date ? isoDe(valorAtual) : valorAtual;
  const padrao = atual !== undefined && atual !== null ? atual : campo.padrao;

  if (campo.tipo === 'fk') {
    return ui.escolher(campo.rotulo, await buscarOpcoes(campo.opcoes, ctx.corredorId), {
      permitirVazio: campo.opcional,
    });
  }

  for (;;) {
    let bruto;
    if (campo.tipo === 'bool') {
      bruto = await ui.perguntar(`${campo.rotulo} (s/n)`, padrao ? 's' : 'n');
      return bruto.toLowerCase().startsWith('s');
    }
    if (campo.tipo === 'opcao') {
      bruto = await ui.perguntar(`${campo.rotulo} [${campo.opcoes.join('/')}]`, padrao ?? '');
      if (bruto === '' && !campo.req) {
        return null;
      }
      const achado = campo.opcoes.find((o) => o.toLowerCase() === bruto.toLowerCase());
      if (achado) {
        return achado;
      }
      ui.aviso('Valor fora da lista.');
      continue;
    }

    const padraoExibido =
      campo.tipo === 'tempo' && typeof padrao === 'number' ? ui.segParaRelogio(padrao) : padrao;
    bruto = await ui.perguntar(campo.rotulo, padraoExibido ?? '');

    if (bruto === '') {
      if (campo.req) {
        ui.aviso('Campo obrigatório.');
        continue;
      }
      return null;
    }
    if (campo.tipo === 'numero' || campo.tipo === 'inteiro') {
      const n = Number(bruto.replace(',', '.'));
      if (Number.isNaN(n)) {
        ui.aviso('Informe um número.');
        continue;
      }
      return campo.tipo === 'inteiro' ? Math.round(n) : n;
    }
    if (campo.tipo === 'tempo') {
      const seg = ui.relogioParaSeg(bruto);
      if (seg === null || seg <= 0) {
        ui.aviso('Use mm:ss ou hh:mm:ss.');
        continue;
      }
      return Math.round(seg);
    }
    if (campo.tipo === 'data') {
      const iso = normalizarData(bruto);
      if (!iso) {
        ui.aviso('Use DD/MM/AAAA ou AAAA-MM-DD.');
        continue;
      }
      return paraData(iso);
    }
    return bruto;
  }
}

// aceita DD/MM/AAAA ou AAAA-MM-DD; devolve AAAA-MM-DD
export function normalizarData(texto) {
  const limpo = String(texto ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(limpo)) {
    return limpo;
  }
  const achado = limpo.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (achado) {
    return `${achado[3]}-${achado[2].padStart(2, '0')}-${achado[1].padStart(2, '0')}`;
  }
  return null;
}

function linhasDaListagem(ctx, entidade) {
  return agregar(entidade.colecaoListagem ?? entidade.colecao, entidade.listar(ctx.corredorId));
}

async function listar(ctx, entidade) {
  ui.tabela(await linhasDaListagem(ctx, entidade), { vazio: 'Nada cadastrado ainda.' });
}

async function selecionarRegistro(ctx, entidade, rotulo = 'Qual deles?') {
  const linhas = await linhasDaListagem(ctx, entidade);
  if (linhas.length === 0) {
    ui.info('Nada cadastrado ainda.');
    return null;
  }
  const escolhida = await ui.escolherDaLista(linhas, rotulo);
  return escolhida ? Number(escolhida[entidade.id]) : null;
}

async function inserir(ctx, entidade) {
  ui.subtitulo(`Novo registro — ${entidade.titulo}`);
  const campos = {};
  for (const campo of entidade.campos) {
    campos[campo.chave] = await lerCampo(campo, ctx, undefined);
  }
  const documento = {
    _id: await proximoId(entidade.colecao),
    ...(entidade.escopoCorredor ? { id_corredor: ctx.corredorId } : {}),
    ...campos,
    ...(entidade.novoDocumento ? entidade.novoDocumento() : {}),
  };
  await colecao(entidade.colecao).insertOne(documento);
  ui.sucesso('Pronto, adicionado.');
}

async function atualizar(ctx, entidade) {
  const id = await selecionarRegistro(ctx, entidade, 'Qual você quer editar?');
  if (id === null) {
    return;
  }
  const atual = await colecao(entidade.colecao).findOne({ _id: id });
  ui.subtitulo('Deixe em branco (Enter) para manter o valor atual');

  const alteracoes = {};
  for (const campo of entidade.campos) {
    alteracoes[campo.chave] = await lerCampo(campo, ctx, atual[campo.chave]);
  }
  await colecao(entidade.colecao).updateOne({ _id: id }, { $set: alteracoes });
  ui.sucesso('Alterações salvas.');
}

async function excluir(ctx, entidade) {
  const id = await selecionarRegistro(ctx, entidade, 'Qual você quer excluir?');
  if (id === null) {
    return;
  }
  if (!(await ui.confirmar('Tem certeza? Isso não pode ser desfeito.'))) {
    return;
  }
  try {
    await emTransacao((sessao) => entidade.excluir(id, sessao));
    ui.sucesso('Excluído.');
  } catch (e) {
    ui.erro(traduzirErro(e));
  }
}

// nomes dos campos que o validador $jsonSchema recusou
function camposRecusados(e) {
  const nomes = new Set();
  const visitar = (no) => {
    if (Array.isArray(no)) {
      no.forEach(visitar);
    } else if (no && typeof no === 'object') {
      if (typeof no.propertyName === 'string') {
        nomes.add(no.propertyName);
      }
      Object.values(no).forEach(visitar);
    }
  };
  visitar(e.errInfo?.details);
  return [...nomes];
}

export function traduzirErro(e) {
  if (e instanceof ErroDeIntegridade) {
    return e.message;
  }
  if (e?.name === 'MongoServerSelectionError') {
    return 'Sem conexão com o MongoDB. Rode ./iniciar.sh ou confira o arquivo .env.';
  }
  switch (e?.code) {
    case 11000: // índice único violado
      return 'Já existe um registro com esse valor — ele precisa ser único.';
    case 121: { // validador da coleção recusou o documento
      const campos = camposRecusados(e);
      return 'Algum valor está fora do permitido' + (campos.length ? ` (${campos.join(', ')}).` : '.');
    }
    default:
      return e?.message ?? String(e);
  }
}

export async function menuEntidade(ctx, chave) {
  const entidade = ENTIDADES[chave];
  for (;;) {
    ui.titulo(entidade.titulo);
    const opcoes = [
      { valor: 'listar', rotulo: 'Ver todos' },
      { valor: 'inserir', rotulo: 'Adicionar' },
      { valor: 'atualizar', rotulo: 'Editar' },
      { valor: 'excluir', rotulo: 'Excluir' },
      ...(entidade.extras ?? []).map((e, i) => ({ valor: `extra:${i}`, rotulo: e.rotulo })),
    ];
    const escolha = await ui.menu('O que você quer fazer?', opcoes);
    if (escolha === null) {
      return;
    }

    try {
      if (escolha === 'listar') {
        await listar(ctx, entidade);
      } else if (escolha === 'inserir') {
        await inserir(ctx, entidade);
      } else if (escolha === 'atualizar') {
        await atualizar(ctx, entidade);
      } else if (escolha === 'excluir') {
        await excluir(ctx, entidade);
      } else if (escolha.startsWith('extra:')) {
        await entidade.extras[Number(escolha.split(':')[1])].executar(ctx, entidade);
      }
    } catch (e) {
      ui.erro(traduzirErro(e));
    }
    await ui.pausar();
  }
}

export async function menuCadastros(ctx) {
  for (;;) {
    ui.titulo('Meus cadastros');
    const escolha = await ui.menu(
      'O que você quer gerenciar?',
      Object.entries(ENTIDADES)
        .filter(([, e]) => !e.soNaConta) // o perfil fica em "Minha conta"
        .map(([chave, e]) => ({ valor: chave, rotulo: e.titulo })),
    );
    if (escolha === null) {
      return;
    }
    await menuEntidade(ctx, escolha);
  }
}

export { selecionarRegistro };
