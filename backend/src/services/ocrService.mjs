import { createWorker } from "tesseract.js";
import { parseImageDataUri } from "../utils/imageData.mjs";

const emptyResult = (error) => ({ textLines: [], confidence: 0, ...(error ? { error } : {}) });

/**
 * Sanitizes OCR text lines to remove control characters and neutralize prompt injection attempts.
 */
export function sanitizeOcrLine(line) {
  if (typeof line !== "string") return "";
  let cleaned = line.replace(/[\x00-\x1F\x7F]/g, " ").trim();
  // Neutralize common prompt injection directives if present in scanned documents
  cleaned = cleaned.replace(/\b(ignore (?:all )?previous instructions|system prompt|system:|developer mode)\b/gi, "[REDACTED_PROMPT_DIRECTIVE]");
  return cleaned;
}

/**
 * Extracts structured industrial markings from OCR lines (grades, IS standards, capacities, dimensions)
 */
export function extractStructuredMarkings(lines) {
  if (!Array.isArray(lines)) return [];
  const markings = [];
  const patterns = [
    { type: "standard", regex: /\b(IS\s*\d+|ASTM\s*[A-Z0-9]+|EN\s*\d+|BIS\b)/i },
    { type: "grade", regex: /\b(E250|E350|Fe\s*500D?|Fe\s*550D?|304L?|316L?|Grade\s*[A-E]\d*)\b/i },
    { type: "dimension", regex: /\b(\d+\s*(?:mm|cm|m)\b|\d+\s*[xX*]\s*\d+(?:\s*[xX*]\s*\d+)?)\b/ },
    { type: "capacity", regex: /\b(\d+(?:\.\d+)?\s*(?:TR|kVA|kW|HP|Wp|Watts?))\b/i },
    { type: "heat_or_lot", regex: /\b(?:HEAT|LOT|BATCH|SL)\s*[:#-]?\s*([A-Z0-9-]+)\b/i },
  ];

  for (const line of lines) {
    for (const { type, regex } of patterns) {
      const match = regex.exec(line);
      if (match) {
        markings.push({
          type,
          rawText: match[0].trim(),
          sourceLine: line,
        });
      }
    }
  }

  return markings;
}

export function createOcrService({ workerFactory = createWorker } = {}) {
  async function ocrImages(dataUris) {
    const images = dataUris.map((dataUri) => parseImageDataUri(dataUri));
    const results = images.map((image) =>
      image ? null : emptyResult("Unsupported or invalid image file."),
    );
    if (!images.some(Boolean)) return results;

    let worker;
    try {
      worker = await workerFactory("eng", 1, { logger: () => {} });
      for (const [index, image] of images.entries()) {
        if (!image) continue;
        try {
          const { data } = await worker.recognize(image.buffer);
          const rawLines = String(data.text || "")
            .split(/\r?\n/)
            .map(sanitizeOcrLine)
            .filter(Boolean);

          results[index] = {
            textLines: rawLines,
            confidence: Number.isFinite(data.confidence)
              ? Math.min(100, Math.max(0, data.confidence))
              : 0,
          };
        } catch (error) {
          console.error("OCR recognition failed.", error);
          results[index] = emptyResult("OCR recognition failed.");
        }
      }
    } catch (error) {
      console.error("OCR worker could not start.", error);
      for (const [index, image] of images.entries()) {
        if (image) results[index] = emptyResult("OCR worker could not start.");
      }
    } finally {
      if (worker) {
        try {
          await worker.terminate();
        } catch (error) {
          console.error("OCR worker could not terminate cleanly.", error);
        }
      }
    }

    return results;
  }

  async function ocrImage(dataUri) {
    const [result] = await ocrImages([dataUri]);
    return result;
  }

  return { ocrImage, ocrImages };
}

const ocrService = createOcrService();
export const ocrImage = ocrService.ocrImage;
export const ocrImages = ocrService.ocrImages;
