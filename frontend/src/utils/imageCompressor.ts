import { fileToDataUrl } from './offlineSync';

/**
 * Scales an image file down to maxDimension (default 1024px)
 * and compresses as JPEG (quality 0.82), reducing 5-15MB phone photos
 * down to ~80-140KB for sub-second network transfer and ultra-fast LLM vision inference.
 */
export async function compressImageForAnalysis(
  file: File,
  maxDimension: number = 1024,
  quality: number = 0.82
): Promise<string> {
  // If not an image (e.g. PDF document), use direct reader
  if (!file.type || !file.type.startsWith('image/')) {
    return fileToDataUrl(file);
  }

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const src = e.target?.result as string;
      if (!src) {
        resolve('');
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          let { width, height } = img;
          if (width > maxDimension || height > maxDimension) {
            if (width > height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(src);
            return;
          }

          // High quality image smoothing
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, width, height);

          // Export as JPEG for maximum compactness and universal vision API compatibility
          const compressed = canvas.toDataURL('image/jpeg', quality);
          resolve(compressed);
        } catch {
          resolve(src);
        }
      };
      img.onerror = () => resolve(src);
      img.src = src;
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

