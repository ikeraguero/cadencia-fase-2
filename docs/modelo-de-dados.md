# Modelo de dados — Fase 2 (MongoDB)

Na Fase 2 o banco relacional (PostgreSQL) da Fase 1 foi substituído por um banco
**NoSQL orientado a documentos: o MongoDB 8.2**. O domínio, as telas e as regras
de negócio são os mesmos; mudou a forma de guardar os dados e, por isso, todas
as requisições e consultas ao banco.

Os scripts de criação estão em [`banco/`](../banco/):

| Arquivo | Equivale a | O que faz |
|---------|------------|-----------|
| [`01_criacao.js`](../banco/01_criacao.js) | `sql/01_schema.sql` | Cria as 11 coleções com validador `$jsonSchema` e os índices |
| [`02_carga.js`](../banco/02_carga.js) | `sql/02_carga.sql` | Insere os mesmos dados de exemplo da Fase 1 |
| [`03_views.js`](../banco/03_views.js) | `sql/03_views.sql` | Cria as duas views (pipelines de agregação gravados no banco) |

---

## 1. Das 12 tabelas às 11 coleções

| Fase 1 (tabela) | Fase 2 (onde ficou) | Como |
|-----------------|---------------------|------|
| `corredor` | coleção `corredores` | A meta virou o subdocumento `meta: { distancia_km, tempo_seg }` |
| `treinador` | coleção `treinadores` | — |
| `tipo_treino` | coleção `tipos_treino` | — |
| `percurso` | coleção `percursos` | Referencia o corredor por `id_corredor` |
| `equipamento` | coleção `equipamentos` | Referencia o corredor por `id_corredor` |
| `plano` | coleção `planos` | Leva o próprio cronograma embutido |
| **`treino_planejado`** | **array `cronograma` dentro de cada plano** | **Embutida** |
| `prova` | coleção `provas` | — |
| `recorde` | coleção `recordes` | — |
| `treino` | coleção `treinos` | Leva os equipamentos usados embutidos |
| **`treino_equipamento`** | **array `equipamentos` dentro de cada treino** | **Embutida** |
| `inscricao` | coleção `inscricoes` | — |
| *(SERIAL)* | coleção `contadores` | Gera os `_id` inteiros, um documento por coleção |

Os `_id` continuam sendo inteiros, como na Fase 1, para que os dados de exemplo
e as referências entre documentos fiquem legíveis. A coleção `contadores` faz o
papel do `SERIAL`: a aplicação reserva o próximo número com um
`findOneAndUpdate({ _id: 'treinos' }, { $inc: { seq: 1 } })`.

### Por que embutir `treino_planejado` no plano

- O treino planejado **só existe dentro de um plano**. Na Fase 1 isso era o
  `ON DELETE CASCADE` de `treino_planejado.id_plano`; aqui, apagar o plano apaga
  o cronograma junto, sem regra nenhuma.
- O cronograma é sempre lido **a partir do plano**: telas e relatórios filtram por
  plano ou por corredor, que já está no documento do plano.
- O tamanho é limitado: um ciclo de 12 a 20 semanas tem algumas dezenas de itens,
  muito longe do limite de 16 MB de um documento.
- **Montar o cronograma vira uma única atualização atômica** de um documento
  (`$concatArrays` num pipeline de atualização), o equivalente direto ao
  `INSERT ... SELECT` da Fase 1.

### Por que embutir `treino_equipamento` no treino

- O vínculo só tem um atributo próprio (`km_atribuidos`) e nasce e morre com o
  treino. Na Fase 1 eram um `INSERT` em `treino` e N `INSERT`s em
  `treino_equipamento`; agora é **um documento só**.
- A lista é curta (um tênis, um relógio, às vezes uma cinta cardíaca).
- A quilometragem por equipamento é calculada desmontando o array com `$unwind`
  (view `vw_equipamento_uso`), e o índice `treinos.equipamentos.id_equipamento`
  encontra os treinos de um equipamento sem varrer a coleção.

### Por que o resto ficou referenciado

- **Percursos, equipamentos, tipos de treino, treinadores e provas** são
  compartilhados por muitos treinos, planos ou corredores, e têm CRUD próprio.
  Copiá-los para dentro de cada treino obrigaria a atualizar centenas de
  documentos a cada edição de nome.
