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
            case "up":
            case "arrowup":
                return "UP";
            case "down":
            case "arrowdown":
                return "DOWN";
            case "shiftup":
            case "shift+up":
                return "SHIFT_UP";
            case "shiftdown":
            case "shift+down":
                return "SHIFT_DOWN";
            case "linestart":
            case "line_start":
                return "LINE_START";
            case "lineend":
            case "line_end":
                return "LINE_END";
            case "shiftlinestart":
            case "shift+line_start":
                return "SHIFT_LINE_START";
            case "shiftlineend":
            case "shift+line_end":
                return "SHIFT_LINE_END";
            case "home":
                return "HOME";
            case "recents":
                return "RECENTS";
            default:
                return null;
        }
    }
    public static String normalizeKeys(String[] keys) {
        if (keys == null || keys.length == 0) return null;
        if (keys.length == 1) return normalize(keys[0]);
        if (keys.length == 2) {
            String modifier = keys[0] == null ? "" : keys[0].trim().toLowerCase(java.util.Locale.ROOT);
            if (!modifier.equals("ctrl") && !modifier.equals("control") && !modifier.equals("cmd") && !modifier.equals("command"))
                return null;
            String key = keys[1] == null ? "" : keys[1].trim().toLowerCase(java.util.Locale.ROOT);
            if (key.equals("a")) return "SELECT_ALL";
            if (key.equals("c")) return "COPY";
            if (key.equals("x")) return "CUT";
            if (key.equals("v")) return "PASTE";
            if (key.equals("left") || key.equals("arrowleft")) return "WORD_LEFT";
            if (key.equals("right") || key.equals("arrowright")) return "WORD_RIGHT";
            if (key.equals("backspace") || key.equals("bksp")) return "WORD_BACKSPACE";
            if (key.equals("delete") || key.equals("del")) return "WORD_DELETE";
        }
        return null;
    }
    public static boolean isTextEdit(String key) {
        return "BACKSPACE".equals(key) || "DELETE".equals(key) || "SELECT_ALL".equals(key)
            || "COPY".equals(key) || "CUT".equals(key) || "PASTE".equals(key)
            || "LEFT".equals(key) || "RIGHT".equals(key) || "SHIFT_LEFT".equals(key) || "SHIFT_RIGHT".equals(key)
            || "UP".equals(key) || "DOWN".equals(key) || "SHIFT_UP".equals(key) || "SHIFT_DOWN".equals(key)
            || "LINE_START".equals(key) || "LINE_END".equals(key) || "SHIFT_LINE_START".equals(key) || "SHIFT_LINE_END".equals(key)
            || "WORD_LEFT".equals(key) || "WORD_RIGHT".equals(key)
            || "WORD_BACKSPACE".equals(key) || "WORD_DELETE".equals(key);
    }
}
