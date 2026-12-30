import { describe, expect, it } from 'vitest';
import { officeCompletionRouting } from './office-completion-routing';

const selection = (to: string[] = [], copy: string[] = [], officeOnly = false) =>
  ({ selectedRecipientIds: to, selectedCopyRecipientIds: copy, officeOnly });

describe('Office completion routing', () => {
  it('resolves preserved Other with an explicit Office To and informational copies', () => {
    expect(officeCompletionRouting(selection(['other'], ['118']), selection(['101'])))
      .toEqual({ completesInOffice: true, hasCopies: true, unresolvedOther: false });
  });

  it('allows informational copies even when the President selected Office only', () => {
    expect(officeCompletionRouting(selection([], ['118'], true), selection([], ['117'])))
      .toEqual({ completesInOffice: true, hasCopies: true, unresolvedOther: false });
  });

  it('completes copy-only routing at the mandatory Office', () => {
    expect(officeCompletionRouting(selection([], ['118']), selection()))
      .toEqual({ completesInOffice: true, hasCopies: true, unresolvedOther: false });
  });

  it('does not infer an unresolved Other primary recipient', () => {
    expect(officeCompletionRouting(selection(['other'], ['118']), selection()))
      .toEqual({ completesInOffice: false, hasCopies: true, unresolvedOther: true });
  });

  it('continues the normal distribution for any real departmental To', () => {
    expect(officeCompletionRouting(selection(['other'], ['118']), selection(['101', '117'])))
      .toEqual({ completesInOffice: false, hasCopies: true, unresolvedOther: false });
  });

  it('allows the President to select Office as well as other departments', () => {
    expect(officeCompletionRouting(selection(['101', '117'], ['118']), selection()))
      .toEqual({ completesInOffice: false, hasCopies: true, unresolvedOther: false });
    expect(officeCompletionRouting(selection(['101']), selection(['117'])))
      .toEqual({ completesInOffice: false, hasCopies: false, unresolvedOther: false });
    expect(officeCompletionRouting(selection(['101']), selection()))
      .toEqual({ completesInOffice: true, hasCopies: false, unresolvedOther: false });
  });

  it('requires the Office to resolve a legacy Other copy without inventing a department', () => {
    expect(officeCompletionRouting(selection([], ['other']), selection(['101'])).unresolvedOther).toBe(true);
    expect(officeCompletionRouting(selection([], ['other']), selection(['101'], ['118'])).unresolvedOther).toBe(false);
  });

  it('keeps a completely unspecified normal review different from an explicit Office completion', () => {
    expect(officeCompletionRouting(selection(), selection()).completesInOffice).toBe(false);
    expect(officeCompletionRouting(selection([], [], true), selection()).completesInOffice).toBe(true);
  });
});
