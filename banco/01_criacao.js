// Cadência — Fase 2: criação do banco (MongoDB 7+, executar com mongosh)
//
//   mongosh "mongodb://localhost:27017/?directConnection=true" --file banco/01_criacao.js
//
// Equivale ao sql/01_schema.sql da Fase 1. Cada tabela virou uma coleção com
// validador $jsonSchema (o papel dos CHECK / NOT NULL / tipos) e índices
// (o papel das PRIMARY KEY, UNIQUE e índices de apoio).
//
// Duas tabelas associativas da Fase 1 deixaram de ser coleções e passaram a
// viver DENTRO de outro documento:
//   treino_planejado    → array "cronograma" dentro de cada documento de planos
//   treino_equipamento  → array "equipamentos" dentro de cada documento de treinos
// O porquê de cada escolha está em docs/modelo-de-dados.md.

const banco = db.getSiblingDB(typeof NOME_BANCO !== 'undefined' ? NOME_BANCO : 'cadencia');

// Equivalente ao DROP TABLE ... CASCADE: apaga coleções, views e índices.
banco.dropDatabase();

// Atalhos para os tipos BSON usados nos validadores.
const INTEIRO = { bsonType: 'int' };
const NUMERO = { bsonType: 'number' };            // int, long, double ou decimal
const DATA = { bsonType: 'date' };
const BOOL = { bsonType: 'bool' };
const texto = (max) => ({ bsonType: 'string', minLength: 1, maxLength: max });
const opcional = (tipo) => ({ ...tipo, bsonType: [].concat(tipo.bsonType, 'null') });
const positivo = (tipo) => ({ ...tipo, exclusiveMinimum: true, minimum: 0 });
const lista = (...valores) => ({ enum: valores });
const opcionalLista = (...valores) => ({ enum: [...valores, null] });

function criar(nome, propriedades, obrigatorios, regrasExtras) {
  const esquema = {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', ...obrigatorios],
      additionalProperties: false,
      properties: { _id: INTEIRO, ...propriedades },
    },
  };
  // Regras que envolvem mais de um campo (os CHECK de tabela da Fase 1).
  const validador = regrasExtras ? { $and: [esquema, ...regrasExtras] } : esquema;
  banco.createCollection(nome, {
    validator: validador,
    validationLevel: 'strict',
    validationAction: 'error',
  });
  print(`  coleção ${nome}`);
}

// ─── Gerador de identificadores ───────────────────────────────────────────────
// Substitui o SERIAL: um documento por coleção, com o último _id entregue.
// A aplicação faz findOneAndUpdate({ _id: 'treinos' }, { $inc: { seq: 1 } }).
criar('contadores', {
  _id: { bsonType: 'string' },
  seq: INTEIRO,
}, ['seq']);

// ─── ENTIDADES ────────────────────────────────────────────────────────────────

// corredor — a meta virou um subdocumento: ou tem os dois campos, ou é null
// (equivale ao CHECK ck_corredor_meta_completa).
criar('corredores', {
  nome: texto(120),
  email: texto(160),
  senha_hash: texto(120),
  sexo: opcionalLista('M', 'F', 'O'),
  data_nascimento: opcional(DATA),
  meta: {
    bsonType: ['object', 'null'],
    required: ['distancia_km', 'tempo_seg'],
    additionalProperties: false,
    properties: {
      distancia_km: positivo(NUMERO),
      tempo_seg: positivo(INTEIRO),
    },
  },
}, ['nome', 'email', 'senha_hash', 'sexo', 'data_nascimento', 'meta']);

criar('treinadores', {
  nome: texto(120),
  cref: opcional(texto(20)),
  email: opcional(texto(160)),
  telefone: opcional(texto(20)),
  assessoria: opcional(texto(120)),
  especialidade: opcional(texto(160)),
  ativo: BOOL,
}, ['nome', 'cref', 'email', 'telefone', 'assessoria', 'especialidade', 'ativo']);

criar('tipos_treino', {
  nome: texto(40),
  descricao: opcional(texto(200)),
  intensidade: { bsonType: 'int', minimum: 1, maximum: 5 },
}, ['nome', 'descricao', 'intensidade']);

