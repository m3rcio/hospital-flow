# Guia de estudo: por onde começar, ficheiro a ficheiro

Leia por esta ordem. Cada etapa só depende da anterior, e a lógica de negócio (etapa 2)
vem antes do "encanamento" (etapas 3 e 4). Procure funções pelo **nome**, não pela linha:
os números mudam com as edições.

## O que muda com TypeScript (leia isto primeiro se já conhecia a versão JS)

- **`server/src/tipos.ts` é a fonte única dos tipos** (linhas da base, métricas, FHIR). Não
  importa nada, por isso o cliente usa-o com `import type` de `../../server/src/tipos`.
  `Jsonify<T>` converte `Date` em `string`, que é o que chega ao browser.
- **As regras são tipadas por evento** (`PayloadPorEvento` em `rules.ts`): `avaliar('exame.pedido', …)`
  só aceita o payload desse evento. As acções são uma união discriminada e `aplicar()` em
  `workflow.ts` tem uma verificação `never`: se acrescentar uma acção e esquecer-se de a executar,
  o `tsc` falha.
- **`ehTipoValido()`** (em `extractor.ts`) usa `Object.hasOwn`. Resolve um erro latente da versão
  JS, em que `tipo: "constructor"` e `/fhir/constructor` batiam em propriedades herdadas de
  `Object`. Há testes de regressão.
- Imports relativos terminam em `.js` no servidor (exigência do `NodeNext`), mesmo que o ficheiro
  seja `.ts`. No cliente (Vite) não.
- Comandos: `npm run typecheck` (raiz, servidor e cliente) é o novo "primeiro teste". `npm run build`
  compila o servidor para `server/dist` (copia o `schema.sql`) e o cliente para `client/dist`.

## Antes de ler: três ideias que explicam o desenho

1. **Lógica pura separada de efeitos.** `extractor.ts`, `rules.ts` e `metricas.ts` recebem
   dados e devolvem resultados. Não tocam na base de dados nem na hora do sistema. Quase
   tudo o que vai querer mudar no *comportamento* do hospital está nestes três.
2. **Os serviços executam o que a lógica pura decide.** `services/*.ts` ligam a lógica pura
   ao PostgreSQL. As rotas só traduzem HTTP para chamadas aos serviços.
3. **A base de dados fala `snake_case`, o JavaScript fala `camelCase`.** A conversão é
   automática em `db/index.ts` (`concluido_em` vira `concluidoEm`). Só converte as chaves
   do nível de topo: o conteúdo de colunas JSON (`documents.campos`) fica como está.

## O fio condutor: siga um pedido do princípio ao fim

Quando perceber este caminho, percebeu o sistema. Um `POST /api/documents` com um pedido
de exame legível passa por:

```
routes/api.ts         POST /documents → tx(...) abre a transacção
 └ services/ingestao.ts   ingerir()
    ├ extraction/extractor.ts   extrair()  → campos + confiança + "requerRevisao?"
    ├ INSERT em documents
    └ materializar()  (só se não precisa de revisão)
       ├ services/entidades.ts   acharOuCriarPaciente()
       ├ services/entidades.ts   criarPedidoExame()
       │   └ services/workflow.ts   disparar('exame.pedido')
       │       ├ workflow/rules.ts   avaliar() → lista de acções (função pura)
       │       ├ aplicar()           executa: criar tarefa, mudar estado
       │       └ INSERT em workflow_events   (auditoria)
       └ UPDATE documents (liga o documento à entidade criada)
```

Guarde este diagrama: quase todas as alterações tocam num ou dois destes passos.

---

## Etapa 0: o modelo de dados (15 min)

**1. `README.md`.** Leia só o diagrama e a tabela de regras. Dá o vocabulário.

**2. `server/src/db/schema.sql`.** Sete tabelas que contam a história do negócio:
- `patients`: quem é tratado. `processo` é único.
- `documents`: o que entrou. A coluna `campos` é JSON: lista de `{nome, valor, confianca}`.
- `service_requests` (pedidos de exame) e `invoices` (facturas): o que o documento originou.
- `tasks`: o trabalho que as pessoas têm de fazer, com `prazo`, `equipa` e `escalada`.
- `workflow_events`: auditoria. `appointments`: consultas (só lidas, vêm do seed).

Repare nos `CHECK (estado IN (...))`: são os estados válidos. Se inventar um estado novo
no código sem o pôr aqui, a base recusa-o.

**3. `server/src/config.ts`.** Vinte linhas. Todos os números "de negócio" estão aqui:
limite de aprovação (500 000 Kz), prazos (`slaHoras`), limiar de confiança (0,85) e a
`baseline` do painel (pressupostos inventados).

---

## Etapa 1: o que o sistema sabe fazer sozinho (lógica pura)

Leia cada ficheiro **com o seu teste ao lado**: os testes são exemplos executáveis do que
a função promete.

**4. `server/src/extraction/catalogo.ts`.** `classificarExame(texto)` decide
se um exame vai para laboratório ou imagiologia, por expressões regulares. É o sítio para
acrescentar exames.

