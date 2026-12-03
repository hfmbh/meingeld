// Texterkennung im Browser (Tesseract, deutsch) und PDF-Verarbeitung (pdf.js).
// Alles läuft lokal auf dem Gerät; Bilder und Text werden nirgendwohin hochgeladen.

import { mergeIntoLines } from './logic/invoice.js';

const base = new URL('../vendor/', import.meta.url).href;
let workerPromise = null;

async function getWorker(onProgress) {
  if (!workerPromise) {
    workerPromise = (async () => {
      const Tesseract = await import('../vendor/tesseract/tesseract.esm.min.js');
      const createWorker = Tesseract.createWorker || Tesseract.default.createWorker;
      const worker = await createWorker('deu', 1, {
        workerPath: `${base}tesseract/worker.min.js`,
        corePath: `${base}tesseract/core/`,
        langPath: `${base}tessdata/`,
        gzip: true,
        logger: (m) => progressHandler?.(m),
      });
      await worker.setParameters({ preserve_interword_spaces: '1' });
      return worker;
    })().catch((e) => { workerPromise = null; throw e; });
  }
  progressHandler = onProgress;
  return workerPromise;
}
let progressHandler = null;

/** Bild (Blob/File) laden, aufrecht drehen und verkleinern. Liefert ein Canvas. */
export async function loadImage(blob, maxDimension = 2200) {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas;
}

export const canvasToBlob = (canvas, quality = 0.75) =>
  new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));

export async function thumbnail(canvas) {
  const scale = Math.min(1, 240 / Math.max(canvas.width, canvas.height));
  const small = document.createElement('canvas');
  small.width = Math.round(canvas.width * scale);
  small.height = Math.round(canvas.height * scale);
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
  return small.toDataURL('image/jpeg', 0.6);
}

/** Graustufen + Kontrast für bessere Erkennung von Handyfotos. */
function prepareForOcr(canvas) {
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0);
  const img = ctx.getImageData(0, 0, copy.width, copy.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const v = Math.max(0, Math.min(255, (gray - 128) * 1.35 + 140));
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  ctx.putImageData(img, 0, 0);
  return copy;
}

/** Erkennt Text auf einem Canvas und liefert Zeilen (Beschriftung und Wert derselben Höhe in einer Zeile). */
export async function recognize(canvas, onProgress) {
  const worker = await getWorker(onProgress);
  const { data } = await worker.recognize(prepareForOcr(canvas), {}, { blocks: true, text: true });
  const fragments = [];
  for (const block of data.blocks || []) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) {
        const text = (line.text || '').trim();
        // Auch unsichere Zeilen behalten: die Auswertung sucht nach Beschriftungen, Störzeilen schaden kaum
        if (!text || line.confidence < 8) continue;
        const { x0, y0, y1 } = line.bbox;
        fragments.push({ text, x: x0 / canvas.width, y: (y0 + y1) / 2 / canvas.height, height: (y1 - y0) / canvas.height });
      }
    }
  }
  if (fragments.length) return mergeIntoLines(fragments);
  return (data.text || '').split('\n').map((l) => l.trim()).filter(Boolean);
}

// ---------- PDF ----------

let pdfjsPromise = null;
function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('../vendor/pdfjs/pdf.min.mjs').then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = `${base}pdfjs/pdf.worker.min.mjs`;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

/** PDF: die ersten Seiten als Bild (Vorschau/OCR) und der eingebettete Text aller Seiten (genauer als OCR). */
export async function loadPdf(file, maxImagePages = 4, maxTextPages = 80, renderWidth = 2000) {
  const pdfjs = await getPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const canvases = [];
  const lines = [];
  for (let n = 1; n <= Math.min(doc.numPages, maxTextPages); n++) {
    const page = await doc.getPage(n);
    const viewport0 = page.getViewport({ scale: 1 });
    if (n <= maxImagePages) {
      const viewport = page.getViewport({ scale: renderWidth / viewport0.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      canvases.push(canvas);
    }

    const content = await page.getTextContent();
    const fragments = content.items
      .filter((item) => item.str && item.str.trim())
      .map((item) => {
        const [, , , d, e, f] = item.transform;
        const height = Math.abs(d) || item.height || 10;
        // w/em (Breite, Schriftgröße in Seitenbreite): damit getrennte Teile eines Wortes ("f" "ü" "r") wieder zusammenkommen
        return {
          text: item.str.trim(), x: e / viewport0.width, y: 1 - (f + height / 2) / viewport0.height, height: height / viewport0.height,
          w: (item.width || 0) / viewport0.width, em: height / viewport0.width, spaceBefore: /^\s/.test(item.str), spaceAfter: /\s$/.test(item.str),
        };
      });
    lines.push(...mergeIntoLines(fragments));
  }
  return { canvases, lines, pageCount: doc.numPages };
}
