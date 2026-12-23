import type { Campo, Prioridade, TipoDocumento, TipoDocumentoValido } from '../tipos.js';
import { classificarExame } from './catalogo.js';

export const CAMPOS_OBRIGATORIOS: Record<TipoDocumentoValido, readonly string[]> = {
  pedido_exame: ['paciente', 'exame'],
  factura: ['paciente', 'valor'],
};

const CAMPOS_POR_TIPO: Record<TipoDocumentoValido, readonly string[]> = {
  pedido_exame: ['paciente', 'dataNascimento', 'processo', 'exame', 'prioridade', 'data'],
  factura: ['paciente', 'processo', 'numero', 'descricao', 'valor', 'data'],
};

/**
 * Valida um tipo vindo de fora (corpo de um pedido, por exemplo). Usa hasOwn porque
 * "constructor" ou "toString" existem em qualquer objecto e passariam num `if (obj[tipo])`.
 */
export const ehTipoValido = (t: unknown): t is TipoDocumentoValido =>
  typeof t === 'string' && Object.hasOwn(CAMPOS_OBRIGATORIOS, t);

export const camposVazios = (tipo: TipoDocumentoValido): Campo[] =>
  CAMPOS_POR_TIPO[tipo].map((nome) => ({ nome, valor: null, confianca: 0 }));

export interface Extracao {
  tipo: TipoDocumento;
  campos: Campo[];
  camposEmFalta: string[];
  camposBaixaConfianca: string[];
  requerRevisao: boolean;
}

