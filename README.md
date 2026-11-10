# Cadência — Fase 2

Aplicação em **modo texto** para o domínio *diário de treinos de corrida de rua*,
agora sobre um banco de dados **NoSQL orientado a documentos (MongoDB 8.2)**.

Na Fase 1 o banco era relacional (PostgreSQL). Na Fase 2 o banco foi substituído
por um equivalente em MongoDB, e todas as requisições e consultas da aplicação
foram reescritas para operar sobre ele. As telas, os processos e os relatórios
são os mesmos, e devolvem os mesmos números sobre os mesmos dados.

| Entrega | Onde está |
|---------|-----------|
| (a) Código-fonte da aplicação | [`src/`](src/) e [`scripts/`](scripts/) |
| (b) Scripts de criação do banco | [`banco/01_criacao.js`](banco/01_criacao.js), [`banco/02_carga.js`](banco/02_carga.js) e [`banco/03_views.js`](banco/03_views.js) |
| (c) Instruções de compilação e execução | Este arquivo, a partir de [Como executar](#como-executar) |
| Modelo de dados NoSQL e decisões de modelagem | [`docs/modelo-de-dados.md`](docs/modelo-de-dados.md) |

---

## O que mudou da Fase 1 para a Fase 2

| | Fase 1 | Fase 2 |
|---|--------|--------|
| Banco | PostgreSQL 17 (relacional) | MongoDB 8.2 (documentos), em *replica set* |
| Estrutura | 12 tabelas | 11 coleções (duas tabelas associativas passaram a viver dentro de outro documento) |
| Scripts | `sql/*.sql` (DDL, carga, views) | `banco/*.js` para o `mongosh` (coleções com validador, carga, views) |
| Restrições | `CHECK`, `NOT NULL`, `UNIQUE`, `FOREIGN KEY` | Validador `$jsonSchema`, índices únicos (alguns parciais), integridade referencial na aplicação |
| Consultas | SQL com `$1`, `$2`… | Pipelines de agregação e operadores de atualização |
| Transações | `BEGIN` / `COMMIT` / `ROLLBACK` | Transações multi-documento (`withTransaction`) |
| Driver | `pg` | `mongodb` (driver oficial) |

Em resumo, o modelo de documentos ficou assim:

```
corredores    { _id, nome, email, senha_hash, sexo, data_nascimento, meta: { distancia_km, tempo_seg } }
treinadores   { _id, nome, cref, email, telefone, assessoria, especialidade, ativo }
tipos_treino  { _id, nome, descricao, intensidade }
percursos     { _id, id_corredor, nome, distancia_km, terreno, ganho_elevacao_m, cidade, referencia, ativo }
equipamentos  { _id, id_corredor, marca, modelo, tipo, data_aquisicao, vida_util_km, aposentado, observacao }
planos        { _id, id_corredor, id_treinador, nome, objetivo, data_inicio, data_fim, descricao,
                cronograma: [ { id_treino_planejado, id_percurso, id_tipo_treino, data_planejada,
                                distancia_alvo_km, pace_alvo_seg, status, orientacao } ] }   ← era treino_planejado
provas        { _id, nome, data_prova, distancia_km, cidade, uf, organizador }
recordes      { _id, id_corredor, id_prova, distancia_km, melhor_tempo_seg, data_registro }
treinos       { _id, id_corredor, id_plano, id_percurso, id_treino_planejado, id_tipo_treino,
                data_treino, distancia_km, duracao_seg, percepcao_esforco, observacao,
                equipamentos: [ { id_equipamento, km_atribuidos } ] }                       ← era treino_equipamento
inscricoes    { _id, id_corredor, id_prova, id_plano, data_inscricao, valor_pago, numero_peito,
                categoria, status, tempo_liquido_seg, colocacao_geral, colocacao_categoria }
contadores    { _id: '<coleção>', seq }                                                     ← faz o papel do SERIAL
```

O porquê de cada escolha (o que foi embutido, o que ficou referenciado), as
restrições, a integridade referencial e o mapa de todas as consultas estão em
[`docs/modelo-de-dados.md`](docs/modelo-de-dados.md).

---

## Como executar

O projeto precisa de três programas: **Git** (para baixar o código), **Node.js 18
ou superior** e **Docker** (para o MongoDB). Com eles instalados, um único script
faz todo o resto: sobe o banco, instala as dependências, cria as coleções,
carrega os dados e abre a aplicação.

> Não há etapa de compilação: a aplicação é JavaScript (Node.js) e roda direto.
> A "compilação" se resume a instalar as dependências com `npm install`, que o
> script faz sozinho.

Se a máquina já tem os três, pule direto para o [passo 2](#passo-2--baixar-e-iniciar-o-projeto).

### Passo 1 — Instalar Git, Node.js e Docker

Siga **só** a seção do seu sistema.

#### Linux (Ubuntu, Debian, Mint)

Num terminal:

```bash
# Git e curl
sudo apt update
sudo apt install -y git curl

# Node.js 22 (o pacote "nodejs" padrão do apt costuma ser antigo demais)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# Docker
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker
```

O `usermod` permite usar o Docker sem `sudo`. O `newgrp` aplica isso ao
terminal atual; nos próximos terminais, só vale depois de sair e entrar de novo
na sessão (ou reiniciar).

#### Windows 10 ou 11

O script é feito para Linux, então no Windows ele roda dentro do **WSL** (um
Ubuntu integrado ao Windows), com o Docker Desktop.

1. Abra o **PowerShell como administrador** (menu Iniciar → digite
   "PowerShell" → *Executar como administrador*) e rode:
   ```powershell
   wsl --install
   ```
   **Reinicie o computador.** Na volta, uma janela do Ubuntu abre sozinha e pede
   um nome de usuário e uma senha; escolha os que quiser e **anote a senha**:
   ela é pedida pelo `sudo`.
2. Baixe e instale o **Docker Desktop**: <https://www.docker.com/products/docker-desktop/>.
   Mantenha marcada a opção *Use WSL 2*. Abra o Docker Desktop, aceite os termos
   e confira em *Settings → Resources → WSL integration* que o **Ubuntu** está
   ativado.
3. Abra o **Ubuntu** pelo menu Iniciar. Todos os comandos daqui em diante são
   digitados nessa janela:
   ```bash
   sudo apt update
   sudo apt install -y git curl
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt install -y nodejs
   ```

> Não instale o Docker dentro do Ubuntu com o `get.docker.com`: no Windows, quem
> fornece o Docker é o Docker Desktop.

#### macOS

Num terminal (aplicativo *Terminal*):

```bash
# Homebrew, o gerenciador de pacotes do macOS (pule se já tiver)
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# Git, Node.js e Docker Desktop
brew install git node
brew install --cask docker
```

Abra o **Docker** pela pasta *Aplicativos*, aceite os termos e espere o ícone
da baleia na barra de menus parar de animar.

#### Conferir a instalação

Em qualquer sistema (no Windows, na janela do Ubuntu):

```bash
git --version
node --version            # precisa ser v18 ou maior
docker run --rm hello-world
```

O último comando deve imprimir *"Hello from Docker!"*. Se ele reclamar de
permissão (`permission denied`), no Linux saia e entre de novo na sessão; no
Windows e no macOS, confira se o Docker Desktop está aberto.

### Passo 2 — Baixar e iniciar o projeto

```bash
cd ~
git clone https://github.com/ikeraguero/cadencia-fase-2.git
cd cadencia-fase-2
./iniciar.sh
```

> No Windows, faça isso na janela do Ubuntu e dentro da sua pasta de usuário
> (`cd ~`), não em `/mnt/c/...`: fica bem mais rápido e evita problemas de
> quebra de linha.
>
> Se o `./iniciar.sh` responder `Permission denied`, rode `bash iniciar.sh`.

Na primeira vez o script baixa a imagem do MongoDB (algumas centenas de MB) e
as dependências, o que leva alguns minutos. Ao final, a aplicação abre sozinha.

O que o script faz, em ordem:

1. Confere o Node.js.
2. Sobe o MongoDB num contêiner (`docker compose up -d`), em modo *replica set*,
   que é o que habilita as transações.
3. Escreve o arquivo `.env` com o endereço do banco.
4. Instala as dependências (`npm install`), só na primeira vez.
5. Espera o banco aceitar escrita.
6. Se o banco estiver vazio, roda os três scripts de [`banco/`](banco/).

### Passo 3 — Entrar

Escolha `1 — Já tenho conta — entrar` e use a conta de exemplo, que já vem com
treinos, planos, provas e equipamentos:

| E-mail | Senha |
|--------|-------|
| `iker@exemplo.com` | `cadencia` |
| `marina@exemplo.com` | `cadencia` |

A senha não aparece enquanto é digitada. Também dá para criar uma conta nova
pela opção `2`.

Para usar de novo outro dia, basta entrar na pasta e rodar `./iniciar.sh`: ele
reaproveita o que já está pronto e só liga o banco, se estiver parado.

### Comandos do script

| Comando | O que faz |
|---------|-----------|
| `./iniciar.sh` | Prepara o que faltar e abre a aplicação |
| `./iniciar.sh --recriar` | Apaga e recria o banco com os dados de exemplo |
| `./iniciar.sh --preparar` | Só prepara o ambiente, não abre a aplicação |
| `./iniciar.sh --mongosh` | Abre um `mongosh` conectado ao banco (o do contêiner; não precisa instalar nada) |
| `./iniciar.sh --parar` | Encerra o contêiner do banco (os dados ficam guardados) |
| `./iniciar.sh --ajuda` | Mostra a ajuda |

O script é idempotente: rodar de novo não refaz o que já está pronto. Se a
porta 27017 estiver ocupada, ele sobe o banco na 27018 e ajusta o `.env`
sozinho. Sem Docker, ele tenta usar um MongoDB instalado na máquina (veja a
[instalação manual](#instalação-manual-sem-o-script)).

### Se o script parar com erro

| Mensagem | O que fazer |
|----------|-------------|
| `Node.js não encontrado` | Faça o passo 1. No Windows, confira se está na janela do **Ubuntu**, não no PowerShell |
| `Node.js vX é antigo demais` | Instale o Node pelo NodeSource, como no passo 1 |
| `Nenhum banco disponível` | O Docker não está instalado ou não está rodando: rode `docker run --rm hello-world` e veja a mensagem |
| `não está em modo replica set` | O MongoDB encontrado é um servidor avulso. Use o Docker ou veja a [instalação manual](#2-subir-o-mongodb) |
| `Permission denied` ao rodar `./iniciar.sh` | Rode `bash iniciar.sh` |
| `Não foi possível subir o contêiner` | Veja o motivo com `docker compose logs` |
| `O banco não respondeu a tempo` | Veja `docker compose logs`. Em Linux com kernel 6.19 ou mais novo, o MongoDB 8.0 não sobe; a imagem usada aqui (8.2) já é compatível |
| Acentos e bordas quebrados | O terminal não está em UTF-8; no Windows, use a janela do Ubuntu ou o *Windows Terminal* |

---

## Instalação manual (sem o script)

As seções abaixo descrevem o mesmo processo passo a passo, para quem preferir
fazer à mão ou precisar diagnosticar algum problema.

### 1. Pré-requisitos

- **Node.js 18 ou superior**
- **MongoDB 7 ou superior em modo replica set** (testado no 8.2), pelo Docker ou
  instalado na máquina
- **mongosh** (o MongoDB Shell), para rodar os scripts de `banco/`. A imagem
  Docker já traz um; instalado na máquina, ele vem em
  <https://www.mongodb.com/try/download/shell>

### 2. Subir o MongoDB

**Com Docker (recomendado).** O [`docker-compose.yml`](docker-compose.yml) já
sobe o MongoDB 8.2 com `--replSet rs0`, e o *healthcheck* do contêiner inicia o
replica set sozinho:

```bash
docker compose up -d
docker compose ps          # espere a coluna STATUS mostrar "(healthy)"
```

**Instalado na máquina.** As transações exigem replica set, mesmo com um nó só.
Inicie o `mongod` com a opção de replica set e inicie o conjunto uma única vez:

```bash
mongod --replSet rs0 --dbpath /caminho/para/os/dados
# em outro terminal, só na primeira vez:
mongosh --eval "rs.initiate()"
```

(Se o MongoDB roda como serviço, acrescente `replication: { replSetName: rs0 }`
ao `/etc/mongod.conf`, reinicie o serviço e rode o `rs.initiate()`.)

### 3. Configurar a conexão

```bash
cp .env.example .env
```

Ajuste `.env` se o MongoDB estiver em outra porta:

```
MONGO_URI=mongodb://localhost:27017/?directConnection=true
MONGO_DB=cadencia
```

O `directConnection=true` faz o driver conectar direto àquele nó, sem tentar
descobrir os outros membros do replica set pelo nome interno do contêiner.

### 4. Instalar as dependências

```bash
npm install
```

A única dependência é o driver oficial `mongodb`.

### 5. Criar as coleções e carregar os dados

```bash
npm run banco:criar
```

Isso executa, em ordem, os três scripts de banco no `mongosh` (o do contêiner,
se ele estiver no ar, ou o instalado na máquina):

| Arquivo | O que faz |
|---------|-----------|
| [`banco/01_criacao.js`](banco/01_criacao.js) | Apaga o banco `cadencia` e cria as 11 coleções, com validador `$jsonSchema`, e os 19 índices |
| [`banco/02_carga.js`](banco/02_carga.js) | Insere os dados de exemplo (datas relativas a hoje) |
| [`banco/03_views.js`](banco/03_views.js) | Cria as duas views de apoio |

O mesmo pode ser feito sem a aplicação, direto no `mongosh`:

```bash
# MongoDB instalado na máquina
mongosh "mongodb://localhost:27017/?directConnection=true" --file banco/01_criacao.js
mongosh "mongodb://localhost:27017/?directConnection=true" --file banco/02_carga.js
mongosh "mongodb://localhost:27017/?directConnection=true" --file banco/03_views.js

# ou pelo mongosh de dentro do contêiner (a pasta banco/ é montada em /banco)
docker exec cadencia-mongo mongosh --quiet --file /banco/01_criacao.js
docker exec cadencia-mongo mongosh --quiet --file /banco/02_carga.js
docker exec cadencia-mongo mongosh --quiet --file /banco/03_views.js
```

> As datas de exemplo são relativas a "hoje". O contêiner usa o horário UTC, então,
> rodando o `02_carga.js` à mão perto da meia-noite, os dados podem ficar um dia
> adiantados. O `npm run banco:criar` não tem esse problema: ele passa a data
> local da máquina para o script (`--eval "var HOJE_ISO = 'AAAA-MM-DD'"`).

Para recarregar só os dados de exemplo, mantendo a estrutura:
`npm run banco:carregar`.

### 6. Executar a aplicação

```bash
npm start
```

A aplicação abre na tela de entrada (contas de exemplo no
[passo 3](#passo-3--entrar)) e, depois de entrar, mostra o resumo da semana e o
menu principal:

```
── O que você quer fazer? ────────────────────────────────────────────────────
    1. Início — como estou esta semana
    2. Meus treinos — registrar e consultar
    3. Meu cronograma — o que tenho para fazer
    4. Minhas provas — inscrições e resultados
    5. Meu desempenho — relatórios
    6. Meus cadastros — percursos, tênis, planos
    7. Minha conta
    8. Recomeçar com os dados de exemplo
    0. Sair
```

#### Executar com um roteiro pronto

A entrada pode vir de um arquivo ou de um `printf`, o que é útil para demonstrar
o sistema sem digitar. Por exemplo, para entrar com a conta de exemplo e abrir
o primeiro relatório no período sugerido:

```bash
printf '1\niker@exemplo.com\ncadencia\n5\n1\n\n\n\n0\n0\n' | npm start
```

#### Explorar o banco direto

```bash
./iniciar.sh --mongosh
```

```js
show collections
db.planos.findOne({ _id: 2 }, { nome: 1, cronograma: { $slice: 3 } })   // o cronograma embutido
db.treinos.findOne({}, { equipamentos: 1 })                             // os equipamentos embutidos
db.vw_equipamento_uso.find({ id_corredor: 1 })                          // uma view
db.getCollectionInfos({ name: 'inscricoes' })[0].options.validator      // o validador
db.inscricoes.getIndexes()                                              // os índices
```

---

## O que a aplicação faz

### CRUD das entidades (menus 6 e 7)

Cadastro, consulta, atualização e remoção de: **corredor, treinador, tipo de
treino, percurso, equipamento, plano, prova** e **recorde**. A exclusão aplica,
numa transação, as mesmas regras de `ON DELETE` da Fase 1 (cascata, anular a
referência ou impedir); veja a
[seção 4 do modelo de dados](docs/modelo-de-dados.md#4-integridade-referencial).

### Processos de negócio sobre as antigas tabelas associativas

| Processo | Menu | Coleções envolvidas | O que faz |
|----------|------|---------------------|-----------|
| Registrar treino | 2 → 1 | `treinos`, `planos` (cronograma), `recordes`, `contadores` | Numa transação: grava o treino já com os equipamentos embutidos, marca o item do cronograma como cumprido e promove a marca a recorde pessoal quando for melhor. Depois avisa sobre equipamentos acima de 80% da vida útil |
| Remover treino | 2 → 3 | `treinos`, `planos` | Numa transação: reabre o item do cronograma e apaga o treino; os vínculos de equipamento saem junto com o documento |
| Montar cronograma | 3 → 1 | `planos`, `contadores` | Gera N semanas de treinos planejados a partir de uma semana-tipo, com progressão de volume, e acrescenta tudo ao plano numa única atualização; o banco descarta o que cai depois do fim do plano |
| Fechar treinos vencidos | 3 → 3 | `planos`, `treinos` | Marca como *Perdida*, com `arrayFilters`, todo item vencido sem treino vinculado |
| Inscrever em prova | 4 → 1 | `inscricoes`, `provas`, `planos` | Cria a inscrição; o índice único parcial recusa uma segunda inscrição ativa na mesma prova |
| Registrar resultado | 4 → 2 | `inscricoes`, `provas`, `recordes` | Numa transação: grava tempo e colocações, muda o status para *Concluído* e promove a recorde pessoal quando for melhor |

### Relatórios (menu 5)

| # | Relatório | Coleções |
|---|-----------|----------|
| R1 | Aderência ao plano de treino | `planos` (com o cronograma) × `treinadores` × `treinos` |
| R2 | Desgaste dos equipamentos | `equipamentos` × `treinos` (array `equipamentos`) |
| R3 | Desempenho em provas | `inscricoes` × `provas` × `planos` × `recordes` × `treinos` |
| R4 | Uso e rendimento por percurso | `percursos` × `treinos` × `tipos_treino` |

Todos aceitam um período e são **um único pipeline de agregação**, executado no
servidor: nenhuma soma ou média é feita em JavaScript.

---

## Estrutura do projeto

```
banco/
  01_criacao.js              coleções, validadores $jsonSchema e índices
  02_carga.js                dados de exemplo
  03_views.js                views de apoio (treino completo e uso de equipamento)
src/
  index.mjs                  menu principal
  db.mjs                     conexão, agregação, transações, ids e datas — não conhece consulta alguma
  ui.mjs                     menus, tabelas, cores e leitura de entrada
  conta.mjs                  entrar, criar conta, editar perfil  + as consultas dessas telas
  inicio.mjs                 tela de resumo                      + as consultas dela
  crud.mjs                   CRUD das entidades                  + listagens e regras de exclusão
  processos.mjs              os processos de negócio             + as consultas e atualizações deles
  relatorios.mjs             os 4 relatórios                     + os 4 pipelines
scripts/
  banco.mjs                  criar, carregar e conferir o estado do banco
docs/
  modelo-de-dados.md         modelo de documentos, decisões, restrições e mapa das consultas
docker-compose.yml           MongoDB 8.2 em replica set de um nó
iniciar.sh                   prepara tudo e abre a aplicação
```

### Onde estão as consultas

Como na Fase 1, cada consulta é uma constante nomeada, declarada imediatamente
antes da função que a usa. A lista de treinos, por exemplo, lê da view e
resolve os nomes dos equipamentos embutidos:

```js
const LISTAR_TREINOS = (idCorredor, de, ate) => [
  { $match: { id_corredor: idCorredor, data_treino: { $gte: de, $lte: ate } } },
  { $lookup: { from: 'equipamentos', localField: 'equipamentos.id_equipamento',
               foreignField: '_id', as: 'eq' } },
  { $sort: { data_treino: -1, id_treino: -1 } },
  { $project: { … } },
];

// … e na tela:
ui.tabela(await agregar('vw_treino_completo', LISTAR_TREINOS(ctx.corredorId, de, ate)));
```

`src/db.mjs` não conhece consulta alguma: ele só abre a conexão, executa o
pipeline que recebe e cuida das transações.

---

## Solução de problemas

| Sintoma | Causa provável |
|---------|----------------|
| `Não foi possível conectar ao MongoDB` | Banco fora do ar (`./iniciar.sh` liga de novo) ou `.env` com porta errada |
| `Transaction numbers are only allowed on a replica set member` | O MongoDB está em modo avulso; veja a [instalação manual](#2-subir-o-mongodb) |
| `E-mail ou senha incorretos` logo na primeira vez | O banco existe mas está vazio: `npm run banco:criar` |
| `mongosh não encontrado` ao recriar o banco | Sem Docker, é preciso instalar o MongoDB Shell |
