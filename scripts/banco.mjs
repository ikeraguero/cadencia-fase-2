#!/usr/bin/env node
// node scripts/banco.mjs status | criar | carregar
//   criar     roda banco/01_criacao.js, 02_carga.js e 03_views.js
//   carregar  roda só banco/02_carga.js (recarrega os dados de exemplo)
//   status    usado pelo iniciar.sh: pronto | vazio | sem-esquema | sem-replica | sem-conexao
import { SCRIPTS_BANCO, cliente, db, encerrar, executarScript } from '../src/db.mjs';

const acao = process.argv[2] ?? 'criar';

async function status() {
  try {
    await cliente.connect();
    const ola = await db.admin().command({ hello: 1 });
    // transações exigem replica set com um primário eleito; "isreplicaset" indica
    // um mongod iniciado com --replSet que ainda espera o rs.initiate()
    // (no contêiner, o healthcheck faz isso nos primeiros segundos)
    if (!ola.setName) {
      return ola.isreplicaset ? 'sem-conexao' : 'sem-replica';
    }
    if (!ola.isWritablePrimary) {
      return 'sem-conexao';
    }
    const colecoes = await db.listCollections({ name: 'corredores' }).toArray();
    if (colecoes.length === 0) {
      return 'sem-esquema';
    }
    return (await db.collection('corredores').countDocuments()) > 0 ? 'pronto' : 'vazio';
  } catch {
    return 'sem-conexao';
  }
}

try {
  if (acao === 'criar') {
    for (const arquivo of SCRIPTS_BANCO) {
      executarScript(arquivo);
      console.log(`  ✔ banco/${arquivo}`);
    }
    console.log('\nBanco criado e carregado.');
  } else if (acao === 'carregar') {
    process.stdout.write(executarScript('02_carga.js'));
    console.log('  ✔ banco/02_carga.js\n\nDados recarregados.');
  } else if (acao === 'status') {
    console.log(await status());
  } else {
    console.error(`Ação desconhecida: ${acao}`);
    console.error('Use: criar | carregar | status');
    process.exitCode = 1;
  }
} catch (e) {
  console.error(`\n  ✖ ${e.message}`);
  process.exitCode = 1;
} finally {
  await encerrar();
}
