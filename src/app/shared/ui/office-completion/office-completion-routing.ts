interface RecipientSelections {
  readonly selectedRecipientIds: readonly string[];
  readonly selectedCopyRecipientIds: readonly string[];
}

export function officeCompletionRouting(
  president: (RecipientSelections & { readonly officeOnly?: boolean }) | null,
  office: RecipientSelections | null,
): { completesInOffice: boolean; hasCopies: boolean; unresolvedOther: boolean } {
  if (!president || !office) return { completesInOffice: false, hasCopies: false, unresolvedOther: false };
  const to = [...president.selectedRecipientIds, ...office.selectedRecipientIds];
  const isCopy = (id: string) => id !== '101' && id !== 'other' && !to.includes(id);
  const hasCopies = [...president.selectedCopyRecipientIds, ...office.selectedCopyRecipientIds].some(isCopy);
  const unresolvedOther = (president.selectedRecipientIds.includes('other') && !to.some(id => id !== 'other'))
    || (president.selectedCopyRecipientIds.includes('other') && !office.selectedCopyRecipientIds.some(isCopy));
  const externalTo = to.some(id => id !== '101' && id !== 'other');
  const completesInOffice = !externalTo && (president.officeOnly === true || to.includes('101')
    || (!to.includes('other') && hasCopies));
  return { completesInOffice, hasCopies, unresolvedOther };
}