- **Treinos e inscrições** crescem sem limite ao longo dos anos. Embuti-los no
  corredor faria o documento do corredor crescer para sempre.
- **Recordes** têm uma regra de unicidade (um por corredor e distância), que um
  índice único numa coleção própria garante.

---

## 2. Estrutura dos documentos

```js
// corredores
{ _id: 1, nome: 'Iker Aguero', email: 'iker@exemplo.com', senha_hash: 'scrypt:…',
  sexo: 'M', data_nascimento: ISODate('1998-04-22'),
  meta: { distancia_km: 21.0975, tempo_seg: 6300 } }          // ou meta: null

// planos — com o cronograma embutido (antiga tabela treino_planejado)
{ _id: 2, id_corredor: 1, id_treinador: 1, nome: 'Meia de Florianópolis — 12 semanas',
  objetivo: 'Meia maratona abaixo de 1h45', data_inicio: ISODate(…), data_fim: ISODate(…),
  descricao: '…',
  cronograma: [
    { id_treino_planejado: 1, id_percurso: 2, id_tipo_treino: 1,
      data_planejada: ISODate(…), distancia_alvo_km: 6, pace_alvo_seg: 375,
      status: 'Cumprida', orientacao: null },
    …
  ] }

// treinos — com os equipamentos embutidos (antiga tabela treino_equipamento)
{ _id: 1, id_corredor: 1, id_plano: 2, id_percurso: 2, id_treino_planejado: 1,
  id_tipo_treino: 1, data_treino: ISODate(…), distancia_km: 5.91, duracao_seg: 2169,
  percepcao_esforco: 4, observacao: null,
  equipamentos: [ { id_equipamento: 1, km_atribuidos: 5.91 },
                  { id_equipamento: 4, km_atribuidos: 5.91 } ] }

// inscricoes
{ _id: 2, id_corredor: 1, id_prova: 2, id_plano: 2, data_inscricao: ISODate(…),
  valor_pago: 119.9, numero_peito: '2841', categoria: 'M 25-29', status: 'Concluído',
  tempo_liquido_seg: 2874, colocacao_geral: 184, colocacao_categoria: 21 }
```

As demais coleções (`treinadores`, `tipos_treino`, `percursos`, `equipamentos`,
`provas`, `recordes`) têm exatamente os campos das tabelas da Fase 1, com `_id`
no lugar de `id_<tabela>`. Campos opcionais são gravados como `null`, nunca
omitidos, para que todo documento de uma coleção tenha o mesmo formato.

Datas são `BSON Date` à meia-noite UTC (o `DATE` do SQL não tem hora).

---

## 3. Restrições: do DDL para o validador

Cada coleção tem um validador `$jsonSchema` com `validationLevel: 'strict'` e
`validationAction: 'error'`: um documento fora do esquema é **recusado pelo
banco** (erro 121), como uma violação de `CHECK` na Fase 1.

| Fase 1 | Fase 2 |
|--------|--------|
| `NOT NULL` | Campo em `required` e sem `null` no `bsonType` |
| Tipos (`INTEGER`, `NUMERIC`, `DATE`, `BOOLEAN`, `VARCHAR(n)`) | `bsonType` `int`, `number`, `date`, `bool`, `string` com `maxLength: n` |
| `CHECK (x > 0)`, `CHECK (x BETWEEN 1 AND 5)` | `minimum` / `maximum` / `exclusiveMinimum` |
| `CHECK (terreno IN (…))`, `CHECK (status IN (…))` | `enum` |
| `ck_corredor_meta_completa` (os dois campos da meta, ou nenhum) | `meta` é subdocumento com os dois campos obrigatórios, ou `null` |
| `ck_plano_periodo` (`data_fim >= data_inicio`) | `$expr` junto do `$jsonSchema` |
| `ck_inscricao_resultado` (concluído ⇔ tem tempo) | `$expr` junto do `$jsonSchema` |
| `PRIMARY KEY` | `_id` (sempre único) |
| `UNIQUE` | Índice único |
| `UNIQUE` em coluna que aceita `NULL` (`cref`, `id_treino_planejado`) | Índice único **parcial**: no MongoDB, `null` também conta como valor repetido |
| Índice único parcial `uq_inscricao_ativa … WHERE status <> 'Cancelado'` | Índice único parcial com `partialFilterExpression: { status: { $in: [ativos] } }` |
| `LOWER(email) = LOWER($1)` | Índice único de e-mail com *collation* `pt`, força 2 (não diferencia maiúsculas) |
| Índices de apoio | Os mesmos índices, mais `treinos.equipamentos.id_equipamento` e `planos.cronograma.id_treino_planejado` |

