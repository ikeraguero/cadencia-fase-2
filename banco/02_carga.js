// Cadência — Fase 2: dados de exemplo (executar com mongosh, depois do 01_criacao.js)
//
//   mongosh "mongodb://localhost:27017/?directConnection=true" --file banco/02_carga.js
//
// Os mesmos dados do sql/02_carga.sql da Fase 1, com datas relativas a hoje.
// "Hoje" é a data local da máquina; quem chama pode fixá-la antes do arquivo:
//   mongosh ... --eval "var HOJE_ISO = '2026-11-09'" --file banco/02_carga.js

const banco = db.getSiblingDB(typeof NOME_BANCO !== 'undefined' ? NOME_BANCO : 'cadencia');

function hojeLocal() {
  const agora = new Date();
  return new Date(Date.UTC(agora.getFullYear(), agora.getMonth(), agora.getDate()));
}

// As datas são gravadas como BSON Date à meia-noite UTC.
const HOJE = typeof HOJE_ISO !== 'undefined' ? new Date(HOJE_ISO + 'T00:00:00Z') : hojeLocal();
const dia = (n) => new Date(HOJE.getTime() + n * 86400000);           // CURRENT_DATE + n
const data = (iso) => new Date(iso + 'T00:00:00Z');
const arred = (x, casas) => Math.round((x + Number.EPSILON) * 10 ** casas) / 10 ** casas;

// Equivalente ao TRUNCATE ... RESTART IDENTITY.
for (const nome of ['inscricoes', 'treinos', 'recordes', 'planos', 'equipamentos', 'percursos',
                    'provas', 'tipos_treino', 'treinadores', 'corredores', 'contadores']) {
  banco.getCollection(nome).deleteMany({});
}

// ─── Catálogo de tipos de treino ──────────────────────────────────────────────
banco.tipos_treino.insertMany([
  { _id: 1, nome: 'Regenerativo',   descricao: 'Rodagem leve para recuperação ativa',            intensidade: 1 },
  { _id: 2, nome: 'Longo',          descricao: 'Volume prolongado em intensidade moderada',      intensidade: 3 },
  { _id: 3, nome: 'Intervalado',    descricao: 'Tiros com recuperação entre as repetições',      intensidade: 5 },
  { _id: 4, nome: 'Tempo run',      descricao: 'Esforço contínuo próximo ao limiar anaeróbio',   intensidade: 4 },
  { _id: 5, nome: 'Fartlek',        descricao: 'Variações livres de ritmo ao longo do percurso', intensidade: 3 },
  { _id: 6, nome: 'Ritmo de prova', descricao: 'Simulação do pace-alvo da prova',                intensidade: 4 },
  { _id: 7, nome: 'Tiros',          descricao: 'Repetições curtas em velocidade máxima',         intensidade: 5 },
]);
const TIPOS = Object.fromEntries(banco.tipos_treino.find().toArray().map((t) => [t._id, t]));

// ─── Corredores (senha dos dois: cadencia — formato scrypt:<sal>:<hash>) ──────
banco.corredores.insertMany([
  {
    _id: 1, nome: 'Iker Aguero', email: 'iker@exemplo.com',
    senha_hash: 'scrypt:8d4bf2d7f6c47ed2e443e7f753681923:d7e297cea66729bfd84ad62f0597c735269f993c1ddd4a0f3a72212a550dee45',
    sexo: 'M', data_nascimento: data('1998-04-22'),
    meta: { distancia_km: 21.0975, tempo_seg: 6300 },
  },
  {
    _id: 2, nome: 'Marina Fontes', email: 'marina@exemplo.com',
    senha_hash: 'scrypt:91e0f5c21844fd4cb4d4dbe4b4ecb837:935d88582e2696daa400caa8be9d0cc2128b6faa5605eddb2c8ede16edcca7f5',
    sexo: 'F', data_nascimento: data('1995-11-08'),
    meta: { distancia_km: 10, tempo_seg: 2700 },
  },
]);

