import { sanitizeFileName } from '../utils/validation';

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function triggerBlobDownload(
  blob: Blob,
  baseFileName: string,
  extension: string,
): { fileName: string; bytes: number } {
  if (!blob || blob.size <= 0) {
    throw new Error('Generated export file is empty.');
  }

  const safeBase = sanitizeFileName(baseFileName);
  const fullName = `${safeBase}.${extension}`;
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = fullName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();

  setTimeout(() => {
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, 1500);

  return { fileName: fullName, bytes: blob.size };
}
