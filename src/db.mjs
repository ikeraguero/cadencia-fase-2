// Conexão, execução e transações. Como na Fase 1, este módulo não conhece
// consulta alguma: os filtros e pipelines ficam nos módulos que os usam.
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DIR_BANCO = join(RAIZ, 'banco');
export const SCRIPTS_BANCO = ['01_criacao.js', '02_carga.js', '03_views.js'];

// lê o .env sem precisar do pacote dotenv
const arquivoEnv = join(RAIZ, '.env');
if (existsSync(arquivoEnv)) {
  for (const linha of readFileSync(arquivoEnv, 'utf8').split('\n')) {
    const achado = linha.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*)\s*$/);
    if (achado && !process.env[achado[1]]) {
      process.env[achado[1]] = achado[2].replace(/^["']|["']$/g, '');
    }
  }
}

export const URI = process.env['MONGO_URI'] ?? 'mongodb://localhost:27017/?directConnection=true';
export const NOME_BANCO = process.env['MONGO_DB'] ?? 'cadencia';
export const CONTEINER = 'cadencia-mongo';

export const cliente = new MongoClient(URI, { serverSelectionTimeoutMS: 4000 });
export const db = cliente.db(NOME_BANCO);

export const colecao = (nome) => db.collection(nome);

export async function conectar() {
  await cliente.connect();
  await db.command({ ping: 1 });
}

export async function encerrar() {
  await cliente.close();
}

// executa um pipeline de agregação e devolve todos os documentos
export async function agregar(nomeColecao, pipeline, sessao) {
  return db.collection(nomeColecao).aggregate(pipeline, { session: sessao }).toArray();
}

export async function agregarUm(nomeColecao, pipeline, sessao) {
  return (await agregar(nomeColecao, pipeline, sessao))[0] ?? null;
}

// Substitui o SERIAL: reserva "quantos" ids seguidos e devolve o primeiro.
export async function proximoId(nomeContador, sessao, quantos = 1) {
  const contador = await db.collection('contadores').findOneAndUpdate(
    { _id: nomeContador },
    { $inc: { seq: quantos } },
    { upsert: true, returnDocument: 'after', session: sessao },
  );
  return contador.seq - quantos + 1;
}

// Transação multi-documento: qualquer erro dentro de corpo desfaz tudo
// (o equivalente ao BEGIN / COMMIT / ROLLBACK da Fase 1).
export async function emTransacao(corpo) {
  const sessao = cliente.startSession();
  try {
    let retorno;
    await sessao.withTransaction(async () => {
      retorno = await corpo(sessao);
    });
    return retorno;
  } finally {
    await sessao.endSession();
  }
}

// ─── Datas ────────────────────────────────────────────────────────────────────
// Datas são gravadas como BSON Date à meia-noite UTC; na tela, como DD/MM/AAAA.

export function paraData(iso) {
  return iso ? new Date(`${String(iso).slice(0, 10)}T00:00:00Z`) : null;
}

export function hoje() {
  const agora = new Date();
  return new Date(Date.UTC(agora.getFullYear(), agora.getMonth(), agora.getDate()));
}

export function diasDepois(data, n) {
  return new Date(data.getTime() + n * 86400000);
}

export function isoDe(data) {
  return data instanceof Date ? data.toISOString().slice(0, 10) : data ?? null;
}

// ─── Scripts de banco/ ────────────────────────────────────────────────────────
// Rodam no mongosh: no instalado na máquina, se houver; senão, no do contêiner.

function mongoshLocal() {
  const r = spawnSync('mongosh', ['--version'], { stdio: 'ignore' });
  return !r.error && r.status === 0;
}

function conteinerNoAr() {
  const r = spawnSync('docker', ['ps', '--filter', `name=^${CONTEINER}$`, '--format', '{{.Names}}'], {
    encoding: 'utf8',
  });
  return !r.error && r.stdout.trim() === CONTEINER;
}

export function executarScript(nomeArquivo) {
  // "hoje" vai junto para que a carga use a data local, e não a do contêiner (UTC)
  const preambulo = `var HOJE_ISO = '${isoDe(hoje())}'; var NOME_BANCO = '${NOME_BANCO}';`;
  let comando;
  let argumentos;
  if (conteinerNoAr()) {
    comando = 'docker';
    argumentos = ['exec', CONTEINER, 'mongosh', 'mongodb://localhost:27017/?directConnection=true',
                  '--quiet', '--eval', preambulo, '--file', `/banco/${nomeArquivo}`];
  } else if (mongoshLocal()) {
    comando = 'mongosh';
    argumentos = [URI, '--quiet', '--eval', preambulo, '--file', join(DIR_BANCO, nomeArquivo)];
  } else {
    throw new Error('O contêiner cadencia-mongo não está no ar e o mongosh não foi encontrado.');
  }
  const r = spawnSync(comando, argumentos, { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    throw new Error(`banco/${nomeArquivo} falhou:\n${r.stderr || r.stdout || r.error?.message}`);
  }
  return r.stdout;
}