---

## 4. Integridade referencial

O MongoDB não tem chaves estrangeiras. As ações de `ON DELETE` da Fase 1 estão
escritas na função `excluir` de cada entidade, em
[`src/crud.mjs`](../src/crud.mjs), e rodam numa **transação multi-documento**
junto com a remoção do próprio documento: ou tudo acontece, ou nada.

| Ao excluir | Fase 1 | Fase 2 |
|------------|--------|--------|
| corredor | `CASCADE` em percursos, equipamentos, planos, recordes, treinos e inscrições | `deleteMany({ id_corredor })` em cada coleção |
| treinador | `SET NULL` em `plano.id_treinador` | `updateMany` com `$set: { id_treinador: null }` |
| tipo de treino | `RESTRICT` (treinos e treinos planejados) | Conta os usos e recusa a exclusão, com mensagem |
| percurso | `SET NULL` em `treino` e `treino_planejado` | `updateMany` nos treinos e, nos planos, `arrayFilters` para os itens do cronograma |
| equipamento | `CASCADE` em `treino_equipamento` | `$pull` do item no array `equipamentos` dos treinos |
| plano | `CASCADE` em `treino_planejado`; `SET NULL` em `treino` e `inscricao` | O cronograma sai junto com o documento; `updateMany` nos treinos e inscrições |
| prova | `CASCADE` em `inscricao`; `SET NULL` em `recorde` | `deleteMany` nas inscrições; `updateMany` nos recordes |
| treino | `CASCADE` em `treino_equipamento` | Os equipamentos estão embutidos: saem com o documento |

Na **inclusão**, as referências vêm sempre de listas de escolha montadas a
partir do próprio banco, então a aplicação só grava ids que existem.

---

## 5. Transações

O MongoDB só aceita transações multi-documento num *replica set*. O
[`docker-compose.yml`](../docker-compose.yml) sobe o `mongod` com
`--replSet rs0`, e o *healthcheck* do contêiner roda o `rs.initiate()` na
primeira vez. Para a aplicação nada muda: `emTransacao` (em
[`src/db.mjs`](../src/db.mjs)) abre uma sessão e roda o corpo em
`withTransaction`, que confirma no final ou desfaz tudo se algo falhar.

| Processo | O que a transação garante |
|----------|---------------------------|
| Registrar treino | Grava o treino (com os equipamentos), marca o item do cronograma como cumprido e promove o recorde |
| Apagar treino | Reabre o item do cronograma e apaga o treino |
| Montar cronograma | Reserva o bloco de ids e acrescenta os itens ao plano |
| Fechar treinos vencidos | Conta e marca como perdidos os itens vencidos sem treino |
| Registrar resultado de prova | Grava o resultado e promove o recorde |
| Excluir qualquer entidade | Aplica as regras da seção 4 e remove o documento |
| Apagar a conta | Remove o corredor e, em cascata, tudo o que é dele |

---

## 6. Views

| View | Coleção de origem | O que entrega |
|------|-------------------|---------------|
| `vw_treino_completo` | `treinos` | O treino com corredor, tipo, plano, treinador, percurso e treino planejado resolvidos por `$lookup`, e o pace calculado |
| `vw_equipamento_uso` | `equipamentos` | Quilometragem acumulada, número de treinos, desgaste (%), km restantes e último uso de cada equipamento, a partir do array embutido nos treinos |

São consultadas como coleções (`aggregate` sobre elas), e são somente leitura.

---

## 7. Onde está cada consulta

Como na Fase 1, cada consulta é uma **constante nomeada** declarada logo acima da
função que a usa. As que eram `SELECT` viraram **pipelines de agregação**, e as
de escrita viraram filtros e operadores de atualização (`$set`, `$push`, `$pull`,
`$inc`, operador posicional `$` e `arrayFilters`).
[`src/db.mjs`](../src/db.mjs) continua sem conhecer consulta alguma.

