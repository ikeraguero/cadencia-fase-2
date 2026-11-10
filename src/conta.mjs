import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { agregar, colecao, emTransacao, paraData, proximoId } from './db.mjs';
import { ENTIDADES, normalizarData, traduzirErro } from './crud.mjs';
import * as ui from './ui.mjs';

const CORREDOR = ENTIDADES.corredor;

// e-mail sem diferenciar maiúsculas: a mesma collation do índice uq_corredor_email
const SEM_CAIXA = { locale: 'pt', strength: 2 };

const POR_EMAIL = (email) => ({ email });

const BUSCAR_CORREDOR = (id) => ({ _id: id });

const novoCorredor = (id, nome, email, senhaHash) => ({
  _id: id,
  nome,
  email,
  senha_hash: senhaHash,
  sexo: null,
  data_nascimento: null,
  meta: null,
});

// a meta é um subdocumento: os dois campos juntos, ou null
const ATUALIZAR_PERFIL = (nome, email, sexo, nascimento, metaKm, metaSeg) => ({
  $set: {
    nome,
    email,
    sexo,
    data_nascimento: nascimento,
    meta: metaKm !== null && metaSeg !== null ? { distancia_km: metaKm, tempo_seg: metaSeg } : null,
  },
});

const TROCAR_SENHA = (senhaHash) => ({ $set: { senha_hash: senhaHash } });

export function gerarHash(senha) {
  const sal = randomBytes(16).toString('hex');
  return `scrypt:${sal}:${scryptSync(senha, sal, 32).toString('hex')}`;
}

export function conferirSenha(senha, guardado) {
  const [algoritmo, sal, esperado] = String(guardado ?? '').split(':');
  if (algoritmo !== 'scrypt' || !sal || !esperado) {
    return false;
  }
  const calculado = scryptSync(senha, sal, 32);
  const alvo = Buffer.from(esperado, 'hex');
  return calculado.length === alvo.length && timingSafeEqual(calculado, alvo);
}

export async function entrar() {
  for (;;) {
    console.log();
    console.log('   ' + ui.cor.negrito('Bem-vindo ao Cadência'));
    console.log('   ' + ui.cor.fraco('Seu diário de treinos de corrida'));

    const escolha = await ui.menu(
      'Como deseja continuar?',
      [
        { valor: 'entrar', rotulo: 'Já tenho conta — entrar' },
        { valor: 'criar', rotulo: 'Criar uma conta' },
      ],
      'Sair',
    );
    if (escolha === null) {
      return null;
    }

    const acesso = escolha === 'entrar' ? await autenticar() : await criarConta();
    if (acesso) {
      return acesso;
    }
  }
}

async function autenticar() {
  ui.subtitulo('Entrar');
  const email = await ui.perguntar('E-mail');
  if (!email) {
    return null;
  }
  const senha = await ui.perguntarSenha('Senha');

  const corredor = await colecao('corredores').findOne(POR_EMAIL(email), { collation: SEM_CAIXA });
  if (!corredor || !conferirSenha(senha, corredor.senha_hash)) {
    ui.erro('E-mail ou senha incorretos.');
    return null;
  }
  ui.sucesso(`Olá, ${corredor.nome.split(' ')[0]}!`);
  return { corredorId: corredor._id, corredorNome: corredor.nome };
}

async function criarConta() {
  ui.subtitulo('Criar conta');
  const nome = await ui.perguntar('Seu nome');
  if (!nome) {
    return null;
  }
  const email = await ui.perguntar('Seu e-mail');
  if (!email.includes('@')) {
    ui.erro('E-mail inválido.');
    return null;
  }
  const senha = await ui.perguntarSenha('Escolha uma senha');
  if (senha.length < 4) {
    ui.erro('A senha precisa de ao menos 4 caracteres.');
    return null;
  }
  const repetida = await ui.perguntarSenha('Repita a senha');
  if (senha !== repetida) {
    ui.erro('As senhas não coincidem.');
    return null;
  }

  try {
    const id = await proximoId('corredores');
    await colecao('corredores').insertOne(novoCorredor(id, nome, email, gerarHash(senha)));
    ui.sucesso(`Conta criada. Boas corridas, ${nome.split(' ')[0]}!`);
    ui.info('Comece cadastrando seus percursos e seu tênis em "Meus cadastros".');
    return { corredorId: id, corredorNome: nome };
  } catch (e) {
    ui.erro(e.code === 11000 ? 'Já existe uma conta com esse e-mail.' : traduzirErro(e));
    return null;
  }
}