// ─── Treinadores ──────────────────────────────────────────────────────────────
banco.treinadores.insertMany([
  { _id: 1, nome: 'Ana Ribeiro', cref: '012345-G/SC', email: 'ana.ribeiro@ritmolivre.com.br',
    telefone: '(48) 99811-4420', assessoria: 'Equipe Ritmo Livre',
    especialidade: 'Provas de rua de 10 km a maratona', ativo: true },
  { _id: 2, nome: 'Marcos Dalpiaz', cref: '087654-G/SC', email: 'marcos@passocerto.com.br',
    telefone: '(48) 99702-1188', assessoria: 'Assessoria Passo Certo',
    especialidade: 'Velocidade e provas de pista', ativo: true },
  { _id: 3, nome: 'Helena Vasques', cref: '033221-G/PR', email: 'helena@corridacerta.com.br',
    telefone: '(41) 99655-3390', assessoria: 'Corrida Certa',
    especialidade: 'Iniciantes e retomada pós-lesão', ativo: false },
]);

// ─── Percursos ────────────────────────────────────────────────────────────────
banco.percursos.insertMany([
  { _id: 1, id_corredor: 1, nome: 'Volta da Lagoa', distancia_km: 14, terreno: 'Asfalto',
    ganho_elevacao_m: 180, cidade: 'Florianópolis', referencia: 'Praça da Lagoa da Conceição', ativo: true },
  { _id: 2, id_corredor: 1, nome: 'Beira-Mar Norte', distancia_km: 6, terreno: 'Asfalto',
    ganho_elevacao_m: 15, cidade: 'Florianópolis', referencia: 'Ponte Hercílio Luz', ativo: true },
  { _id: 3, id_corredor: 1, nome: 'Trilha da Costa da Lagoa', distancia_km: 10, terreno: 'Trilha',
    ganho_elevacao_m: 430, cidade: 'Florianópolis', referencia: 'Canto dos Araçás', ativo: true },
  { _id: 4, id_corredor: 1, nome: 'Pista do CDS/UFSC', distancia_km: 8, terreno: 'Pista',
    ganho_elevacao_m: 0, cidade: 'Florianópolis', referencia: 'Portaria do CDS', ativo: true },
  { _id: 5, id_corredor: 1, nome: 'Esteira — academia', distancia_km: 6, terreno: 'Esteira',
    ganho_elevacao_m: 0, cidade: 'Florianópolis', referencia: 'Academia do bairro', ativo: false },
  { _id: 6, id_corredor: 2, nome: 'Parque de Coqueiros', distancia_km: 5, terreno: 'Asfalto',
    ganho_elevacao_m: 25, cidade: 'Florianópolis', referencia: 'Entrada principal', ativo: true },
]);

// ─── Equipamentos ─────────────────────────────────────────────────────────────
banco.equipamentos.insertMany([
  { _id: 1, id_corredor: 1, marca: 'Asics', modelo: 'Gel-Nimbus 26', tipo: 'Tênis',
    data_aquisicao: dia(-200), vida_util_km: 800, aposentado: false, observacao: 'Rodagem e treinos longos' },
  { _id: 2, id_corredor: 1, marca: 'Nike', modelo: 'Zoom Pegasus 41', tipo: 'Tênis',
    data_aquisicao: dia(-120), vida_util_km: 700, aposentado: false, observacao: 'Ritmo e intervalados' },
  { _id: 3, id_corredor: 1, marca: 'Mizuno', modelo: 'Wave Rider 26', tipo: 'Tênis',
    data_aquisicao: dia(-520), vida_util_km: 320, aposentado: true, observacao: 'Aposentado por desgaste do mediopé' },
  { _id: 4, id_corredor: 1, marca: 'Garmin', modelo: 'Forerunner 265', tipo: 'Relógio',
    data_aquisicao: dia(-300), vida_util_km: 20000, aposentado: false, observacao: null },
  { _id: 5, id_corredor: 1, marca: 'Polar', modelo: 'H10', tipo: 'Cinta cardíaca',
    data_aquisicao: dia(-300), vida_util_km: 20000, aposentado: false, observacao: 'Usada nos testes de limiar' },
  { _id: 6, id_corredor: 2, marca: 'Adidas', modelo: 'Adizero SL', tipo: 'Tênis',
    data_aquisicao: dia(-90), vida_util_km: 650, aposentado: false, observacao: null },
]);

