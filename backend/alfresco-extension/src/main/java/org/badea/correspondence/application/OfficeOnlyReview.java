package org.badea.correspondence.application;

import org.json.JSONObject;

/** Optional version-one review instruction; absent means the legacy distribution flow. */
public final class OfficeOnlyReview {
    private OfficeOnlyReview() { }

    public static boolean selected(String json) {
        JSONObject review = new JSONObject(json);
        if (!review.has("officeOnly")) return false;
        Object value = review.get("officeOnly");
        if (!(value instanceof Boolean selected)) throw new IllegalArgumentException("Invalid Office-only instruction");
        if (selected) review.getJSONArray("selectedCopyRecipientIds"); // Copies remain permitted.
        if (selected && (review.getJSONArray("selectedRecipientIds").length() != 0
                || !review.optString("otherRecipient", "").isBlank())) {
            throw new IllegalArgumentException("Office-only review cannot select other primary recipients");
        }
        return selected;
    }
}
