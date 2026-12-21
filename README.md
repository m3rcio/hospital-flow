# Fluxo Hospitalar

Plataforma de integração e automação de processos hospitalares, em MERN com PostgreSQL
(Express, React, Node, PostgreSQL). Junta dois problemas que se alimentam um ao outro:

- **Processos manuais e papel:** documentos digitalizados são lidos automaticamente e só
  os campos duvidosos passam por uma pessoa.
- **Sistemas isolados:** o que o hospital sabe sobre um paciente (exames, consultas,
  facturas) fica acessível num só pedido, em FHIR.

Todos os dados são **sintéticos**. Não use dados reais de pacientes.

## Como funciona

```
 papel digitalizado / texto
            │
            ▼
   extracção de campos ──► confiança baixa? ──► revisão humana
            │ (confiança alta)                        │
            ▼                                         ▼
        paciente + pedido de exame / factura  ◄───────┘
            │
            ▼
      motor de regras ──► tarefa com prazo e equipa ──► escalada se atrasar
            │
            ▼
   API FHIR (Patient, ServiceRequest, Appointment, Invoice)
```

| Regra | Quando | O que faz |
|---|---|---|
| `exame-encaminhar` | pedido de exame criado | cria tarefa para laboratório ou imagiologia (prazo 2 h urgente, 24 h normal) |
| `factura-acima-do-limite` | factura > 500 000 Kz | cria tarefa de aprovação para o financeiro |
| `factura-aprovacao-automatica` | factura ≤ 500 000 Kz | aprova na hora |
| `exame-concluido` / `factura-decisao-manual` | tarefa concluída | fecha o pedido ou regista a decisão |
| `tarefa-em-atraso` | prazo passou | escala a tarefa e regista um alerta |

Cada acção das regras fica na tabela `workflow_events` (auditoria). O limite e os prazos
estão em `server/src/config.ts`.

A lógica de decisão é **pura** (`extraction/extractor.ts`, `workflow/rules.ts`,
`metrics/metricas.ts`): recebe dados e devolve resultados, sem tocar na base de dados.
Por isso é fácil de testar e de auditar.

## Correr

Requisitos: Node 22+, PostgreSQL 13+. Escrito em TypeScript estrito (servidor e cliente).

```bash
# 1. Base de dados (uma vez)
psql -U postgres -c "CREATE ROLE hf LOGIN PASSWORD 'hf' CREATEDB;" \
                 -c "CREATE DATABASE hospital_flow OWNER hf;" \
                 -c "CREATE DATABASE hospital_flow_test OWNER hf;"

# 2. API
cd server
cp .env.example .env        # opcional: os valores por omissão já coincidem
npm install
npm run seed                # cria o esquema e dados sintéticos (APAGA os dados existentes)
npm run dev                 # http://localhost:4000

# 3. Interface (noutro terminal)
cd client
npm install
npm run dev                 # http://localhost:5173 (faz proxy de /api e /fhir para a API)
```

Atalhos a partir da raiz: `npm run install:all`, `npm run seed`, `npm run dev:server`,
`npm run dev:client`, `npm test`, `npm run typecheck`, `npm run build`. Produção: `npm run build`
e depois `npm --prefix server start`.

Testes (a base `*_test` é apagada e recriada; o nome tem de acabar em `_test`):

```bash
cd server && npm test
```

Cobrem a extracção, as regras, as métricas e a API de ponta a ponta contra PostgreSQL real.
Se não houver PostgreSQL de teste, os de integração são ignorados com aviso.

## API

| Rota | Descrição |
|---|---|
| `POST /api/documents` | texto (`{texto}`) ou ficheiro (`ficheiro`, texto ou imagem) |
| `POST /api/documents/:id/validar` | corrige campos e valida (`{tipo?, campos}`) |
| `POST /api/documents/:id/rejeitar` | rejeita um documento em revisão |
| `GET /api/tasks?estado=&equipa=` · `POST /api/tasks/:id/concluir` | tarefas (`{decisao}` nas facturas) |
| `POST /api/workflow/verificar-atrasos` | escala o que passou do prazo (corre também a cada 5 min) |
| `GET /api/metrics` · `GET /api/events` | métricas do painel · auditoria |
| `GET /fhir/metadata` | CapabilityStatement |
| `GET /fhir/{Patient,ServiceRequest,Appointment,Invoice}[/:id]` | leitura e pesquisa (`?patient=`) |
| `GET /fhir/Patient/:id/$everything` | tudo sobre o paciente num Bundle |
| `POST /fhir/ServiceRequest` | outro sistema pede um exame; passa pelas mesmas regras |

Os erros FHIR respondem como `OperationOutcome`.

## Limitações (importa saber antes de mostrar)

- **O "antes" do painel é um pressuposto.** Os 30 min de encaminhamento, 24 h de aprovação
  e 6 min de registo por documento estão em `config.ts` e foram inventados. O "depois" vem
  de dados sintéticos. O painel diz isto, mas num hospital real é preciso medir o "antes".
- **O tempo que o laboratório demora a fazer um exame não é uma melhoria do sistema**, por
  isso não aparece no antes/depois. O sistema melhora o encaminhamento, a visibilidade e o
  cumprimento de prazos.
- **A extracção é por regras (expressões regulares) sobre texto**, não aprendizagem
  automática. Funciona com os formatos de exemplo; formulários reais exigem ajustes. O OCR
  de imagens usa `tesseract.js` (dependência opcional) e **não foi testado**; o envio de
  texto e de ficheiros de texto foi.
- **Pacientes são reconhecidos por nº de processo, ou por nome (e data de nascimento).**
  Sem data, dois homónimos fundem-se. Um índice mestre a sério exige revisão de duplicados.
- **FHIR é um subconjunto** (R4, JSON): sem validação contra perfis nem terminologias
  (LOINC, SNOMED). Serve para demonstrar integração, não para certificar conformidade.
- **Não há autenticação, perfis de acesso nem registo de quem consultou o quê.** Antes de
  tocar em dados reais seria obrigatório, bem como cumprir a legislação de protecção de
  dados pessoais (em Angola, a Lei n.º 22/11).
- As métricas carregam as tabelas inteiras para memória: serve para a demonstração; com
  volume real passariam para agregações em SQL.
