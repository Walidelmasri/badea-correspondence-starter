package org.badea.correspondence.application;

import java.util.List;

/** PDF geometry adapter; no repository, HTTP, or workflow dependencies. */
public interface PresidentPdfRenderer {
    byte[] annotate(byte[] originalPdf, List<PresidentInkReview.Stroke> strokes);
    byte[] explanation(List<List<PresidentInkReview.Stroke>> pages);
    default byte[] annotateWithSignatures(byte[] originalPdf, List<PresidentInkReview.Stroke> strokes,
            List<PresidentPdfSignaturePlacement.Resolved> placements) {
        if (!placements.isEmpty()) throw new IllegalStateException("PDF signature renderer unavailable");
        return annotate(originalPdf, strokes);
    }
}