criar('percursos', {
  id_corredor: INTEIRO,
  nome: texto(120),
  distancia_km: positivo(NUMERO),
  terreno: lista('Asfalto', 'Trilha', 'Esteira', 'Pista', 'Areia', 'Misto'),
  ganho_elevacao_m: { bsonType: ['int', 'null'], minimum: 0 },
  cidade: opcional(texto(80)),
  referencia: opcional(texto(160)),
  ativo: BOOL,
}, ['id_corredor', 'nome', 'distancia_km', 'terreno', 'ganho_elevacao_m', 'cidade',
    'referencia', 'ativo']);

criar('equipamentos', {
  id_corredor: INTEIRO,
  marca: texto(60),
  modelo: texto(80),
  tipo: lista('Tênis', 'Relógio', 'Cinta cardíaca', 'Vestuário', 'Outro'),
  data_aquisicao: opcional(DATA),
  vida_util_km: positivo(NUMERO),
  aposentado: BOOL,
  observacao: opcional(texto(200)),
}, ['id_corredor', 'marca', 'modelo', 'tipo', 'data_aquisicao', 'vida_util_km',
    'aposentado', 'observacao']);

// plano — leva embutido o seu cronograma (a antiga tabela treino_planejado).
// O treino planejado só existe dentro de um plano: apagar o plano apaga o
// cronograma junto, sem precisar de ON DELETE CASCADE.
const TREINO_PLANEJADO = {
  bsonType: 'object',
  required: ['id_treino_planejado', 'id_percurso', 'id_tipo_treino', 'data_planejada',
             'distancia_alvo_km', 'pace_alvo_seg', 'status', 'orientacao'],
  additionalProperties: false,
  properties: {
    id_treino_planejado: INTEIRO,
    id_percurso: opcional(INTEIRO),
    id_tipo_treino: INTEIRO,
    data_planejada: DATA,
    distancia_alvo_km: positivo(NUMERO),
    pace_alvo_seg: opcional(positivo(INTEIRO)),
    status: lista('Prescrita', 'Cumprida', 'Perdida'),
    orientacao: opcional(texto(300)),
  },
};

criar('planos', {
  id_corredor: INTEIRO,
  id_treinador: opcional(INTEIRO),
  nome: texto(120),
  objetivo: opcional(texto(200)),
  data_inicio: DATA,
  data_fim: opcional(DATA),
  descricao: opcional({ bsonType: 'string' }),
  cronograma: { bsonType: 'array', items: TREINO_PLANEJADO },
}, ['id_corredor', 'id_treinador', 'nome', 'objetivo', 'data_inicio', 'data_fim',
    'descricao', 'cronograma'], [
  // ck_plano_periodo: data_fim IS NULL OR data_fim >= data_inicio
  { $expr: { $or: [{ $eq: ['$data_fim', null] }, { $gte: ['$data_fim', '$data_inicio'] }] } },
]);

// prova — compartilhada entre corredores.
criar('provas', {
  nome: texto(140),
  data_prova: DATA,
  distancia_km: positivo(NUMERO),
  cidade: opcional(texto(80)),
  uf: opcional({ bsonType: 'string', minLength: 2, maxLength: 2 }),
  organizador: opcional(texto(120)),
}, ['nome', 'data_prova', 'distancia_km', 'cidade', 'uf', 'organizador']);

criar('recordes', {
  id_corredor: INTEIRO,
  id_prova: opcional(INTEIRO),
  distancia_km: positivo(NUMERO),
  melhor_tempo_seg: positivo(INTEIRO),
  data_registro: DATA,
}, ['id_corredor', 'id_prova', 'distancia_km', 'melhor_tempo_seg', 'data_registro']);

// ─── ASSOCIATIVAS ─────────────────────────────────────────────────────────────

// treino — corredor × plano × percurso × treino planejado × tipo de treino.
// Leva embutidos os equipamentos usados (a antiga tabela treino_equipamento):
// apagar o treino apaga os vínculos junto.
criar('treinos', {
  id_corredor: INTEIRO,
  id_plano: opcional(INTEIRO),
  id_percurso: opcional(INTEIRO),
  id_treino_planejado: opcional(INTEIRO),
  id_tipo_treino: INTEIRO,
  data_treino: DATA,
  distancia_km: positivo(NUMERO),
  duracao_seg: positivo(INTEIRO),
  percepcao_esforco: { bsonType: ['int', 'null'], minimum: 1, maximum: 10 },
  observacao: opcional(texto(300)),
  equipamentos: {
    bsonType: 'array',
    items: {
      bsonType: 'object',
      required: ['id_equipamento', 'km_atribuidos'],
      additionalProperties: false,
      properties: {
        id_equipamento: INTEIRO,
        km_atribuidos: positivo(NUMERO),
      },
    },
  },
}, ['id_corredor', 'id_plano', 'id_percurso', 'id_treino_planejado', 'id_tipo_treino',
    'data_treino', 'distancia_km', 'duracao_seg', 'percepcao_esforco', 'observacao',
    'equipamentos']);

