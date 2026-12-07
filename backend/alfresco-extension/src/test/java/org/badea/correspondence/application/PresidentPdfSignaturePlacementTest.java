package org.badea.correspondence.application;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class PresidentPdfSignaturePlacementTest {
    @Test void oldReviewHasNoPlacements() {
        assertTrue(PresidentPdfSignaturePlacement.parse("{\"schemaVersion\":1}").isEmpty());
    }
    @Test void acceptsThirdSlotWithRevisionAndNormalizedLocation() {
        var placements = PresidentPdfSignaturePlacement.parse("""
            {"pdfSignaturePlacements":[{"documentKey":"pdf-1", "pageNumber":2,
              "x":0.4,"y":0.75,"slot":3,"revision":5}]}
            """);
        assertEquals(1, placements.size());
        assertEquals(3, placements.getFirst().slot());
        assertEquals(5L, placements.getFirst().signatureRevision());
        assertEquals(0.26f, placements.getFirst().width(), 0.0001f); // Old saved JSON
        assertEquals("pdf-1", placements.getFirst().toJson().getString("documentKey"));
    }
    @Test void storesResizedSignatureWidthAndRejectsInvalidSizes() {
        var resized = PresidentPdfSignaturePlacement.parse("""
            {"pdfSignaturePlacements":[{"documentKey":"pdf-1","pageNumber":1,
              "x":0.5,"y":0.5,"slot":2,"revision":7,"width":0.41}]}
            """).getFirst();
        assertEquals(0.41f, resized.width(), 0.0001f);
        assertEquals(0.41, resized.toJson().getDouble("width"), 0.0001);
        assertThrows(IllegalArgumentException.class, () -> new PresidentPdfSignaturePlacement(
                "pdf",1,.5f,.5f,1,1,.05f));
        assertThrows(IllegalArgumentException.class, () -> new PresidentPdfSignaturePlacement(
                "pdf",1,.5f,.5f,1,1,Float.NaN));
    }
    @Test void frozenPlacementRoundTripPreservesResizingAndLegacyDefault() {
        var resized = new PresidentPdfSignaturePlacement("document-1", 2, .35f, .65f, 3, 9, .41f);
        assertEquals(resized, PresidentPdfSignaturePlacement.fromJson(resized.toJson()));
        var legacy = new org.json.JSONObject(resized.toJson().toString());
        legacy.remove("width");
        assertEquals(PresidentPdfSignaturePlacement.DEFAULT_WIDTH,
                PresidentPdfSignaturePlacement.fromJson(legacy).width(), .0001f);
    }

    @Test void rejectsInvalidCoordinatesAndUnknownSlot() {
        assertThrows(IllegalArgumentException.class, () ->
                new PresidentPdfSignaturePlacement("pdf",1,2f,.1f,1,1));
        assertThrows(IllegalArgumentException.class, () ->
                new PresidentPdfSignaturePlacement("pdf",1,.2f,.1f,4,1));
        assertThrows(IllegalArgumentException.class, () -> PresidentPdfSignaturePlacement.parse(
                "{\"pdfSignaturePlacements\":{}}"));
    }
}
