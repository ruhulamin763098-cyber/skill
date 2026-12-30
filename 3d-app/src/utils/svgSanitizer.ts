import type { SvgDiagnostic } from '../types/studio';

export interface SanitizedSvgResult {
  valid: boolean;
  sanitizedSvg: string;
  width: number;
  height: number;
  viewBox: string | null;
  diagnostics: SvgDiagnostic[];
  error?: string;
}

const DANGEROUS_TAGS = [
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'applet',
  'meta',
  'link',
  'base',
];

function parseNumericLength(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.endsWith('%')) return null;
  const num = parseFloat(trimmed);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Sanitizes an SVG string without executing scripts or relying on DOM insertion of untrusted HTML.
 * Works identically in Node.js (unit tests) and browser environments.
 */
export function sanitizeSvgSource(rawInput: string): SanitizedSvgResult {
  const diagnostics: SvgDiagnostic[] = [];
  if (typeof rawInput !== 'string' || !rawInput.trim()) {
    return {
      valid: false,
      sanitizedSvg: '',
      width: 0,
      height: 0,
      viewBox: null,
      diagnostics,
      error: 'The SVG source is empty.',
    };
  }

  let cleaned = rawInput
    .replace(/^\uFEFF/, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<\?xml[^>]*\?>/gi, '')
    .trim();

  // Check root <svg> tag existence
  const svgStartMatch = /<svg\b[^>]*>/i.exec(cleaned);
  const svgEndMatch = /<\/svg\s*>/i.exec(cleaned);
  if (!svgStartMatch || !svgEndMatch) {
    return {
      valid: false,
      sanitizedSvg: '',
      width: 0,
      height: 0,
      viewBox: null,
      diagnostics,
      error: 'Invalid SVG file: missing <svg> root element.',
    };
  }

  // Extract from <svg> to </svg>
  cleaned = cleaned.slice(
    svgStartMatch.index,
    svgEndMatch.index + svgEndMatch[0].length,
  );

  // Strip dangerous elements and warn if scripts were removed
  let removedScripts = false;
  for (const tag of DANGEROUS_TAGS) {
    const pairRegex = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    const selfRegex = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    if (pairRegex.test(cleaned) || selfRegex.test(cleaned)) {
      if (tag === 'script' || tag === 'foreignobject') {
        removedScripts = true;
      }
      cleaned = cleaned.replace(pairRegex, '').replace(selfRegex, '');
    }
  }

  // Strip inline event handlers (on*) and javascript:/data:text/html URLs
  const beforeEventStrip = cleaned;
  cleaned = cleaned
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(
      /\s+(?:xlink:)?href\s*=\s*(?:"\s*(?:javascript|vbscript|data:text\/html)[^"]*"|'\s*(?:javascript|vbscript|data:text\/html)[^']*')/gi,
      '',
    );

  if (removedScripts || cleaned !== beforeEventStrip) {
    diagnostics.push({
      severity: 'warning',
      code: 'SCRIPT_SANITIZED',
      message:
        'Executable scripts, event handlers, or unsafe links were stripped for security.',
    });
  }

  // Detect unsupported SVG features and produce honest diagnostics
  if (/<clipPath\b/i.test(cleaned)) {
    diagnostics.push({
      severity: 'warning',
      code: 'CLIP_PATH_UNSUPPORTED',
      message:
        'SVG contains <clipPath> definitions. Clipping paths are not supported for 3D extrusion and shapes may appear unclipped.',
    });
  }
  if (/<mask\b/i.test(cleaned)) {
    diagnostics.push({
      severity: 'warning',
      code: 'MASK_UNSUPPORTED',
      message:
        'SVG contains <mask> elements. Alpha masks are ignored during 3D vector extrusion.',
    });
  }
  if (/<filter\b/i.test(cleaned)) {
    diagnostics.push({
      severity: 'warning',
      code: 'FILTER_UNSUPPORTED',
      message:
        'SVG contains <filter> effects (blur, drop-shadow). SVG filter effects are replaced by real 3D lighting and shadows.',
    });
  }
  if (/<image\b/i.test(cleaned)) {
    diagnostics.push({
      severity: 'warning',
      code: 'EMBEDDED_IMAGE_UNSUPPORTED',
      message:
        'SVG contains embedded raster <image> elements. Only vector paths and shapes can be extruded to 3D geometry.',
    });
  }
  if (/<(?:linearGradient|radialGradient)\b/i.test(cleaned)) {
    diagnostics.push({
      severity: 'info',
      code: 'GRADIENT_APPROXIMATED',
      message:
        'SVG vector gradients were detected. Use Color Studio gradient or PBR materials for 3D surface shading.',
    });
  }
  if (/<style\b/i.test(cleaned)) {
    // Strip dangerous CSS expressions / @import while keeping basic CSS rules
    cleaned = cleaned.replace(/@import[^;]+;/gi, '').replace(/expression\s*\([^)]*\)/gi, '');
    diagnostics.push({
      severity: 'info',
      code: 'CSS_STYLING_DETECTED',
      message:
        'SVG uses embedded <style> rules. Complex CSS selectors or animations may differ from inline SVG attributes.',
    });
  }
  if (/<text\b/i.test(cleaned)) {
    diagnostics.push({
      severity: 'warning',
      code: 'TEXT_ELEMENT_DETECTED',
      message:
        'SVG contains <text> elements. Convert text to outlines/paths in your vector editor before exporting for full 3D extrusion.',
    });
  }

  // Extract root dimensions and viewBox
  const rootTag = /<svg\b([^>]*)>/i.exec(cleaned)?.[1] ?? '';
  const viewBoxMatch = /\bviewBox\s*=\s*["']([^"']+)["']/i.exec(rootTag);
  const widthAttrMatch = /\bwidth\s*=\s*["']([^"']+)["']/i.exec(rootTag);
  const heightAttrMatch = /\bheight\s*=\s*["']([^"']+)["']/i.exec(rootTag);

  const viewBox = viewBoxMatch ? viewBoxMatch[1].trim() : null;
  let width = parseNumericLength(widthAttrMatch?.[1] ?? null) ?? 0;
  let height = parseNumericLength(heightAttrMatch?.[1] ?? null) ?? 0;

  if (viewBox) {
    const parts = viewBox
      .split(/[\s,]+/)
      .map((n) => parseFloat(n))
      .filter((n) => Number.isFinite(n));
    if (parts.length === 4) {
      if (width <= 0 && parts[2] > 0) width = parts[2];
      if (height <= 0 && parts[3] > 0) height = parts[3];
    }
  }

  if (width <= 0) width = 100;
  if (height <= 0) height = 100;

  // Ensure basic XML structure check in browser DOMParser when available
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(cleaned, 'image/svg+xml');
    const parseError = doc.querySelector('parsererror');
    if (parseError) {
      return {
        valid: false,
        sanitizedSvg: '',
        width: 0,
        height: 0,
        viewBox: null,
        diagnostics,
        error: 'Malformed SVG XML syntax could not be parsed.',
      };
    }
  }

  return {
    valid: true,
    sanitizedSvg: cleaned,
    width,
    height,
    viewBox,
    diagnostics,
  };
}