| Módulo | Consultas |
|--------|-----------|
| [`src/conta.mjs`](../src/conta.mjs) | `POR_EMAIL`, `ATUALIZAR_PERFIL`, `TROCAR_SENHA` |
| [`src/inicio.mjs`](../src/inicio.mjs) | `RESUMO_DA_SEMANA`, `PROXIMOS_TREINOS`, `DESGASTE_DOS_TENIS`, `PROXIMA_PROVA`, `MEUS_RECORDES` |
| [`src/crud.mjs`](../src/crud.mjs) | `OPCOES.*` (listas de escolha); `listar` e `excluir` de cada entidade; `historico` do equipamento |
| [`src/processos.mjs`](../src/processos.mjs) | `PLANEJADOS_EM_ABERTO`, `BUSCAR_PLANEJADO`, `MUDAR_STATUS_PLANEJADO`, `RECORDE_DA_DISTANCIA`, `NOVA_MARCA`, `ALERTAS_VIDA_UTIL`, `LISTAR_TREINOS`, `GERAR_CRONOGRAMA`, `LISTAR_CRONOGRAMA`, `CONTAR_VENCIDAS`, `INSCRICAO_ATIVA_NA_PROVA`, `PROVAS_AGUARDANDO_RESULTADO`, `BUSCAR_INSCRICAO`, `REGISTRAR_RESULTADO`, `LISTAR_INSCRICOES`, `LISTAR_INSCRICOES_CANCELAVEIS`, `CANCELAR_INSCRICAO` |
| [`src/relatorios.mjs`](../src/relatorios.mjs) | `R1_ADERENCIA`, `R2_DESGASTE`, `R3_PROVAS`, `R4_PERCURSOS` |

### Equivalências mais usadas

| SQL (Fase 1) | MongoDB (Fase 2) |
|--------------|------------------|
| `JOIN` / `LEFT JOIN` | `$lookup` (vazio quando não há correspondência) |
| `WHERE` | `$match` |
| `GROUP BY` + `SUM`/`COUNT`/`AVG` | `$group`, ou `$sum`/`$size`/`$avg` sobre o array de um `$lookup` |
| `COUNT(*) FILTER (WHERE …)` | `$sum` com `$cond` |
| Subconsulta `(SELECT COUNT(*) …)` | `$lookup` que traz só os `_id`, seguido de `$size` |
| `STRING_AGG(DISTINCT x, ', ' ORDER BY x)` | `$setUnion` + `$sortArray` + `$reduce` |
| `COALESCE(a, b)` | `$ifNull` |
| `CASE WHEN` | `$cond` / `$switch` |
| `a \|\| ' ' \|\| b` | `$concat` |
| `ORDER BY … NULLS LAST` | `$sort` decrescente (no MongoDB, `null` é o menor valor) |
| `INSERT … ON CONFLICT DO UPDATE … WHERE` | `updateOne` com a condição no filtro (`melhor_tempo_seg: { $gt: novo }`) |
| `UPDATE … SET status = …` num item do cronograma | `updateOne` com o operador posicional `cronograma.$.status` |
| `UPDATE … FROM … WHERE NOT EXISTS` | `updateMany` com `arrayFilters` |
| `DATE_PART('year', AGE(…))` | `$dateDiff` + `$dateAdd` |

### O que mudou de lugar

Duas coisas que a Fase 1 resolvia em SQL agora são calculadas na aplicação,
antes de ir ao banco:

- **Distância oficial para recorde** (5, 10, 21,0975 e 42,195 km, com 2% de
  tolerância): era uma consulta sobre uma lista `VALUES`; agora é uma constante
  em `processos.mjs`.
- **Expansão da semana-tipo em N semanas**: era um `generate_series` com
  `CROSS JOIN`; agora a aplicação monta os itens, e o banco aplica o filtro do fim
  do plano e grava tudo numa única atualização.

Os quatro relatórios continuam sendo **uma única consulta cada**, executada no
servidor, e devolvem os mesmos números da Fase 1 sobre os mesmos dados.
