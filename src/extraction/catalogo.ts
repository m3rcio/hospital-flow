// Catálogo mínimo de exames para encaminhar para a equipa certa.
const IMAGIOLOGIA =
  /raio[\s-]?x|radiografia|ecografia|ecogr[aá]fic|\btac\b|tomografia|resson[aâ]ncia|mamografia|densitometria/i;
const LABORATORIO =
  /hemograma|glic[eé]mia|urina|creatinina|ureia|colesterol|triglic[eé]ridos|\bhiv\b|mal[aá]ria|gota espessa|fezes|\bpcr\b|\btgo\b|\btgp\b|ionograma|hemoglobina|widal|hepatite|coagula[cç][aã]o|urocultura|hemocultura/i;

export interface Classificacao {
  /** false quando o exame não consta do catálogo (vai para o laboratório por omissão). */
  conhecido: boolean;
  equipa: 'laboratorio' | 'imagiologia';
}

export function classificarExame(texto: string = ''): Classificacao {
  if (IMAGIOLOGIA.test(texto)) return { conhecido: true, equipa: 'imagiologia' };
  if (LABORATORIO.test(texto)) return { conhecido: true, equipa: 'laboratorio' };
  return { conhecido: false, equipa: 'laboratorio' };
}