// ─── Planos (o cronograma do plano 2 é preenchido logo abaixo) ────────────────
banco.planos.insertMany([
  { _id: 1, id_corredor: 1, id_treinador: 1, nome: 'Base aeróbica 2026',
    objetivo: 'Construir volume antes do ciclo específico',
    data_inicio: dia(-140), data_fim: dia(-85),
    descricao: 'Oito semanas de rodagem em intensidade baixa, com um longo semanal.',
    cronograma: [] },
  { _id: 2, id_corredor: 1, id_treinador: 1, nome: 'Meia de Florianópolis — 12 semanas',
    objetivo: 'Meia maratona abaixo de 1h45',
    data_inicio: dia(-56), data_fim: dia(28),
    descricao: 'Ciclo específico com intervalados na pista, ritmo de prova e longos progressivos.',
    cronograma: [] },
  { _id: 3, id_corredor: 2, id_treinador: 2, nome: 'Sub-45 nos 10 km',
    objetivo: 'Quebrar 45 minutos nos 10 km',
    data_inicio: dia(-30), data_fim: dia(60),
    descricao: 'Ênfase em limiar e tiros curtos.',
    cronograma: [] },
]);

// ─── Provas ───────────────────────────────────────────────────────────────────
banco.provas.insertMany([
  { _id: 1, nome: 'Volta à Ilha 5K', data_prova: dia(-112), distancia_km: 5,
    cidade: 'Florianópolis', uf: 'SC', organizador: 'Ilha Running' },
  { _id: 2, nome: 'Circuito das Estações 10K', data_prova: dia(-42), distancia_km: 10,
    cidade: 'São José', uf: 'SC', organizador: 'Yescom' },
  { _id: 3, nome: 'Meia Maratona de Florianópolis', data_prova: dia(28), distancia_km: 21.0975,
    cidade: 'Florianópolis', uf: 'SC', organizador: 'Prefeitura de Florianópolis' },
  { _id: 4, nome: 'Maratona de Porto Alegre', data_prova: dia(120), distancia_km: 42.195,
    cidade: 'Porto Alegre', uf: 'RS', organizador: 'Unimed POA' },
]);

// ─── Cronograma do plano 2: 12 semanas × 3 treinos por semana ─────────────────
// semana-tipo: [dia_offset, id_percurso, id_tipo_treino, km, pace_alvo]
const SEMANA_TIPO_PLANO_2 = [
  [2, 2, 1, 6.0, 375],    // terça  · Beira-Mar Norte · Regenerativo
  [4, 4, 3, 8.0, 286],    // quinta · Pista do CDS    · Intervalado
  [6, 1, 2, 14.0, 348],   // sábado · Volta da Lagoa  · Longo
];
const cronograma = [];
for (let semana = 0; semana <= 11; semana++) {
  for (const [offset, idPercurso, idTipo, km, pace] of SEMANA_TIPO_PLANO_2) {
    cronograma.push({
      id_treino_planejado: cronograma.length + 1,
      id_percurso: idPercurso,
      id_tipo_treino: idTipo,
      data_planejada: dia(-56 + semana * 7 + offset),
      distancia_alvo_km: arred(km * (1 + 0.04 * semana), 2),
      pace_alvo_seg: pace,
      status: 'Prescrita',
      orientacao: null,
    });
  }
}
banco.planos.updateOne({ _id: 2 }, { $push: { cronograma: { $each: cronograma } } });

// ─── Treinos executados ───────────────────────────────────────────────────────
const treinos = [];
const novoTreino = (campos) => treinos.push({ _id: treinos.length + 1, equipamentos: [], ...campos });

