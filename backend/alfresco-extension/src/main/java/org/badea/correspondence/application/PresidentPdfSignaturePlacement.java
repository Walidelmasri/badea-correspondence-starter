package org.badea.correspondence.application;

import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Immutable requested location; only the server resolves a saved, revisioned signature. */
public record PresidentPdfSignaturePlacement(String documentKey, int pageNumber,
        float x, float y, int slot, long signatureRevision, float width) {
    public static final float DEFAULT_WIDTH = 0.26f;
    public PresidentPdfSignaturePlacement(String documentKey, int pageNumber,
            float x, float y, int slot, long signatureRevision) {
        this(documentKey, pageNumber, x, y, slot, signatureRevision, DEFAULT_WIDTH);
    }
    public PresidentPdfSignaturePlacement {
        if (documentKey == null || documentKey.isBlank() || documentKey.length() > 128
                || pageNumber < 1 || pageNumber > 1000
                || !Float.isFinite(x) || !Float.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1
                || slot < 1 || slot > 3 || signatureRevision < 1
                || !Float.isFinite(width) || width < 0.10f || width > 0.60f) {
            throw new IllegalArgumentException("Invalid PDF signature placement");
        }
    }

    public record Resolved(PresidentPdfSignaturePlacement placement, PresidentSignatureDrawing drawing) {
        public Resolved {
            if (placement == null || drawing == null) throw new IllegalArgumentException("Missing frozen signature");
        }
    }

    public static List<PresidentPdfSignaturePlacement> parse(String reviewJson) {
        JSONObject root = new JSONObject(reviewJson);
        JSONArray input = root.optJSONArray("pdfSignaturePlacements");
        if (input == null) {
            if (root.has("pdfSignaturePlacements") && !root.isNull("pdfSignaturePlacements")) {
                throw new IllegalArgumentException("Invalid PDF signature placements");
            }
            return List.of();
        }
        if (input.length() > 30) throw new IllegalArgumentException("Too many PDF signature placements");
        List<PresidentPdfSignaturePlacement> placements = new ArrayList<>();
        for (int i = 0; i < input.length(); i++) {
            JSONObject json = input.getJSONObject(i);
            placements.add(fromJson(json));
        }
        return List.copyOf(placements);
    }

    public static PresidentPdfSignaturePlacement fromJson(JSONObject json) {
        return new PresidentPdfSignaturePlacement(json.getString("documentKey"),
                json.getInt("pageNumber"), (float) json.getDouble("x"),
                (float) json.getDouble("y"), json.getInt("slot"), json.getLong("revision"),
                (float) json.optDouble("width", DEFAULT_WIDTH));
    }

    public JSONObject toJson() {
        return new JSONObject().put("documentKey", documentKey).put("pageNumber", pageNumber)
                .put("x", x).put("y", y).put("slot", slot).put("revision", signatureRevision)
                .put("width", width);
    }
}
