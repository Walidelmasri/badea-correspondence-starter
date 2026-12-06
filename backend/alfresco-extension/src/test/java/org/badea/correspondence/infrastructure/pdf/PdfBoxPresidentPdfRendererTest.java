package org.badea.correspondence.infrastructure.pdf;

import static org.junit.jupiter.api.Assertions.*;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.COSNumber;
import org.apache.pdfbox.pdfparser.PDFStreamParser;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.badea.correspondence.application.PresidentInkReview;
import org.junit.jupiter.api.Test;

class PdfBoxPresidentPdfRendererTest {
    private final PdfBoxPresidentPdfRenderer renderer = new PdfBoxPresidentPdfRenderer();

    private static PresidentInkReview.Stroke stroke(int page, String tool) {
        return new PresidentInkReview.Stroke(page, tool, List.of(
                new PresidentInkReview.Point(0.1f, 0.2f),
                new PresidentInkReview.Point(0.5f, 0.6f),
                new PresidentInkReview.Point(0.8f, 0.3f)));
    }

    @Test void preservesPageCountAndRotation() throws Exception {
        byte[] source;
        try (PDDocument doc = new PDDocument()) {
            doc.addPage(new PDPage(PDRectangle.A4));
            PDPage rotated = new PDPage(PDRectangle.LETTER);
            rotated.setRotation(90);
            doc.addPage(rotated);
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            doc.save(output);
            source = output.toByteArray();
        }
        byte[] result = renderer.annotate(source, List.of(stroke(1,"pen"), stroke(2,"highlighter")));
        try (PDDocument updated = Loader.loadPDF(result)) {
            assertEquals(2, updated.getNumberOfPages());
            assertEquals(90, updated.getPage(1).getRotation());
            assertEquals(PDRectangle.A4.getWidth(), updated.getPage(0).getCropBox().getWidth());
            assertNotNull(updated.getPage(0).getContents());
            assertNotNull(updated.getPage(1).getContents());
        }
        assertThrows(IllegalArgumentException.class,
                () -> renderer.annotate(source, List.of(stroke(3,"pen"))));
    }

    @Test void coloredPenUsesRgbOperatorsWithoutChangingVectorGeometry() throws Exception {
        var points = List.of(new PresidentInkReview.Point(0.1f, 0.2f),
                new PresidentInkReview.Point(0.5f, 0.6f));
        var strokes = List.of(
                new PresidentInkReview.Stroke(1, "pen", points, "black"),
                new PresidentInkReview.Stroke(1, "pen", points, "blue"),
                new PresidentInkReview.Stroke(1, "pen", points, "red"),
                new PresidentInkReview.Stroke(1, "pen", points));
        byte[] pdf = renderer.explanation(List.of(strokes));
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            // Inspect PDF operators instead of relying on their whitespace serialization.
            var tokens = new PDFStreamParser(doc.getPage(0)).parse();
            var colors = new ArrayList<float[]>();
            int strokeCount = 0;
            int moveCount = 0;
            int lineCount = 0;
            for (int i = 0; i < tokens.size(); i++) {
                if (!(tokens.get(i) instanceof Operator operator)) continue;
                switch (operator.getName()) {
                    case "RG" -> {
                        assertTrue(i >= 3);
                        assertInstanceOf(COSNumber.class, tokens.get(i - 3));
                        assertInstanceOf(COSNumber.class, tokens.get(i - 2));
                        assertInstanceOf(COSNumber.class, tokens.get(i - 1));
                        colors.add(new float[] {
                                ((COSNumber) tokens.get(i - 3)).floatValue(),
                                ((COSNumber) tokens.get(i - 2)).floatValue(),
                                ((COSNumber) tokens.get(i - 1)).floatValue()
                        });
                    }
                    case "S" -> strokeCount++;
                    case "m" -> moveCount++;
                    case "l" -> lineCount++;
                    default -> { }
                }
            }
            assertEquals(4, colors.size());
            assertArrayEquals(new float[] {17f / 255f, 17f / 255f, 17f / 255f}, colors.get(0), 0.001f);
            assertArrayEquals(new float[] {37f / 255f, 99f / 255f, 235f / 255f}, colors.get(1), 0.001f);
            assertArrayEquals(new float[] {220f / 255f, 38f / 255f, 38f / 255f}, colors.get(2), 0.001f);
            assertArrayEquals(new float[] {24f / 255f, 54f / 255f, 48f / 255f}, colors.get(3), 0.001f);
            assertEquals(4, strokeCount);
            assertEquals(4, moveCount);
            assertEquals(4, lineCount);
        }
    }

    @Test void explanationKeepsThreeToOneAspectRatioAndMultiplePages() throws Exception {
        byte[] result = renderer.explanation(List.of(List.of(stroke(1,"pen")),
                List.of(stroke(1,"highlighter"))));
        try (PDDocument doc = Loader.loadPDF(result)) {
            assertEquals(2, doc.getNumberOfPages());
            assertEquals(3f,
                    doc.getPage(0).getCropBox().getWidth() /
                    doc.getPage(0).getCropBox().getHeight());
        }
    }
}
