const TEXT_INPUT_TYPES = new Set([
  'text',
  'search',
  'url',
  'email',
  'password',
  'tel',
  'number',
]);

/**
 * Returns true only for elements where pasting text is meaningful.
 * Range sliders, checkboxes, radios, color pickers, and buttons must NOT block image paste!
 */
export function isTextEditableTarget(
  target: {
    tagName?: string;
    type?: string;
    isContentEditable?: boolean;
  } | null,
): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const t = (target.type ?? 'text').toLowerCase();
    return TEXT_INPUT_TYPES.has(t);
  }
  return false;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|jfif|webp|bmp|gif|avif|tiff?|ico)$/i;

/**
 * Detects whether a clipboard File is likely an image even when OS/browser
 * omits its MIME type (e.g. '' or 'application/octet-stream').
 */
export function isLikelyImageFile(file: { type?: string; name?: string }): boolean {
  const mime = (file.type ?? '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  if ((mime === '' || mime === 'application/octet-stream') && IMAGE_EXT_RE.test(file.name ?? '')) {
    return true;
  }
  return false;
}

/**
 * Extracts a data:image/... URI from pasted HTML (<img src="data:image/...">)
 * or plain text, supporting browsers/apps that copy images inside HTML fragments.
 */
export function extractDataImageUrlFromText(text: string): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (/^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed.replace(/\s+/g, '');
  }
  const htmlMatch = trimmed.match(
    /<img\b[^>]*\bsrc=["'](data:image\/[a-z0-9.+-]+;base64,[^"']+)["']/i,
  );
  if (htmlMatch?.[1]) {
    return htmlMatch[1].replace(/\s+/g, '');
  }
  return null;
}

/**
 * Extracts a safe base filename and extension for a pasted image file.
 */
export function buildPastedImageMeta(
  file: { name?: string; type?: string },
  timestampLabel?: string,
): { baseName: string; ext: 'png' | 'jpg' } {
  const mime = (file.type ?? '').toLowerCase();
  const name = file.name ?? '';
  const ext: 'png' | 'jpg' =
    mime === 'image/jpeg' || mime === 'image/jpg' || /\.(jpe?g|jfif)$/i.test(name)
      ? 'jpg'
      : 'png';
  const hasCustomName =
    Boolean(name) && !/^image\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(name);
  const stamp =
    timestampLabel ??
    new Date().toISOString().slice(11, 19).replace(/:/g, '');
  const baseName = hasCustomName
    ? name.replace(/\.[^.]+$/, '')
    : `pasted-image-${stamp}`;
  return { baseName, ext };
}

/**
 * Converts a data:image/... URL into a Blob (browser-safe).
 */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return null;
    const header = dataUrl.slice(0, commaIdx);
    const body = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/data:([^;]+)/i);
    const mime = mimeMatch?.[1] ?? 'image/png';
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

/**
 * Converts any image Blob (WebP, BMP, GIF, AVIF, PNG, JPEG, untyped) into a crisp PNG File.
 * Falls back from createImageBitmap to HTMLImageElement if needed.
 */
export async function convertImageBlobToPngFile(
  blob: Blob,
  baseName: string,
): Promise<File | null> {
  // Fast path: createImageBitmap
  try {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const pngBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/png'),
      );
      if (pngBlob) {
        return new File([pngBlob], `${baseName}.png`, { type: 'image/png' });
      }
    } else {
      bitmap.close();
    }
  } catch {
    // Fall through to HTMLImageElement fallback
  }

  // Fallback: object URL + HTMLImageElement
  let objectUrl: string | null = null;
  try {
    objectUrl = URL.createObjectURL(blob);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl!;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 1;
    canvas.height = img.naturalHeight || 1;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/png'),
    );
    if (!pngBlob) return null;
    return new File([pngBlob], `${baseName}.png`, { type: 'image/png' });
  } catch {
    return null;
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Normalizes any pasted image File/Blob into a PNG or JPG File ready for the 3D Cutter modal.
 */
export async function normalizePastedImageToFile(
  blob: Blob,
  nameHint?: string,
): Promise<File | null> {
  const mime = (blob.type ?? '').toLowerCase();
  const { baseName, ext } = buildPastedImageMeta({ name: nameHint, type: mime });
  if (mime === 'image/png' || mime === 'image/jpeg') {
    return new File([blob], `${baseName}.${ext}`, { type: mime });
  }
  return convertImageBlobToPngFile(blob, baseName);
}

/**
 * Attempts to read an image directly from navigator.clipboard.read().
 */
export async function readImageFromAsyncClipboard(): Promise<
  | { ok: true; file: File }
  | { ok: false; reason: 'unsupported' | 'denied' | 'empty' }
> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.read !== 'function'
  ) {
    return { ok: false, reason: 'unsupported' };
  }

  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = item.types.find((t) => t.startsWith('image/'));
      if (imgType) {
        const blob = await item.getType(imgType);
        const file = await normalizePastedImageToFile(blob);
        if (file) return { ok: true, file };
      }
    }
    for (const item of items) {
      if (item.types.includes('text/html')) {
        const htmlBlob = await item.getType('text/html');
        const html = await htmlBlob.text();
        const dataUrl = extractDataImageUrlFromText(html);
        if (dataUrl) {
          const blob = dataUrlToBlob(dataUrl);
          if (blob) {
            const file = await normalizePastedImageToFile(blob);
            if (file) return { ok: true, file };
          }
        }
      }
      if (item.types.includes('text/plain')) {
        const txtBlob = await item.getType('text/plain');
        const txt = await txtBlob.text();
        const dataUrl = extractDataImageUrlFromText(txt);
        if (dataUrl) {
          const blob = dataUrlToBlob(dataUrl);
          if (blob) {
            const file = await normalizePastedImageToFile(blob);
            if (file) return { ok: true, file };
          }
        }
      }
    }
    return { ok: false, reason: 'empty' };
  } catch {
    return { ok: false, reason: 'denied' };
  }
}
