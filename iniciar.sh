#!/usr/bin/env bash
#
# Cadência — Fase 2 · inicialização completa em um comando.
#
#   ./iniciar.sh
#
# O script cuida de tudo: sobe o MongoDB, instala as dependências, cria as
# coleções, carrega os dados e abre a aplicação.
#
# Opções:
#   ./iniciar.sh              prepara o que faltar e abre a aplicação
#   ./iniciar.sh --recriar    apaga e recria o banco (combina com as demais)
#   ./iniciar.sh --preparar   só prepara o ambiente, não abre a aplicação
#   ./iniciar.sh --parar      encerra o contêiner do banco
#   ./iniciar.sh --mongosh    abre um mongosh conectado ao banco
#   ./iniciar.sh --ajuda      mostra esta ajuda

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

if [ -t 1 ]; then
  NEGRITO=$'\033[1m'; VERDE=$'\033[32m'; AMARELO=$'\033[33m'
  VERMELHO=$'\033[31m'; CINZA=$'\033[90m'; FIM=$'\033[0m'
else
  NEGRITO=''; VERDE=''; AMARELO=''; VERMELHO=''; CINZA=''; FIM=''
fi

etapa()   { printf '\n%s▸ %s%s\n' "$NEGRITO" "$1" "$FIM"; }
ok()      { printf '  %s✔%s %s\n' "$VERDE" "$FIM" "$1"; }
aviso()   { printf '  %s!%s %s\n' "$AMARELO" "$FIM" "$1"; }
detalhe() { printf '  %s%s%s\n' "$CINZA" "$1" "$FIM"; }
falhar()  { printf '\n  %s✖ %s%s\n\n' "$VERMELHO" "$1" "$FIM" >&2; exit 1; }

BANCO=cadencia
CONTEINER=cadencia-mongo

ACAO=abrir       # abrir | preparar | parar | mongosh
RECRIAR=nao      # --recriar combina com qualquer uma das ações acima

while [ $# -gt 0 ]; do
  case "$1" in
    --recriar)  RECRIAR=sim ;;
    --preparar) ACAO=preparar ;;
    --parar)    ACAO=parar ;;
    --mongosh)  ACAO=mongosh ;;
    --ajuda|-h|--help)
      awk 'NR>1 && /^#/ { sub(/^# ?/, ""); print; next } NR>1 { exit }' "${BASH_SOURCE[0]}"
      exit 0 ;;
    *) falhar "Opção desconhecida: $1 — use --ajuda" ;;
  esac
  shift
done

tem() { command -v "$1" >/dev/null 2>&1; }

docker_disponivel() {
  tem docker && docker info >/dev/null 2>&1
}

# "docker compose" (v2) ou "docker-compose" (v1)
compose() {
  if docker compose version >/dev/null 2>&1; then
    CADENCIA_PORT="$PORTA" docker compose "$@"
  else
    CADENCIA_PORT="$PORTA" docker-compose "$@"
  fi
}

porta_ocupada() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") >/dev/null 2>&1 && { exec 3<&-; return 0; }
  return 1
}

# porta da MONGO_URI gravada no .env (vazio se não houver)
porta_do_env() {
  [ -f .env ] || return 0
  grep -E '^MONGO_URI=' .env | sed -E 's#^MONGO_URI=mongodb://[^/:]+:([0-9]+).*#\1#' | tr -d '[:space:]' || true
}

conteiner_existe() {
  docker ps -a --format '{{.Names}}' | grep -qx "$CONTEINER"
}

# porta do host em que o contêiner já criado publica o 27017
porta_do_conteiner() {
  docker inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{(index $b 0).HostPort}}{{end}}' "$CONTEINER" 2>/dev/null
}

# --parar
if [ "$ACAO" = parar ]; then
  if docker_disponivel && conteiner_existe; then
    PORTA="$(porta_do_conteiner)"
    compose down
    ok "Contêiner do banco encerrado."
  else
    aviso "Nenhum contêiner do Cadência em execução."
  fi
  exit 0
fi

printf '\n%s╔══════════════════════════════════════════════════════════════╗%s\n' "$NEGRITO" "$FIM"
printf '%s║  Cadência — Fase 2 (MongoDB) · preparando o ambiente          ║%s\n' "$NEGRITO" "$FIM"
printf '%s╚══════════════════════════════════════════════════════════════╝%s\n' "$NEGRITO" "$FIM"

# 1. Node.js
etapa "1/6  Node.js"
tem node || falhar "Node.js não encontrado. Instale a versão 18 ou superior: https://nodejs.org
     Passo a passo por sistema no README.md, seção \"Como executar\"."

VERSAO_NODE="$(node --version)"
MAIOR="${VERSAO_NODE#v}"; MAIOR="${MAIOR%%.*}"
[ "$MAIOR" -ge 18 ] || falhar "Node.js $VERSAO_NODE é antigo demais. É preciso a versão 18 ou superior."
ok "Node.js $VERSAO_NODE"

# 2. Banco de dados
etapa "2/6  Banco de dados (MongoDB)"

PORTA=27017
MODO=''

# O contêiner do projeto já foi criado antes: liga de novo, na mesma porta.
if docker_disponivel && conteiner_existe; then
  PORTA="$(porta_do_conteiner)"
  PORTA="${PORTA:-27017}"
  MODO=docker
  detalhe "Ligando o contêiner '$CONTEINER'..."
  compose up -d >/dev/null 2>&1 || falhar "Não foi possível subir o contêiner. Veja: docker compose logs"
  ok "Contêiner '$CONTEINER' no ar (porta $PORTA)"
