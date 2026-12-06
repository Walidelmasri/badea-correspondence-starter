package org.badea.correspondence.application;

import java.util.List;
import java.util.Map;
import java.util.Objects;

/** Validated immutable geometry from the saved, revisioned President review. */
public record PresidentInkReview(
        Map<String, List<Stroke>> documentStrokes,
        List<List<Stroke>> explanationPages) {

    public record Point(float x, float y) {}

    public record Stroke(int page, String tool, List<Point> points, String color) {
        public Stroke(int page, String tool, List<Point> points) {
            this(page, tool, points, null); // Previously saved strokes retain their existing ink color.
        }

        public Stroke {
            if (page < 1 || !("pen".equals(tool) || "highlighter".equals(tool))) {
                throw new IllegalArgumentException("Invalid ink stroke");
            }
            if (color != null && (!"pen".equals(tool) ||
                    !("black".equals(color) || "blue".equals(color) || "red".equals(color)))) {
                throw new IllegalArgumentException("Invalid pen color");
            }
            points = List.copyOf(Objects.requireNonNull(points));
            if (points.isEmpty()) throw new IllegalArgumentException("Empty ink stroke");
        }
    }

    public PresidentInkReview {
        documentStrokes = Map.copyOf(documentStrokes);
        explanationPages = List.copyOf(explanationPages);
    }
}
