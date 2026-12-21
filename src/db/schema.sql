-- Esquema PostgreSQL (13 ou superior: gen_random_uuid() é nativo).
-- Idempotente: pode correr-se várias vezes.

CREATE TABLE IF NOT EXISTS patients (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome            text NOT NULL,
  nome_norm       text NOT NULL,
  data_nascimento date,
  genero          text CHECK (genero IN ('masculino','feminino','outro')),
  telefone        text,
  processo        text UNIQUE,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS patients_nome_norm_idx ON patients (nome_norm);

CREATE TABLE IF NOT EXISTS documents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo            text NOT NULL DEFAULT 'desconhecido' CHECK (tipo IN ('pedido_exame','factura','desconhecido')),
  texto_original  text,
  fonte           text NOT NULL DEFAULT 'texto' CHECK (fonte IN ('texto','ficheiro')),
  nome_ficheiro   text,
  campos          jsonb NOT NULL DEFAULT '[]',
  requer_revisao  boolean NOT NULL DEFAULT false,
  estado          text NOT NULL DEFAULT 'revisao' CHECK (estado IN ('revisao','validado','rejeitado')),
  validacao       text CHECK (validacao IN ('automatica','manual')),
  entidade_tipo   text,
  entidade_id     uuid,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_estado_idx ON documents (estado, created_at DESC);

CREATE TABLE IF NOT EXISTS service_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paciente_id   uuid NOT NULL REFERENCES patients(id),
  exame         text NOT NULL,
  prioridade    text NOT NULL DEFAULT 'normal' CHECK (prioridade IN ('urgente','normal')),
  equipa        text,
  estado        text NOT NULL DEFAULT 'pedido' CHECK (estado IN ('pedido','em-curso','concluido','cancelado')),
  solicitado_em timestamptz NOT NULL DEFAULT now(),
  concluido_em  timestamptz,
  origem        text NOT NULL DEFAULT 'manual' CHECK (origem IN ('documento','fhir','manual')),
  documento_id  uuid REFERENCES documents(id)
);
CREATE INDEX IF NOT EXISTS service_requests_paciente_idx ON service_requests (paciente_id);

CREATE TABLE IF NOT EXISTS invoices (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paciente_id   uuid NOT NULL REFERENCES patients(id),
  numero        text,
  descricao     text,
  valor         numeric(14,2) NOT NULL CHECK (valor >= 0),
  moeda         text NOT NULL DEFAULT 'AOA',
  estado        text NOT NULL DEFAULT 'pendente-aprovacao'
                CHECK (estado IN ('pendente-aprovacao','aprovada','rejeitada','paga')),
  emitida_em    timestamptz NOT NULL DEFAULT now(),
  aprovada_em   timestamptz,
  aprovacao     text CHECK (aprovacao IN ('automatica','manual')),
  documento_id  uuid REFERENCES documents(id)
);
CREATE INDEX IF NOT EXISTS invoices_paciente_idx ON invoices (paciente_id);

CREATE TABLE IF NOT EXISTS appointments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  paciente_id   uuid NOT NULL REFERENCES patients(id),
  especialidade text,
  inicio        timestamptz,
  chegada_em    timestamptz,
  atendido_em   timestamptz,
  estado        text NOT NULL DEFAULT 'agendado' CHECK (estado IN ('agendado','chegou','concluido','cancelado'))
);
CREATE INDEX IF NOT EXISTS appointments_paciente_idx ON appointments (paciente_id);

CREATE TABLE IF NOT EXISTS tasks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  titulo        text NOT NULL,
  tipo          text NOT NULL CHECK (tipo IN ('exame','aprovacao_factura')),
  equipa        text NOT NULL,
  estado        text NOT NULL DEFAULT 'aberta' CHECK (estado IN ('aberta','concluida')),
  prazo         timestamptz,
  concluida_em  timestamptz,
  escalada      boolean NOT NULL DEFAULT false,
  ref_tipo      text,
  ref_id        uuid,
  decisao       text,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tasks_aberta_idx ON tasks (estado, prazo);

-- Registo de auditoria: que regra disparou que acção, e quando.
CREATE TABLE IF NOT EXISTS workflow_events (
  id       bigserial PRIMARY KEY,
  evento   text NOT NULL,
  regra    text NOT NULL,
  acao     text NOT NULL,
  detalhe  jsonb,
  em       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS workflow_events_em_idx ON workflow_events (em DESC);
