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
            case "backspace":
            case "bksp":
                return "BACKSPACE";
            case "delete":
            case "del":
                return "DELETE";
            case "selectall":
            case "select all":
            case "select_all":
                return "SELECT_ALL";
            case "copy":
                return "COPY";
            case "cut":
                return "CUT";
            case "paste":
                return "PASTE";
            case "left":
            case "arrowleft":
                return "LEFT";
            case "right":
            case "arrowright":
                return "RIGHT";
            case "shiftleft":
            case "shift+left":
                return "SHIFT_LEFT";
            case "shiftright":
            case "shift+right":
                return "SHIFT_RIGHT";
            case "home":
                return "HOME";
            case "recents":
                return "RECENTS";
            default:
                return null;
        }
    }
    public static boolean isTextEdit(String key) {
        return "BACKSPACE".equals(key) || "DELETE".equals(key) || "SELECT_ALL".equals(key)
            || "COPY".equals(key) || "CUT".equals(key) || "PASTE".equals(key)
            || "LEFT".equals(key) || "RIGHT".equals(key) || "SHIFT_LEFT".equals(key) || "SHIFT_RIGHT".equals(key);
    }
}