export async function menuConta(ctx) {
  for (;;) {
    ui.titulo('Minha conta');
    const escolha = await ui.menu('O que você quer fazer?', [
      { valor: 'ver', rotulo: 'Ver meus dados' },
      { valor: 'editar', rotulo: 'Editar meus dados e minha meta' },
      { valor: 'senha', rotulo: 'Trocar minha senha' },
      { valor: 'outros', rotulo: 'Ver outros corredores' },
      { valor: 'apagar', rotulo: 'Apagar minha conta' },
    ]);
    if (escolha === null) {
      return 'voltar';
    }

    try {
      if (escolha === 'ver') {
        // não mostra o hash da senha; a meta aparece em duas colunas
        const { _id, senha_hash, meta, ...eu } = await colecao('corredores').findOne(
          BUSCAR_CORREDOR(ctx.corredorId),
        );
        ui.tabela([{ ...eu, meta_distancia_km: meta?.distancia_km ?? null, meta_tempo_seg: meta?.tempo_seg ?? null }]);
      } else if (escolha === 'editar') {
        await editarPerfil(ctx);
      } else if (escolha === 'senha') {
        await trocarSenha(ctx);
      } else if (escolha === 'outros') {
        ui.tabela(await agregar(CORREDOR.colecao, CORREDOR.listar()));
      } else if (escolha === 'apagar') {
        if (await apagarConta(ctx)) {
          return 'sair';
        }
      }
    } catch (e) {
      ui.erro(traduzirErro(e));
    }
    await ui.pausar();
  }
}

async function editarPerfil(ctx) {
  const atual = await colecao('corredores').findOne(BUSCAR_CORREDOR(ctx.corredorId));
  ui.subtitulo('Deixe em branco (Enter) para manter o valor atual');

  const nome = await ui.perguntar('Nome', atual.nome);
  const email = await ui.perguntar('E-mail', atual.email);
  const sexo = await ui.perguntar('Sexo (M/F/O)', atual.sexo ?? '');
  const nascimento = await ui.perguntar(
    'Nascimento (DD/MM/AAAA)',
    atual.data_nascimento ? ui.dataBr(atual.data_nascimento) : '',
  );
  ui.info('Sua meta: a distância que você quer correr e em quanto tempo.');
  const metaKm = await ui.perguntar('Meta — distância em km', atual.meta?.distancia_km ?? '');
  const metaTempo = await ui.perguntar(
    'Meta — tempo (hh:mm:ss)',
    atual.meta?.tempo_seg ? ui.segParaRelogio(atual.meta.tempo_seg) : '',
  );
  const km = metaKm ? Number(String(metaKm).replace(',', '.')) : null;
  const seg = metaTempo ? ui.relogioParaSeg(metaTempo) : null;
  if ((km === null) !== (seg === null)) {
    ui.erro('A meta precisa da distância e do tempo — preencha os dois ou deixe os dois em branco.');
    return;
  }

  await colecao('corredores').updateOne(
    BUSCAR_CORREDOR(ctx.corredorId),
    ATUALIZAR_PERFIL(
      nome,
      email,
      sexo ? sexo.toUpperCase() : null,
      nascimento ? paraData(normalizarData(nascimento)) : null,
      km,
      seg === null ? null : Math.round(seg),
    ),
  );
  ctx.corredorNome = nome;
  ui.sucesso('Dados atualizados.');
}

async function trocarSenha(ctx) {
  const eu = await colecao('corredores').findOne(BUSCAR_CORREDOR(ctx.corredorId));
  const atual = await ui.perguntarSenha('Senha atual');
  if (!conferirSenha(atual, eu.senha_hash)) {
    ui.erro('Senha atual incorreta.');
    return;
  }
  const nova = await ui.perguntarSenha('Nova senha');
  if (nova.length < 4) {
    ui.erro('A senha precisa de ao menos 4 caracteres.');
    return;
  }
  if (nova !== (await ui.perguntarSenha('Repita a nova senha'))) {
    ui.erro('As senhas não coincidem.');
    return;
  }
  await colecao('corredores').updateOne(BUSCAR_CORREDOR(ctx.corredorId), TROCAR_SENHA(gerarHash(nova)));
  ui.sucesso('Senha alterada.');
}

async function apagarConta(ctx) {
  ui.aviso('Isso apaga também seus treinos, planos, percursos, equipamentos e inscrições.');
  if (!(await ui.confirmar('Apagar a conta definitivamente?'))) {
    return false;
  }
  const confirmacao = await ui.perguntar('Digite APAGAR para confirmar');
  if (confirmacao !== 'APAGAR') {
    ui.info('Cancelado.');
    return false;
  }
  // apaga em cascata, numa transação, tudo o que pertence ao corredor
  await emTransacao((sessao) => CORREDOR.excluir(ctx.corredorId, sessao));
  ui.sucesso('Conta apagada.');
  return true;
}
