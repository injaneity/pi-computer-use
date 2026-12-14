package dev.picomputeruse;

/** Pure cursor and selection movement for editable text keys. */
public final class TextCursor {
    public static final class Selection {
        public final int start, end;
        Selection(int start, int end) { this.start = start; this.end = end; }
    }
    private TextCursor() {}

    public static Selection move(String text, int rawStart, int rawEnd, String key) {
        int length = text.length();
        int start = rawStart < 0 || rawStart > length ? length : rawStart;
        int end = rawEnd < 0 || rawEnd > length ? length : rawEnd;
        if (end < start) { int swap = start; start = end; end = swap; }
        boolean extend = key.startsWith("SHIFT_");
        String operation = extend ? key.substring("SHIFT_".length()) : key;
        if (extend) {
            int focus = moveFocus(text, end, operation);
            return new Selection(Math.min(start, focus), Math.max(start, focus));
        }
        if (start != end) {
            int position = ("LEFT".equals(operation) || "UP".equals(operation) || "LINE_START".equals(operation)) ? start : end;
            return new Selection(position, position);
        }
        int position = moveFocus(text, start, operation);
        return new Selection(position, position);
    }

    private static int moveFocus(String text, int position, String operation) {
        if ("LEFT".equals(operation)) return Math.max(0, position - 1);
        if ("RIGHT".equals(operation)) return Math.min(text.length(), position + 1);
        if ("UP".equals(operation)) return moveLine(text, position, -1);
        if ("DOWN".equals(operation)) return moveLine(text, position, 1);
        if ("LINE_START".equals(operation)) return moveLineBoundary(text, position, false);
        if ("LINE_END".equals(operation)) return moveLineBoundary(text, position, true);
        if ("WORD_LEFT".equals(operation)) return wordLeft(text, position);
        if ("WORD_RIGHT".equals(operation)) return wordRight(text, position);
        throw new IllegalArgumentException("Unsupported cursor key: " + operation);
    }

    private static int wordLeft(String text, int position) {
        int index = position;
        while (index > 0 && Character.isWhitespace(text.charAt(index - 1))) index--;
        while (index > 0 && !Character.isWhitespace(text.charAt(index - 1))) index--;
        return index;
    }

    private static int wordRight(String text, int position) {
        int index = position;
        while (index < text.length() && !Character.isWhitespace(text.charAt(index))) index++;
        while (index < text.length() && Character.isWhitespace(text.charAt(index))) index++;
        return index;
    }

    private static int moveLineBoundary(String text, int position, boolean end) {
        if (end) {
            int newline = text.indexOf('\n', position);
            return newline < 0 ? text.length() : newline;
        }
        return position <= 0 ? 0 : text.lastIndexOf('\n', position - 1) + 1;
    }

    private static int moveLine(String text, int position, int direction) {
        int lineStart = position <= 0 ? 0 : text.lastIndexOf('\n', position - 1) + 1;
        int lineEnd = text.indexOf('\n', position);
        if (lineEnd < 0) lineEnd = text.length();
        int column = position - lineStart;
        if (direction < 0) {
            if (lineStart == 0) return 0;
            int previousEnd = lineStart - 1;
            int previousStart = previousEnd <= 0 ? 0 : text.lastIndexOf('\n', previousEnd - 1) + 1;
            return previousStart + Math.min(column, previousEnd - previousStart);
        }
        if (lineEnd >= text.length()) return text.length();
        int nextStart = lineEnd + 1;
        int nextEnd = text.indexOf('\n', nextStart);
        if (nextEnd < 0) nextEnd = text.length();
        return nextStart + Math.min(column, nextEnd - nextStart);
    }
}