**5. `server/src/extraction/extractor.ts`.** Leia por esta ordem:
- `CAMPOS_OBRIGATORIOS` (topo): **define o que obriga a revisão.** Só estes campos
  contam; o resto pode estar em falta sem incomodar ninguém.
- `campo()`: procura uma linha "Rótulo: valor". Usa um grupo nomeado (`v`) porque os
  rótulos têm grupos de captura próprios; sem isso o valor lido seria o errado.
- `parseValor()` e `parseData()`: tratam formatos angolanos (`1.250.000,00 Kz`).
- `extrairPedido()` / `extrairFactura()`: atribuem a **confiança** a cada campo (por
  exemplo, um nome com dígito vale 0,5, porque parece ruído de OCR).
- `extrair()` (fim): junta tudo e devolve `requerRevisao`.
- Teste: `test/extractor.test.ts`.

**6. `server/src/workflow/rules.ts`: o ficheiro mais importante.** Uma lista
`regras`, cada uma com `evento`, `quando(payload, ctx)` e `acoes(payload, ctx)`. Uma regra
**não executa nada**: devolve descrições de acções (`criar_tarefa`, `definir_estado`,
`escalar_tarefa`, `alerta`). `avaliar()` filtra as regras do evento e junta as acções.
- Teste: `test/rules.test.ts`. Leia-o primeiro, é a melhor documentação.

**7. `server/src/metrics/metricas.ts`.** `calcularMetricas()` recebe linhas
da base e devolve o objecto que o painel mostra. Leia o bloco `antesDepois` no fim e o
comentário que explica por que o tempo de conclusão do exame **não** entra.
- Teste: `test/metricas.test.ts`.

---

## Etapa 2: ligar a lógica à base de dados

**8. `server/src/db/index.ts`.** Três coisas:
- Os *type parsers* (`DATE` chega como texto, `NUMERIC` como número).
- `camel()`: a conversão de nomes.
- `criarDb()`: devolve `{ db, tx, close }`. `db.many/one/run` correm uma query; `tx(fn)`
  corre `fn` numa transacção e faz `ROLLBACK` se der erro.

**Regra a decorar:** os serviços recebem `db` como **primeiro parâmetro**. Quando chamados
dentro de `tx(d => ...)`, esse `d` é a ligação da transacção. Nunca chame `tx` dentro de `tx`.

**9. `server/src/services/workflow.ts`: o motor.**
- `disparar(db, evento, payload, {now})`: chama `avaliar()`, executa cada acção com
  `aplicar()` e grava em `workflow_events`.
- `aplicar()`: o `switch` que **executa** as acções. Repare em `ALVOS`: lista branca das
  tabelas e colunas que as regras podem alterar. **Uma regra nova que mude uma coluna nova
  tem de a registar aqui.**
- `concluirTarefa()`: valida, marca a tarefa e dispara `tarefa.concluida`.
- `verificarAtrasos()`: o job de escalada (usa `FOR UPDATE SKIP LOCKED`).
- `HttpError` (em `lib/erros.ts`): o erro com código HTTP que as rotas devolvem.

**10. `server/src/services/entidades.ts`.** `acharOuCriarPaciente()`
(procura por processo, depois por nome e data de nascimento), `criarPedidoExame()` e
`criarFactura()`. Cada criação termina com um `disparar(...)`: é aqui que um pedido
novo "acorda" as regras.

**11. `server/src/services/ingestao.ts`.** A máquina de estados dos documentos:
- `ingerir()`: extrai, grava, e só chama `materializar()` se não precisa de revisão.
- `validar()`: o caminho da revisão humana (corrige campos, reconfirma, materializa).
- `rejeitar()`.
- `materializar()` (interna): transforma um documento validado em paciente e pedido ou
  factura.

---

## Etapa 3: a entrada HTTP

**12. `server/src/index.ts` e `server/src/app.ts`.** `index.ts` liga a base,
aplica o esquema, arranca o servidor e agenda a verificação de atrasos de 5 em 5 minutos.
`app.ts` monta as rotas e o tratamento de erros (traduz erros do PostgreSQL em 400 ou 409).

**13. `server/src/routes/api.ts`.** Cada rota é uma linha ou duas: valida a
entrada, chama um serviço dentro de `tx`, devolve JSON. Nota: o OCR corre **antes** de
abrir a transacção, porque é lento.

**14. `server/src/fhir/mapeadores.ts` e `server/src/routes/fhir.ts`.** Primeiro os
mapeadores: `toFhir*` converte linhas internas para recursos FHIR, e
`fromFhirServiceRequest` valida o que chega de fora. Depois as rotas: o
objecto `RECURSOS` é a lista branca de tabelas expostas, e `$everything` junta tudo de um
paciente.

---

## Etapa 4: a interface

**15. `client/src/main.tsx`, `App.tsx`, `api.ts`, `format.ts`.**
- `App.tsx`: um menu de quatro separadores controlado pelo `#/hash` do URL. Sem router.
- `api.ts`: `api()` (um `fetch` que lança erro com a mensagem do servidor) e `useFetch()`,
  o hook que carrega dados e actualiza de x em x segundos. É usado em todas as vistas.