/** Converte "1.250.000,00 Kz", "1 250 000,00", "1,250,000.00" em número. */
export function parseValor(s: unknown): number | null {
  if (s == null) return null;
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  let t = String(s).replace(/akz|aoa|kz/gi, '').replace(/\s/g, '');
  if (!/^\d[\d.,]*$/.test(t)) return null;
  const ponto = t.lastIndexOf('.');
  const virgula = t.lastIndexOf(',');
  if (ponto > -1 && virgula > -1) {
    const dec = ponto > virgula ? '.' : ',';
    const mil = dec === '.' ? ',' : '.';
    t = t.split(mil).join('').replace(dec, '.');
  } else if (ponto > -1 || virgula > -1) {
    const sep = virgula > -1 ? ',' : '.';
    const partes = t.split(sep);
    t = partes.length > 2 || partes[partes.length - 1].length === 3 ? partes.join('') : partes.join('.');
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** dd/mm/aaaa (ou . -) para aaaa-mm-dd; null se inválida. */
export function parseData(s: string | null | undefined): string | null {
  const m = /(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})/.exec(s || '');
  if (!m) return null;
  const [d, mes, a] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(a, mes - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== mes - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

// Os rótulos têm grupos de captura próprios (ex.: "processo( n[ºo°.]*)?"), por isso o valor lê-se por nome.
function campo(texto: string, rotulos: string[]): string | null {
  const re = new RegExp(`^[ \\t]*(?:${rotulos.join('|')})[ \\t]*[:\\-–][ \\t]*(?<v>.+)$`, 'im');
  const m = texto.match(re);
  return m?.groups?.v?.trim() || null;
}

const confNome = (n: string): number => {
  if (/\d/.test(n)) return 0.5; // dígitos num nome: típico de ruído de OCR
  const palavras = n.split(/\s+/).filter(Boolean).length;
  if (palavras >= 2 && /^[\p{L}'’\- .]+$/u.test(n)) return 0.95;
  return palavras === 1 ? 0.7 : 0.6;
};

const f = (nome: string, valor: string | number | null | undefined, confianca: number): Campo => ({
  nome,
  valor: valor ?? null,
  confianca: valor == null ? 0 : confianca,
});

function detectarTipo(t: string): TipoDocumento {
  if (/pedido\s+de\s+exame|requisi[cç][aã]o/i.test(t)) return 'pedido_exame';
  if (/fa(?:c)?tura/i.test(t)) return 'factura';
  return 'desconhecido';
}

function campoPaciente(t: string): Campo {
  const nome = campo(t, ['paciente', 'nome( do paciente)?', 'utente']);
  return f('paciente', nome, nome ? confNome(nome) : 0);
}

function campoData(t: string, nome = 'data'): Campo {
  const bruto = campo(t, ['data( do pedido| de emiss[aã]o)?']);
  const iso = bruto ? parseData(bruto) : null;
  return f(nome, iso ?? (bruto ? bruto : null), iso ? 0.95 : 0.4);
}

function campoProcesso(t: string): Campo {
  const p = campo(t, ['processo( n[ºo°.]*)?', 'n[ºo°.]* ?(?:do )?processo']);
  return f('processo', p, p && /^[\w\-/]+$/.test(p) ? 0.9 : 0.5);
}

function extrairPedido(t: string): Campo[] {
  const nasc = campo(t, ['data de nascimento', 'nascimento', 'dt\\.? ?nasc\\.?']);
  const nascIso = nasc ? parseData(nasc) : null;
  const exame = campo(t, ['exames?( solicitados?)?', 'an[aá]lises?( solicitadas?)?']);
  const prioBruta = campo(t, ['prioridade', 'urg[êe]ncia']);
  let prioridade: [Prioridade, number] = ['normal', 0.9];
  if (prioBruta) prioridade = [/urgent|emerg/i.test(prioBruta) ? 'urgente' : 'normal', 0.95];
  else if (/\burgente\b/i.test(t)) prioridade = ['urgente', 0.8];
  return [
    campoPaciente(t),
    f('dataNascimento', nascIso ?? nasc, nascIso ? 0.95 : 0.4),
    campoProcesso(t),
    f('exame', exame, exame ? (classificarExame(exame).conhecido ? 0.97 : 0.8) : 0),
    f('prioridade', prioridade[0], prioridade[1]),
    campoData(t),
  ];
}

function extrairFactura(t: string): Campo[] {
  const numero = /fa(?:c)?tura[ \t]*(?:n[ºo°.]*)?[ \t]*[:\-]?[ \t]*(\d[\w/-]*)/i.exec(t)?.[1];
  const descricao = campo(t, ['descri[cç][aã]o', 'servi[cç]os?', 'refer[êe]ncia']);
  let valor: number | null = null;
  let confValor = 0;
  const rotulado = campo(t, ['total( a pagar)?', 'valor( total)?']);
  if (rotulado && parseValor(rotulado) != null) {
    valor = parseValor(rotulado);
    confValor = 0.95;
  } else {
    const solto = /(\d[\d.,\s]*)\s*(?:kz|aoa)\b/i.exec(t);
    if (solto && parseValor(solto[1]) != null) {
      valor = parseValor(solto[1]);
      confValor = 0.6;
    }
  }
  return [
    campoPaciente(t),
    campoProcesso(t),
    f('numero', numero, 0.9),
    f('descricao', descricao, 0.9),
    f('valor', valor, confValor),
    campoData(t),
  ];
}

/**
 * Extrai campos de texto (tipicamente saída de OCR). Cada campo traz uma
 * confiança; se algum obrigatório ficar abaixo do limiar, o documento vai
 * para revisão humana em vez de ser aceite às cegas.
 */
export function extrair(texto: string | null | undefined, { limiar = 0.85 }: { limiar?: number } = {}): Extracao {
  const t = String(texto || '').replace(/\r/g, '');
  const tipo = detectarTipo(t);
  if (tipo === 'desconhecido') {
    return { tipo, campos: [], camposEmFalta: [], camposBaixaConfianca: [], requerRevisao: true };
  }
  const campos = tipo === 'pedido_exame' ? extrairPedido(t) : extrairFactura(t);
  const obrig = CAMPOS_OBRIGATORIOS[tipo];
  const get = (n: string): Campo | undefined => campos.find((c) => c.nome === n);
  return {
    tipo,
    campos,
    camposEmFalta: obrig.filter((n) => get(n)?.valor == null || get(n)?.valor === ''),
    camposBaixaConfianca: obrig.filter((n) => (get(n)?.confianca ?? 0) < limiar),
    requerRevisao: obrig.some((n) => (get(n)?.confianca ?? 0) < limiar),
  };
}