// do cronograma do plano 2 — os últimos 5 dias ficam sem treino, para demonstrar o registro
for (const s of cronograma) {
  const id = s.id_treino_planejado;
  if (!(s.data_planejada < dia(-5)) || id % 4 === 0) {
    continue;
  }
  const fator = 1 + ((id % 5) - 2) * 0.015;
  const tipo = TIPOS[s.id_tipo_treino].nome;
  novoTreino({
    id_corredor: 1,
    id_plano: 2,
    id_percurso: s.id_percurso,
    id_treino_planejado: id,
    id_tipo_treino: s.id_tipo_treino,
    data_treino: s.data_planejada,
    distancia_km: arred(s.distancia_alvo_km * fator, 2),
    duracao_seg: Math.round(s.distancia_alvo_km * fator * (s.pace_alvo_seg + ((id % 7) - 3) * 4)),
    percepcao_esforco: tipo === 'Regenerativo' ? 4 : tipo === 'Longo' ? 7 : 8,
    observacao: tipo === 'Intervalado' ? '8 × 800 m com 400 m de trote'
      : tipo === 'Longo' ? 'Ritmo confortável, últimos 3 km progressivos' : null,
  });
}

// plano 1: ciclo antigo, treinos com plano mas sem treino planejado
// semana-tipo: [dia_offset, id_percurso, id_tipo_treino, km, pace, esforço]
const SEMANA_TIPO_PLANO_1 = [
  [1, 2, 1, 6.0, 380, 3],    // segunda · Beira-Mar      · Regenerativo
  [3, 4, 4, 8.0, 300, 7],    // quarta  · Pista do CDS   · Tempo run
  [5, 2, 1, 6.0, 378, 3],    // sexta   · Beira-Mar      · Regenerativo
  [0, 1, 2, 12.0, 355, 6],   // domingo · Volta da Lagoa · Longo
];
for (let semana = 0; semana <= 7; semana++) {
  for (const [offset, idPercurso, idTipo, km, pace, esforco] of SEMANA_TIPO_PLANO_1) {
    novoTreino({
      id_corredor: 1,
      id_plano: 1,
      id_percurso: idPercurso,
      id_treino_planejado: null,
      id_tipo_treino: idTipo,
      data_treino: dia(-140 + semana * 7 + offset),
      distancia_km: arred(km * (1 + 0.03 * semana), 2),
      duracao_seg: Math.round(km * (1 + 0.03 * semana) * pace),
      percepcao_esforco: esforco,
      observacao: null,
    });
  }
}

// treinos avulsos, fora de qualquer plano
// [id_corredor, id_plano, id_percurso, id_tipo, dias atrás, km, segundos, esforço, observação]
for (const [corredor, plano, percurso, tipo, atras, km, seg, esforco, obs] of [
  [1, null, 3, 5, 5, 10.2, 4100, 6, 'Trilha em ritmo livre'],
  [1, null, 2, 1, 12, 6.0, 2328, 3, null],
  [1, null, 4, 7, 26, 5.0, 1340, 9, '10 × 400 m'],
  [1, null, 1, 2, 40, 14.1, 4963, 7, null],
  [2, 3, 6, 4, 3, 8.0, 2520, 8, 'Limiar de 3 × 2 km'],
]) {
  novoTreino({
    id_corredor: corredor, id_plano: plano, id_percurso: percurso, id_treino_planejado: null,
    id_tipo_treino: tipo, data_treino: dia(-atras), distancia_km: km, duracao_seg: seg,
    percepcao_esforco: esforco, observacao: obs,
  });
}