fi

# Um .env que aponta para um MongoDB que já responde (instalação local).
if [ -z "$MODO" ] && [ -n "$(porta_do_env)" ] && porta_ocupada "$(porta_do_env)"; then
  PORTA="$(porta_do_env)"
  MODO=existente
  ok "Usando a configuração de .env (porta $PORTA)"
fi

if [ -z "$MODO" ] && docker_disponivel; then
  # Escolhe uma porta livre: 27017 se estiver desocupada, senão 27018.
  if porta_ocupada 27017; then
    PORTA=27018
    detalhe "A porta 27017 já está em uso; o contêiner usará a 27018."
  else
    PORTA=27017
  fi
  MODO=docker
  detalhe "Subindo o MongoDB em um contêiner (na primeira vez, baixa a imagem)..."
  compose up -d >/dev/null 2>&1 || falhar "Não foi possível subir o contêiner. Veja: docker compose logs"
  ok "Contêiner '$CONTEINER' no ar (porta $PORTA)"
fi

if [ -z "$MODO" ]; then
  # Sem Docker: tenta o MongoDB instalado na máquina.
  if porta_ocupada 27017; then
    PORTA=27017
    MODO=local
    ok "MongoDB local respondendo na porta 27017"
  else
    falhar "Nenhum banco disponível.
     Instale o Docker (mais simples) ou o MongoDB.
     Passo a passo por sistema no README.md, seção \"Como executar\"."
  fi
fi

# 3. Arquivo .env
etapa "3/6  Configuração"

if [ ! -f .env ] || [ "$MODO" = docker ]; then
  cat > .env <<ENV
# Gerado por ./iniciar.sh
MONGO_URI=mongodb://localhost:$PORTA/?directConnection=true
MONGO_DB=$BANCO
ENV
  ok ".env escrito (porta $PORTA)"
else
  ok ".env preservado"
fi

# 4. Dependências
etapa "4/6  Dependências"

if [ -d node_modules/mongodb ] && [ node_modules -nt package.json ]; then
  ok "node_modules já instalado"
else
  detalhe "Rodando npm install..."
  npm install --silent --no-audit --no-fund || falhar "npm install falhou."
  touch node_modules
  ok "Dependências instaladas"
fi

# 5. Conexão (na primeira vez o replica set leva alguns segundos para eleger o primário)
etapa "5/6  Conexão"

ESTADO=''
for _ in $(seq 1 60); do
  ESTADO="$(node scripts/banco.mjs status 2>/dev/null | tail -n1 || true)"
  [ "$ESTADO" != 'sem-conexao' ] && [ -n "$ESTADO" ] && break
  sleep 1
done

case "$ESTADO" in
  pronto|vazio|sem-esquema) ok "Conectado a localhost:$PORTA/$BANCO (replica set ativo)" ;;
  sem-replica)
    falhar "O MongoDB na porta $PORTA não está em modo replica set, e a aplicação usa transações.
     Inicie o mongod com --replSet rs0 e rode uma vez, no mongosh: rs.initiate()
     Ou use o Docker, que já vem configurado." ;;
  *)
    [ "$MODO" = local ] && falhar "O MongoDB responde na porta 27017, mas a conexão falhou."
    falhar "O banco não respondeu a tempo. Veja os registros com: docker compose logs" ;;
esac

# 6. Coleções e dados
etapa "6/6  Coleções e dados"

if [ "$RECRIAR" = sim ]; then
  detalhe "Recriando o banco do zero..."
  node scripts/banco.mjs criar >/dev/null || falhar "Falha ao executar os scripts de banco/."
  ok "Coleções recriadas e dados carregados"
elif [ "$ESTADO" = pronto ]; then
  ok "Coleções e dados já presentes"
  detalhe "Para recomeçar do zero: ./iniciar.sh --recriar"
else
  detalhe "Criando as coleções e carregando os dados..."
  node scripts/banco.mjs criar >/dev/null || falhar "Falha ao executar os scripts de banco/."
  ok "11 coleções e 2 views criadas, dados carregados"
fi

if [ "$ACAO" = mongosh ]; then
  if [ "$MODO" = docker ]; then
    exec docker exec -it "$CONTEINER" mongosh --quiet "mongodb://localhost:27017/$BANCO?directConnection=true"
  fi
  tem mongosh || falhar "mongosh não encontrado. Instale o MongoDB Shell."
  exec mongosh "mongodb://localhost:$PORTA/$BANCO?directConnection=true"
fi

printf '\n%s╔══════════════════════════════════════════════════════════════╗%s\n' "$VERDE" "$FIM"
printf '%s║  Ambiente pronto                                              ║%s\n' "$VERDE" "$FIM"
printf '%s╚══════════════════════════════════════════════════════════════╝%s\n' "$VERDE" "$FIM"

if [ "$ACAO" = preparar ]; then
  printf '\n  Para abrir a aplicação:   %s./iniciar.sh%s\n' "$NEGRITO" "$FIM"
  printf '  Para abrir um mongosh:    %s./iniciar.sh --mongosh%s\n' "$NEGRITO" "$FIM"
  [ "$MODO" = docker ] && printf '  Para encerrar o banco:    %s./iniciar.sh --parar%s\n' "$NEGRITO" "$FIM"
  printf '\n'
  exit 0
fi

[ "$MODO" = docker ] && detalhe "O banco segue no ar depois que você sair. Para encerrá-lo: ./iniciar.sh --parar"

exec npm start
