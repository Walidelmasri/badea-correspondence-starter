export type PdfInkTool = 'pen' | 'highlighter';

export const PEN_INK_COLOR_HEX = {
  black: '#111111',
  blue: '#2563eb',
  red: '#dc2626',
} as const;

export type PenInkColor = keyof typeof PEN_INK_COLOR_HEX;

export function isPenInkColor(value: unknown): value is PenInkColor {
  return value === 'black' || value === 'blue' || value === 'red';
}

export type PdfRotation = 0 | 90 | 180 | 270;

export interface InkPoint {
  /**
   * Normalized coordinates in the unrotated PDF-page space.
   * Values remain stable across zoom, resize and device orientation.
   */
  readonly x: number;
  readonly y: number;
  readonly pressure: number;
}

export interface InkStroke {
  readonly id: string;
  readonly pageNumber: number;
  readonly tool: PdfInkTool;
  readonly color?: PenInkColor;
  readonly points: readonly InkPoint[];
}