- `format.ts`: formatação de minutos, datas, "em atraso há…".

**16. `client/src/views/`: da mais simples para a mais complexa.**
`Tarefas.tsx` → `Integracao.tsx` → `Painel.tsx` → `Documentos.tsx`. Esta última tem o
formulário de revisão: o `CAMPOS` do topo **espelha** o `CAMPOS_POR_TIPO` do servidor
(repetição manual: se mudar um, mude o outro).

**17. `client/src/styles.css`.** Variáveis de cor no `:root` e depois uma classe por
elemento. Não há framework.

---

## Etapa 5: dados de demonstração e testes

**18. `server/src/seed/seed.ts`.** Gera 110 documentos sintéticos e passa-os pelos
**mesmos serviços** da API, com datas simuladas (é por isso que os serviços aceitam `now`).
Cuidado: apaga os dados da base configurada.

**19. `server/test/helpers.ts` e `integracao.test.ts`.** `iniciar()` recria o esquema numa
base `*_test` e sobe a API numa porta livre. Os testes de integração contam uma história
sequencial: leia-os pela ordem em que estão, cada um depende do estado deixado pelo anterior.

---

## Receitas: "quero mudar X, onde mexo?"

| Quero… | Ficheiros (por ordem) |
|---|---|
| Mudar o limite de aprovação ou os prazos | `config.ts` (ou `.env`). Corra `npm test`: o teste das regras usa o valor por omissão |
| Acrescentar um exame ao catálogo | `catalogo.ts` |
| Acrescentar uma regra (ex.: exame urgente avisa o chefe) | `rules.ts` → teste em `rules.test.ts`. Se a acção for nova, `aplicar()` em `workflow.ts`; se alterar uma coluna nova, `ALVOS` |
| Acrescentar um campo extraído | `extractor.ts` (`CAMPOS_POR_TIPO` e a função `extrair…`) → `CAMPOS` em `views/Documentos.tsx` → se for guardado, `schema.sql` e `entidades.ts` |
| Acrescentar um tipo de documento | `extractor.ts` (`detectarTipo`, `CAMPOS_OBRIGATORIOS`) → `materializar()` em `ingestao.ts` → `CHECK` de `documents.tipo` em `schema.sql` → `views/Documentos.tsx` |
| Acrescentar uma coluna a uma tabela | `schema.sql` **e** um `ALTER TABLE` à mão (ver armadilha 1) |
| Acrescentar um endpoint | `routes/api.ts` (a rota) → serviço novo em `services/` se tiver lógica |
| Expor outro recurso FHIR | `RECURSOS` em `routes/fhir.ts` + um `toFhir…` em `mapeadores.ts` |
| Acrescentar uma métrica | `metricas.ts` → `metricas.test.ts` → `views/Painel.tsx` |

## Armadilhas que apanham quem começa

1. **`schema.sql` só cria o que não existe.** `CREATE TABLE IF NOT EXISTS` não altera uma
   tabela que já existe. Numa base de desenvolvimento antiga, uma coluna nova não aparece
   sozinha: faça `ALTER TABLE` ou volte a correr `npm run seed` depois de apagar as
   tabelas. Os testes recriam o esquema sempre, por isso passam mesmo quando a sua base
   de desenvolvimento ficou para trás.
2. **Não use `new Date()` dentro de lógica pura.** A hora entra por `now`, injectada. É o
   que permite ao seed simular duas semanas e aos testes controlar o tempo.
3. **Uma regra que devolve uma acção nova não faz nada** até `aplicar()` a conhecer.
   O `default` do `switch` lança um erro, o que ajuda a perceber.
4. **`npm test` apaga a base `*_test`.** O nome tem de acabar em `_test`, senão o
   `helpers.ts` recusa-se a continuar.
5. **Nomes em português, estados em `kebab-case`.** `em-curso`, `pendente-aprovacao`. Um
   erro de ortografia num estado só rebenta na base de dados, por causa do `CHECK`.

## Três exercícios para ganhar confiança (por ordem de dificuldade)

1. **Aquecimento:** mude `slaHoras.urgente` de 2 para 1 em `config.ts`. Corra `npm test`.
   Deve falhar um teste: leia a falha e perceba porquê. Reponha.
2. **Regra nova:** quando um exame de **imagiologia urgente** é pedido, crie também uma
   tarefa para a equipa "chefia" com prazo de 30 minutos. Escreva primeiro o teste em
   `rules.test.ts`, depois a regra. Reutilize o tipo de tarefa `exame`. Para a equipa
   aparecer com nome bonito na interface, acrescente-a a `EQUIPAS` em `client/src/format.ts`.
   Extra: se em vez disso criar um tipo de tarefa novo, o `CHECK` de `tasks.tipo` em
   `schema.sql` obriga-o a seguir o fio até à base de dados (e à armadilha 1).
3. **Campo novo:** extraia o campo "Telefone" dos pedidos de exame e guarde-o em
   `patients.telefone` (a coluna já existe). Vai percorrer extractor, serviço e interface.

Depois de cada alteração: `cd server && npm test`. Os 30 testes são a sua rede de segurança.
