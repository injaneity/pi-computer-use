package dev.picomputeruse;

import java.util.concurrent.atomic.AtomicLong;

/** Pure JVM tests: no Android runtime or external test dependency. */
public final class CoreTest {
    static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }
    static void rejects(Runnable work, String message) {
        try { work.run(); } catch (IllegalArgumentException | IllegalStateException expected) { return; }
        throw new AssertionError(message);
    }
    public static void main(String[] args) {
        String secret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
        check(Auth.validSecret(secret), "valid 256-bit secret");
        check(!Auth.validSecret(""), "empty secret rejected");
        check(!Auth.validSecret(secret + "0"), "wrong length rejected");
        check(!Auth.validSecret(secret.replace('a', 'z')), "non-hex secret rejected");
        String nonce = Auth.randomHex();
        check(nonce.length() == 64 && !nonce.equals(Auth.randomHex()), "fresh nonce");
        String proof = Auth.proof(secret, "client", nonce);
        check(Auth.verify(secret, "client", nonce, proof), "correct proof");
        check(!Auth.verify(secret, "server", nonce, proof), "role separation");
        check(!Auth.verify(secret, "client", Auth.randomHex(), proof), "nonce binding");
        check(!Auth.verify(secret, "client", nonce, "bad"), "malformed proof");
        check(!Auth.verify("", "client", nonce, proof), "unpaired fail closed");

        AtomicLong clock = new AtomicLong(100);
        SnapshotStore<String> store = new SnapshotStore<>(2, 1000, clock::get);
        String a = store.put("first");
        String b = store.put("second");
        check(store.get(a).equals("first"), "read does not mutate");
        String c = store.put("third");
        rejects(() -> store.get(a), "oldest observation evicted");
        check(store.get(b).equals("second"), "second observation retained");
        store.invalidateWrites();
        rejects(() -> store.requireWritable(b), "mutation invalidates old observations");
        check(store.get(b).equals("second"), "historical read still available");
        String d = store.put("fresh");
        check(store.requireWritable(d).equals("fresh"), "fresh state writable");
        clock.set(1101);
        rejects(() -> store.get(d), "expired state rejected");
        store.clear();
        rejects(() -> store.get(c), "clear revokes all states");
        rejects(() -> store.get(null), "null id rejected");
        check("BACK".equals(Keys.normalize(" Back ")), "back key");
        check("ENTER".equals(Keys.normalize("Return")), "return key");
        check("HOME".equals(Keys.normalize("home")), "home key");
        check("BACKSPACE".equals(Keys.normalize("Backspace")), "backspace key");
        check("DELETE".equals(Keys.normalize("del")), "delete key");
        check("RECENTS".equals(Keys.normalize("Recents")), "recents key");
        check("SELECT_ALL".equals(Keys.normalize("Select all")), "select all key");
        check("PASTE".equals(Keys.normalize("Paste")), "paste key");
        check(Keys.isTextEdit("CUT") && !Keys.isTextEdit("BACK"), "text edit classification");
        check("LEFT".equals(Keys.normalize("ArrowLeft")), "left key");
        check("SHIFT_RIGHT".equals(Keys.normalize("shift+right")), "shift right key");
        check("UP".equals(Keys.normalize("ArrowUp")), "up key");
        check("SHIFT_DOWN".equals(Keys.normalize("shift+down")), "shift down key");
        check("LINE_START".equals(Keys.normalize("LineStart")), "line start key");
        check("SHIFT_LINE_END".equals(Keys.normalize("shift+line_end")), "shift line end key");
        check("SELECT_ALL".equals(Keys.normalizeKeys(new String[]{"Ctrl", "A"})), "ctrl+a chord");
        check("PASTE".equals(Keys.normalizeKeys(new String[]{"Cmd", "v"})), "cmd+v chord");
        check("WORD_LEFT".equals(Keys.normalizeKeys(new String[]{"Ctrl", "Left"})), "ctrl+left chord");
        check("WORD_BACKSPACE".equals(Keys.normalizeKeys(new String[]{"Ctrl", "Backspace"})), "ctrl+backspace chord");
        check(Keys.normalizeKeys(new String[]{"Alt", "A"}) == null, "unsupported chord rejected");
        check(Keys.normalize("F12") == null, "unknown key rejected");
        check(Keys.normalize(null) == null, "null key rejected");
        SnapshotStore<String> other = new SnapshotStore<>(2, 1000, clock::get);
        check(!other.put("fresh").equals(d), "session generation prevents identity reuse");
        String lines = "one\ntwo\nthree";
        TextCursor.Selection up = TextCursor.move(lines, 7, 7, "UP");
        check(up.start == 3 && up.end == 3, "up preserves column");
        TextCursor.Selection down = TextCursor.move(lines, 7, 7, "DOWN");
        check(down.start == 11 && down.end == 11, "down preserves column");
        TextCursor.Selection shorter = TextCursor.move(lines, 2, 2, "DOWN");
        check(shorter.start == 6 && shorter.end == 6, "down clamps short line");
        TextCursor.Selection first = TextCursor.move(lines, 1, 1, "UP");
        check(first.start == 0 && first.end == 0, "up clamps first line");
        TextCursor.Selection last = TextCursor.move(lines, 10, 10, "DOWN");
        check(last.start == lines.length() && last.end == lines.length(), "down clamps last line");
        TextCursor.Selection shiftLeft = TextCursor.move("abcde", 3, 3, "SHIFT_LEFT");
        check(shiftLeft.start == 2 && shiftLeft.end == 3, "shift left selects one char");
        TextCursor.Selection shiftRight = TextCursor.move("abcde", 3, 3, "SHIFT_RIGHT");
        check(shiftRight.start == 3 && shiftRight.end == 4, "shift right selects one char");
        TextCursor.Selection shiftUp = TextCursor.move(lines, 7, 7, "SHIFT_UP");
        check(shiftUp.start == 3 && shiftUp.end == 7, "shift up extends selection");
        TextCursor.Selection lineStart = TextCursor.move(lines, 5, 5, "LINE_START");
        check(lineStart.start == 4 && lineStart.end == 4, "line start");
        TextCursor.Selection lineEnd = TextCursor.move(lines, 5, 5, "LINE_END");
        check(lineEnd.start == 7 && lineEnd.end == 7, "line end");
        TextCursor.Selection shiftLine = TextCursor.move(lines, 5, 5, "SHIFT_LINE_END");
        check(shiftLine.start == 5 && shiftLine.end == 7, "shift line end selects to line end");
        String words = "hello brave world";
        TextCursor.Selection wordLeft = TextCursor.move(words, words.length(), words.length(), "WORD_LEFT");
        check(wordLeft.start == 12 && wordLeft.end == 12, "word left");
        TextCursor.Selection wordRight = TextCursor.move(words, 0, 0, "WORD_RIGHT");
        check(wordRight.start == 6 && wordRight.end == 6, "word right");
        TextCursor.Selection wordStart = TextCursor.move(words, 0, 0, "WORD_LEFT");
        check(wordStart.start == 0 && wordStart.end == 0, "word left clamps start");
        System.out.println("Android core checks passed (auth, expiry, eviction, stale writes, generations).");
    }
}
