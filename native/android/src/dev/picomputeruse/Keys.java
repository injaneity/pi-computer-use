package dev.picomputeruse;

/** Small, explicit key vocabulary supported by the Android companion. */
public final class Keys {
    private Keys() {}
    public static String normalize(String key) {
        if (key == null) return null;
        String value = key.trim().toLowerCase(java.util.Locale.ROOT);
        switch (value) {
            case "back":
            case "escape":
            case "esc":
                return "BACK";
            case "enter":
            case "return":
                return "ENTER";
            case "home":
                return "HOME";
            default:
                return null;
        }
    }
}