// inscricao — corredor × prova × plano.
criar('inscricoes', {
  id_corredor: INTEIRO,
  id_prova: INTEIRO,
  id_plano: opcional(INTEIRO),
  data_inscricao: DATA,
  valor_pago: { bsonType: 'number', minimum: 0 },
  numero_peito: opcional(texto(10)),
  categoria: opcional(texto(30)),
  status: lista('Inscrito', 'Confirmado', 'Concluído', 'Cancelado'),
  tempo_liquido_seg: opcional(positivo(INTEIRO)),
  colocacao_geral: opcional(positivo(INTEIRO)),
  colocacao_categoria: opcional(positivo(INTEIRO)),
}, ['id_corredor', 'id_prova', 'id_plano', 'data_inscricao', 'valor_pago', 'numero_peito',
    'categoria', 'status', 'tempo_liquido_seg', 'colocacao_geral', 'colocacao_categoria'], [
  // ck_inscricao_resultado: concluído <=> tem tempo
  { $expr: { $eq: [{ $eq: ['$status', 'Concluído'] }, { $ne: ['$tempo_liquido_seg', null] }] } },
]);

// ─── ÍNDICES ──────────────────────────────────────────────────────────────────
// Unicidade (as UNIQUE da Fase 1). Onde a coluna aceitava NULL, o índice é
// parcial: no MongoDB, null também conta como valor repetido.

print('');
const indice = (colecao, chaves, opcoes) => {
  banco.getCollection(colecao).createIndex(chaves, opcoes);
  print(`  índice ${opcoes.name}`);
};

// e-mail único sem diferenciar maiúsculas (collation de força 2)
indice('corredores', { email: 1 }, {
  name: 'uq_corredor_email', unique: true, collation: { locale: 'pt', strength: 2 },
});
indice('treinadores', { cref: 1 }, {
  name: 'uq_treinador_cref', unique: true, partialFilterExpression: { cref: { $type: 'string' } },
});
indice('tipos_treino', { nome: 1 }, { name: 'uq_tipo_treino_nome', unique: true });
indice('percursos', { id_corredor: 1, nome: 1 }, { name: 'uq_percurso_nome', unique: true });
indice('planos', { id_corredor: 1, nome: 1 }, { name: 'uq_plano_nome', unique: true });
indice('provas', { nome: 1, data_prova: 1 }, { name: 'uq_prova', unique: true });
indice('recordes', { id_corredor: 1, distancia_km: 1 }, { name: 'uq_recorde', unique: true });

// um treino planejado é cumprido por no máximo um treino
indice('treinos', { id_treino_planejado: 1 }, {
  name: 'uq_treino_planejado',
  unique: true,
  partialFilterExpression: { id_treino_planejado: { $type: 'int' } },
});

// uma inscrição ativa por prova (cancelar libera nova inscrição)
indice('inscricoes', { id_corredor: 1, id_prova: 1 }, {
  name: 'uq_inscricao_ativa',
  unique: true,
  partialFilterExpression: { status: { $in: ['Inscrito', 'Confirmado', 'Concluído'] } },
});

// Apoio às consultas e aos relatórios.
indice('treinos', { id_corredor: 1, data_treino: -1 }, { name: 'idx_treino_corredor_data' });
indice('treinos', { id_plano: 1 }, { name: 'idx_treino_plano' });
indice('treinos', { id_percurso: 1 }, { name: 'idx_treino_percurso' });
indice('treinos', { 'equipamentos.id_equipamento': 1 }, { name: 'idx_treino_equipamento' });
indice('planos', { 'cronograma.id_treino_planejado': 1 }, { name: 'idx_plano_treino_planejado' });
indice('planos', { id_treinador: 1 }, { name: 'idx_plano_treinador' });
indice('percursos', { id_corredor: 1 }, { name: 'idx_percurso_corredor' });
indice('equipamentos', { id_corredor: 1 }, { name: 'idx_equipamento_corredor' });
indice('inscricoes', { id_corredor: 1, status: 1 }, { name: 'idx_inscricao_corredor' });
indice('inscricoes', { id_prova: 1 }, { name: 'idx_inscricao_prova' });

print('\nEstrutura criada.');
