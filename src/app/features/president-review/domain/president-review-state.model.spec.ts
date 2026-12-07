import {
  describe,
  expect,
  it,
} from 'vitest';

import {
  createEmptyPresidentReviewDraftState,
  normalizePresidentReviewDraftState,
  PresidentReviewDraftState,
  updatePresidentReviewPdfInk,
} from './president-review-state.model';

describe('PresidentReviewDraftState', () => {
  it('creates an empty serializable draft', () => {
    const state = createEmptyPresidentReviewDraftState();

    expect(state).toEqual({
      schemaVersion: 1,
      selectedRecipientIds: [],
      selectedCopyRecipientIds: [],
      selectedActionCodes: [],
      otherRecipient: '',
      otherAction: '',
      explanationMode: 'pen',
      typedExplanation: '',
      explanationInkDocument: {
        schemaVersion: 1,
        pages: [{ id: 'explanation-page-1', strokes: [] }],
      },
      pdfInkDocuments: [],
      pdfSignaturePlacements: [],
      selectedSignatureSlot: null,
      selectedSignatureRevision: null,
    } satisfies PresidentReviewDraftState);

    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  it('normalizes the older partial revision-1 runtime state', () => {
    const state = normalizePresidentReviewDraftState({
      schemaVersion: 1,
      selectedRecipientIds: ['117'],
      typedExplanation: 'Existing direction',
    });

    expect(state.selectedRecipientIds).toEqual(['117']);
    expect(state.typedExplanation).toBe('Existing direction');
    expect(state.selectedCopyRecipientIds).toEqual([]);
    expect(state.selectedActionCodes).toEqual([]);
    expect(state.explanationMode).toBe('pen');
    expect(state.pdfInkDocuments).toEqual([]);
    expect(state.explanationInkDocument.pages).toHaveLength(1);
  });

  it('preserves a valid versioned signature choice and rejects malformed revisions', () => {
    const selected = normalizePresidentReviewDraftState({
      schemaVersion: 1, selectedSignatureSlot: 2, selectedSignatureRevision: 7,
    });
    expect(selected.selectedSignatureSlot).toBe(2);
    expect(selected.selectedSignatureRevision).toBe(7);
    const invalid = normalizePresidentReviewDraftState({
      schemaVersion: 1, selectedSignatureSlot: 9, selectedSignatureRevision: -1,
    });
    expect(invalid.selectedSignatureSlot).toBeNull();
    expect(invalid.selectedSignatureRevision).toBeNull();
  });

  it('round-trips PDF signature placements for a third saved signature', () => {
    const positions = [{ documentKey: 'pdf-1', pageNumber: 2, x: .4, y: .6, slot: 3, revision: 8 }];
    const state = normalizePresidentReviewDraftState({ schemaVersion: 1,
      selectedSignatureSlot: 3, selectedSignatureRevision: 8, pdfSignaturePlacements: positions });
    expect(state.selectedSignatureSlot).toBe(3);
    expect(state.pdfSignaturePlacements).toEqual(positions);
    expect(normalizePresidentReviewDraftState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(normalizePresidentReviewDraftState({ schemaVersion: 1,
      pdfSignaturePlacements: [{ ...positions[0], x: 5 }] }).pdfSignaturePlacements).toEqual([]);
    const resized = [{ ...positions[0], width: 0.41 }];
    expect(normalizePresidentReviewDraftState({ schemaVersion: 1,
      pdfSignaturePlacements: resized }).pdfSignaturePlacements).toEqual(resized);
    expect(normalizePresidentReviewDraftState({ schemaVersion: 1,
      pdfSignaturePlacements: [{ ...positions[0], width: 2 }] }).pdfSignaturePlacements).toEqual([]);
  });

  it('preserves unopened PDF annotations when ink is edited or erased on another attachment', () => {
    const firstStroke = { id: 'first-stroke', tool: 'pen' as const, pageNumber: 1,
      points: [{ x: .1, y: .2, pressure: .5 }] };
    const secondStroke = { id: 'second-stroke', tool: 'pen' as const, pageNumber: 3,
      points: [{ x: .3, y: .4, pressure: .5 }] };
    const existing = [
      { documentKey: 'pdf-a', strokes: [firstStroke] },
      { documentKey: 'pdf-b', strokes: [secondStroke] },
    ];
    const updated = updatePresidentReviewPdfInk(existing, 'pdf-a', [firstStroke]);
    expect(updated.find(document => document.documentKey === 'pdf-b')?.strokes)
      .toEqual([secondStroke]);
    const erased = updatePresidentReviewPdfInk(updated, 'pdf-a', []);
    expect(erased).toEqual([{ documentKey: 'pdf-b', strokes: [secondStroke] }]);
    expect(existing).toHaveLength(2);
  });

  it('round-trips pen colors without changing legacy strokes', () => {
    const points = [{ x: 0.1, y: 0.2, pressure: 0.5 }];
    const state = normalizePresidentReviewDraftState({
      schemaVersion: 1,
      explanationInkDocument: { schemaVersion: 1, pages: [{
        id: 'explanation-page-1',
        strokes: [
          { id: 'new-red', tool: 'pen', color: 'red', points },
          { id: 'old-pen', tool: 'pen', points },
        ],
      }] },
      pdfInkDocuments: [{ documentKey: 'a', strokes: [
        { id: 'blue', pageNumber: 1, tool: 'pen', color: 'blue', points },
        { id: 'black', pageNumber: 1, tool: 'pen', color: 'black', points },
        { id: 'legacy', pageNumber: 1, tool: 'pen', points },
      ] }],
    });
    expect(state.explanationInkDocument.pages[0].strokes[0].color).toBe('red');
    expect(state.explanationInkDocument.pages[0].strokes[1].color).toBeUndefined();
    expect(state.pdfInkDocuments[0].strokes.map(stroke => stroke.color))
      .toEqual(['blue', 'black', undefined]);
    expect(normalizePresidentReviewDraftState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it('preserves valid strokes and discards malformed ink safely', () => {
    const state = normalizePresidentReviewDraftState({
      schemaVersion: 1,
      selectedActionCodes: ['follow-up', 'unknown-action'],
      explanationInkDocument: {
        schemaVersion: 1,
        pages: [{
          id: 'explanation-page-1',
          strokes: [{
            id: 'ex-1',
            tool: 'pen',
            points: [{ x: 0.1, y: 0.2, pressure: 0.5 }],
          }],
        }],
      },
      pdfInkDocuments: [{
        documentKey: 'main-letter',
        strokes: [
          {
            id: 'stroke-1',
            pageNumber: 2,
            tool: 'highlighter',
            points: [{ x: 0.25, y: 0.5, pressure: 0.8 }],
          },
          {
            id: 'invalid-stroke',
            pageNumber: -1,
            tool: 'pen',
            points: [],
          },
        ],
      }],
    });

    expect(state.selectedActionCodes).toEqual(['follow-up']);
    expect(state.explanationInkDocument.pages[0].strokes).toHaveLength(1);
    expect(state.pdfInkDocuments[0].strokes).toHaveLength(1);
    expect(state.pdfInkDocuments[0].strokes[0].pageNumber).toBe(2);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});