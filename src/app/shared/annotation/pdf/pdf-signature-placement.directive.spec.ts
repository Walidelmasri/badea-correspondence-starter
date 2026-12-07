import { describe, expect, it } from 'vitest';
import { clampSignatureGeometry } from './pdf-signature-placement.directive';

describe('PDF signature placement geometry', () => {
  it('preserves the historical default width for older review state', () => {
    expect(clampSignatureGeometry({ x: .5, y: .5 }, 600, 850))
      .toEqual({ x: .5, y: .5, width: .26 });
  });

  it('keeps a resized signature inside the PDF crop rectangle', () => {
    const actual = clampSignatureGeometry({ x: .01, y: .01, width: .5 }, 600, 850);
    expect(actual.width).toBe(.5);
    expect(actual.x).toBe(.25);
    expect(actual.y).toBeCloseTo(.5 * 600 * 135 / 520 / (2 * 850), 5);
  });

  it('restricts minimum and maximum signature size', () => {
    expect(clampSignatureGeometry({ x: .5, y: .5, width: .01 }, 600, 850).width).toBe(.10);
    expect(clampSignatureGeometry({ x: .5, y: .5, width: .9 }, 600, 850).width).toBe(.60);
  });
});
