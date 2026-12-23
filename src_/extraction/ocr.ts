import { HttpError } from '../lib/erros.js';

interface TesseractMinimo {
  recognize(imagem: Buffer, lingua: string): Promise<{ data: { text: string } }>;
}

// OCR opcional: só carrega o tesseract.js quando for mesmo preciso.
export async function ocrImagem(buffer: Buffer): Promise<string> {
  let tesseract: TesseractMinimo;
  try {
    // O nome vai numa variável para o compilador não exigir um pacote que é opcional.
    const nome = 'tesseract.js';
    tesseract = ((await import(nome)) as { default: TesseractMinimo }).default;
  } catch {
    throw new HttpError(501, 'OCR indisponível: instale o pacote tesseract.js ou envie o texto já extraído.');
  }
  const { data } = await tesseract.recognize(buffer, 'por');
  return data.text;
}