// Equipamentos usados em cada treino (a antiga associativa treino_equipamento),
// embutidos no próprio treino com a quilometragem lançada em cada item.
for (const t of treinos) {
  const usar = (idEquipamento) =>
    t.equipamentos.push({ id_equipamento: idEquipamento, km_atribuidos: t.distancia_km });
  const tipo = TIPOS[t.id_tipo_treino];
  if (t.id_corredor === 1) {
    if (t.id_plano === 1) {
      usar(3);                                                        // tênis antigo
    } else {
      usar(['Regenerativo', 'Longo'].includes(tipo.nome) ? 1 : 2);    // tênis de rodagem ou de ritmo
    }
    usar(4);                                                          // relógio em todos
    if (tipo.intensidade === 5) {
      usar(5);                                                        // cinta só nos fortes
    }
  } else {
    usar(6);                                                          // corredora 2, com o próprio tênis
  }
}
banco.treinos.insertMany(treinos);

// Fecha o cronograma: cumprido quem tem treino, perdido quem venceu sem treino.
banco.planos.updateOne(
  { _id: 2 },
  { $set: { 'cronograma.$[s].status': 'Cumprida' } },
  { arrayFilters: [{ 's.id_treino_planejado': { $in: treinos.map((t) => t.id_treino_planejado).filter(Boolean) } }] },
);
banco.planos.updateOne(
  { _id: 2 },
  { $set: { 'cronograma.$[s].status': 'Perdida' } },
  { arrayFilters: [{ 's.data_planejada': { $lt: dia(-5) }, 's.status': 'Prescrita' }] },
);

// ─── Inscrições em provas ─────────────────────────────────────────────────────
const inscricao = (id, corredor, prova, plano, atras, valor, peito, categoria, status, tempo, geral, cat) => ({
  _id: id, id_corredor: corredor, id_prova: prova, id_plano: plano, data_inscricao: dia(-atras),
  valor_pago: valor, numero_peito: peito, categoria, status,
  tempo_liquido_seg: tempo, colocacao_geral: geral, colocacao_categoria: cat,
});
banco.inscricoes.insertMany([
  inscricao(1, 1, 1, 1, 133, 75.0, '1184', 'Geral', 'Concluído', 1385, 96, 14),
  inscricao(2, 1, 2, 2, 70, 119.9, '2841', 'M 25-29', 'Concluído', 2874, 184, 21),
  inscricao(3, 1, 3, 2, 63, 189.0, null, 'M 25-29', 'Confirmado', null, null, null),
  inscricao(4, 1, 4, null, 10, 260.0, null, 'M 25-29', 'Inscrito', null, null, null),
  inscricao(5, 2, 2, 3, 70, 119.9, '3092', 'F 30-34', 'Concluído', 3190, 412, 38),
]);

// ─── Recordes pessoais ────────────────────────────────────────────────────────
banco.recordes.insertMany([
  { _id: 1, id_corredor: 1, id_prova: 1, distancia_km: 5, melhor_tempo_seg: 1385, data_registro: dia(-112) },
  { _id: 2, id_corredor: 1, id_prova: 2, distancia_km: 10, melhor_tempo_seg: 2874, data_registro: dia(-42) },
  { _id: 3, id_corredor: 1, id_prova: null, distancia_km: 21.0975, melhor_tempo_seg: 6712, data_registro: dia(-98) },
  { _id: 4, id_corredor: 2, id_prova: 2, distancia_km: 10, melhor_tempo_seg: 3190, data_registro: dia(-42) },
]);

// ─── Contadores: o próximo _id de cada coleção continua de onde a carga parou ──
const maiorId = (nome) => banco.getCollection(nome).find({}, { _id: 1 }).sort({ _id: -1 }).limit(1)
  .toArray()[0]?._id ?? 0;
for (const nome of ['corredores', 'treinadores', 'tipos_treino', 'percursos', 'equipamentos',
                    'planos', 'provas', 'recordes', 'treinos', 'inscricoes']) {
  banco.contadores.insertOne({ _id: nome, seq: maiorId(nome) });
}
banco.contadores.insertOne({ _id: 'treinos_planejados', seq: cronograma.length });

print(`Dados carregados (hoje = ${HOJE.toISOString().slice(0, 10)}).`);
for (const nome of banco.getCollectionNames().sort()) {
  print(`  ${nome.padEnd(14)} ${banco.getCollection(nome).countDocuments()}`);
}
