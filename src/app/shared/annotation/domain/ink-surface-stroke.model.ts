import {
  InkPoint,
  PdfInkTool,
  PenInkColor,
} from './ink.model';

export type InkSurfaceTool =
  | PdfInkTool
  | 'eraser';

export interface InkSurfaceStroke {
  readonly id: string;
  readonly tool: PdfInkTool;
  readonly color?: PenInkColor;
  readonly points: readonly InkPoint[];
}