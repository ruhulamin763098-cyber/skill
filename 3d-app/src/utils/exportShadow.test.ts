import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeDropShadowParams,
  computeGroundShadowPlacement,
  normalizeExportShadowOptions,
} from './exportShadow';
import { createDefaultExportSettings } from '../data/presets';

test('createDefaultExportSettings turns export shadows off by default', () => {
  const defaults = createDefaultExportSettings();
  assert.equal(defaults.includeShadow, false);
  assert.equal(defaults.shadowMode, 'both');
  assert.ok(
    typeof defaults.shadowIntensity === 'number' &&
      defaults.shadowIntensity > 0 &&
      defaults.shadowIntensity <= 1,
  );
});

test('normalizeExportShadowOptions clamps intensity and falls back safely', () => {
  const high = normalizeExportShadowOptions({
    includeShadow: true,
    shadowIntensity: 2.5,
    shadowMode: 'drop',
  });
  assert.equal(high.shadowIntensity, 1);
  assert.equal(high.shadowMode, 'drop');

  const low = normalizeExportShadowOptions({
    includeShadow: false,
    shadowIntensity: -0.5,
    shadowMode: 'both',
  });
  assert.equal(low.includeShadow, false);
  assert.equal(low.shadowIntensity, 0);
  assert.equal(low.shadowMode, 'both');

  const fallback = normalizeExportShadowOptions({});
  assert.equal(fallback.includeShadow, false);
  assert.equal(fallback.shadowMode, 'floor');
});

test('computeDropShadowParams offsets shadow opposite to key light and scales with resolution', () => {
  const hd = computeDropShadowParams(1920, 1080, [40, 55, 45], 0.6);
  const uhd = computeDropShadowParams(3840, 2160, [40, 55, 45], 0.6);

  // Light on right (+40) casts shadow to left (negative offsetX) and slightly down (+offsetY)
  assert.ok(hd.offsetX < 0, `Expected negative offsetX, got ${hd.offsetX}`);
  assert.ok(hd.offsetY > 0, `Expected positive offsetY, got ${hd.offsetY}`);
  assert.ok(uhd.blurPx > hd.blurPx, 'Expected blur to scale with resolution');
  assert.ok(hd.alpha > 0.08 && hd.alpha <= 0.28);

  const softDefault = computeDropShadowParams(1920, 1080, [40, 55, 45], 0.35);
  assert.ok(
    softDefault.alpha < 0.12,
    `Expected ultra-light soft shadow alpha < 0.12, got ${softDefault.alpha}`,
  );
  assert.ok(
    softDefault.blurPx >= 48,
    `Expected gradual wide blur >= 48px at 1080p, got ${softDefault.blurPx}`,
  );

  // Light on left (-40) casts shadow to right (+offsetX)
  const leftLight = computeDropShadowParams(1920, 1080, [-40, 55, 45], 0.6);
  assert.ok(leftLight.offsetX > 0);
});

test('computeGroundShadowPlacement places shadow cleanly below model footprint', () => {
  const placement = computeGroundShadowPlacement(
    -12,
    0,
    0,
    30,
    18,
    [35, 55, 45],
    0.5,
  );
  assert.equal(placement.position[1], -12.5);
  assert.ok(placement.position[0] < 0, 'Shadow X should shift opposite keyLight X');
  assert.ok(placement.position[2] < 0, 'Shadow Z should shift opposite keyLight Z');
  assert.ok(placement.scaleX > 30);
  assert.ok(placement.scaleZ > 18);
});
