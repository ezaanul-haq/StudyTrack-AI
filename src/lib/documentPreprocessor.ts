import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import Tesseract from 'tesseract.js';
import { sha256Hex } from './mathNormalizer';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export interface ProcessedFilePayload {
  file: File;
  fileKind: 'pdf' | 'image';
  sha256: string;
  pageCount: number;
  extractedText: string;
  ocrConfidence: number | null;
  /** Compressed base64 JPEG/WebP images only when handwritten/scanned or lecture image */
  visionPages: Array<{ mimeType: string; base64: string }>;
}

const MAX_PDF_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_PDF_PAGES_FOR_VISION = 8;

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function compressImageFile(file: File, maxDim = 1400): Promise<{ mimeType: string; base64: string }> {
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not decode image file'));
      img.src = url;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Canvas compression failed'))),
        'image/jpeg',
        0.82
      );
    });
    return { mimeType: 'image/jpeg', base64: await blobToBase64(blob) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function runLocalOcr(imageSource: Blob | HTMLCanvasElement | string): Promise<{ text: string; confidence: number }> {
  const result = await Tesseract.recognize(imageSource, 'eng');
  return {
    text: (result.data.text || '').trim(),
    confidence: Math.max(0, Math.min(1, (result.data.confidence || 0) / 100)),
  };
}

export async function preprocessStudyFile(
  file: File,
  mode: 'questions_pdf' | 'lecture_screenshot',
  onProgress?: (stage: string) => void
): Promise<ProcessedFilePayload> {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  const isImage = file.type.startsWith('image/');

  if (!isPdf && !isImage) {
    throw new Error(`Unsupported file type "${file.name}". Only PDF, JPG, PNG, or WebP files are allowed.`);
  }
  if (isPdf && file.size > MAX_PDF_BYTES) {
    throw new Error(`PDF "${file.name}" exceeds 12 MB limit.`);
  }
  if (isImage && file.size > MAX_IMAGE_BYTES) {
    throw new Error(`Image "${file.name}" exceeds 6 MB limit.`);
  }

  onProgress?.(`Hashing ${file.name}...`);
  const rawBuffer = new Uint8Array(await file.arrayBuffer());
  const sha256 = await sha256Hex(rawBuffer);

  if (isImage) {
    onProgress?.(`Running local OCR on ${file.name}...`);
    const compressed = await compressImageFile(file);
    let ocrText = '';
    let ocrConfidence: number | null = null;
    try {
      const ocr = await runLocalOcr(file);
      ocrText = ocr.text;
      ocrConfidence = ocr.confidence;
    } catch {
      ocrText = '';
    }

    return {
      file,
      fileKind: 'image',
      sha256,
      pageCount: 1,
      extractedText: ocrText,
      ocrConfidence,
      visionPages: mode === 'lecture_screenshot' || (ocrConfidence ?? 0) < 0.72 ? [compressed] : [],
    };
  }

  // PDF processing via PDF.js
  onProgress?.(`Extracting text from ${file.name}...`);
  const pdf = await pdfjsLib.getDocument({ data: rawBuffer }).promise;
  const pageCount = pdf.numPages;
  const pageTexts: string[] = [];
  const visionPages: Array<{ mimeType: string; base64: string }> = [];
  let ocrConfSum = 0;
  let ocrPagesRun = 0;

  for (let p = 1; p <= pageCount; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (text.length >= 60) {
      pageTexts.push(`[Page ${p}]\n${text}`);
      continue;
    }

    // Sparse embedded text -> likely scanned or handwritten PDF page
    if (p <= MAX_PDF_PAGES_FOR_VISION) {
      onProgress?.(`Scanning page ${p}/${pageCount} of ${file.name}...`);
      const viewport = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(1400, Math.round(viewport.width));
      const scaleAdjust = canvas.width / viewport.width;
      canvas.height = Math.round(viewport.height * scaleAdjust);
      const scaledViewport = page.getViewport({ scale: 1.5 * scaleAdjust });
      const ctx = canvas.getContext('2d')!;
      await page.render({ canvasContext: ctx, viewport: scaledViewport }).promise;

      // Try local Tesseract OCR first
      try {
        const ocr = await runLocalOcr(canvas);
        ocrConfSum += ocr.confidence;
        ocrPagesRun++;
        if (ocr.text.length >= 40) {
          pageTexts.push(`[Page ${p} OCR]\n${ocr.text}`);
        }
        // Attach page image for AI Vision if OCR confidence is low (handwriting / math diagrams)
        if (ocr.confidence < 0.75 || ocr.text.length < 40) {
          const blob = await new Promise<Blob>((res, rej) =>
            canvas.toBlob((b) => (b ? res(b) : rej(new Error('Page encode failed'))), 'image/jpeg', 0.8)
          );
          visionPages.push({ mimeType: 'image/jpeg', base64: await blobToBase64(blob) });
        }
      } catch {
        const blob = await new Promise<Blob>((res, rej) =>
          canvas.toBlob((b) => (b ? res(b) : rej(new Error('Page encode failed'))), 'image/jpeg', 0.8)
        );
        visionPages.push({ mimeType: 'image/jpeg', base64: await blobToBase64(blob) });
      }
    }
  }

  return {
    file,
    fileKind: 'pdf',
    sha256,
    pageCount,
    extractedText: pageTexts.join('\n\n'),
    ocrConfidence: ocrPagesRun > 0 ? Number((ocrConfSum / ocrPagesRun).toFixed(3)) : 1,
    visionPages,
  };
}
