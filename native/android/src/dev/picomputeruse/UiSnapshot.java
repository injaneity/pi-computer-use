package dev.picomputeruse;

import android.graphics.Rect;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.json.JSONArray;
import org.json.JSONObject;

/** Detached observation. Live node handles never enter the snapshot store. */
public final class UiSnapshot {
    public static final int MAX_NODES = 2000;
    private static final int MAX_DEPTH = 40;
    private static final int MAX_READ_TEXT_CHARS = 256 * 1024;
    public static final class Node {
        final String path, identity, text, description, role, fullText, fullDescription;
        final Rect bounds;
        final boolean password, editable, checked, truncated;
        final int textHash, textLength, descriptionHash, descriptionLength;
        Node(String path, AccessibilityNodeInfo node, JSONObject json) {
            this.path = path; this.identity = identity(node); this.password = node.isPassword();
            this.text = json.optString("value"); this.description = json.optString("title");
            this.editable = node.isEditable(); this.checked = node.isChecked();
            this.bounds = new Rect(); node.getBoundsInScreen(bounds);
            this.role = role(node);
            this.truncated = json.optBoolean("truncated");
            String liveText = valueText(node);
            String liveDescription = this.password ? "" : string(node.getContentDescription());
            this.fullText = liveText.length() > this.text.length()
                ? liveText.substring(0, Math.min(liveText.length(), MAX_READ_TEXT_CHARS)) : this.text;
            this.fullDescription = liveDescription.length() > this.description.length()
                ? liveDescription.substring(0, Math.min(liveDescription.length(), MAX_READ_TEXT_CHARS)) : this.description;
            this.textHash = liveText.hashCode(); this.textLength = liveText.length();
            this.descriptionHash = liveDescription.hashCode(); this.descriptionLength = liveDescription.length();
        }
        Node(Node source) {
            this.path = source.path; this.identity = source.identity; this.text = source.text;
            this.description = source.description; this.role = source.role;
            this.fullText = source.fullText; this.fullDescription = source.fullDescription;
            this.bounds = new Rect(source.bounds); this.password = source.password;
            this.editable = source.editable; this.checked = source.checked; this.truncated = source.truncated;
            this.textHash = source.textHash; this.textLength = source.textLength;
            this.descriptionHash = source.descriptionHash; this.descriptionLength = source.descriptionLength;
        }
    }
    static final class ScopedView {
        final Map<String, Node> nodes;
        final Map<String, String> refsByPath;
        ScopedView(Map<String, Node> nodes, Map<String, String> refsByPath) {
            this.nodes = nodes; this.refsByPath = refsByPath;
        }
    }
    final String rootRef, packageName, treeJson, fingerprint;
    final int windowId, displayId, rotation;
    final Rect bounds;
    final Map<String, Node> nodes;
    final boolean truncated;
    final String refPrefix = UUID.randomUUID().toString() + ":";
    private final long deadline = System.nanoTime() + 4000000000L;
    private int childVisits;
    private int textBudget = 256 * 1024;
    private boolean cut;
    private final LinkedHashMap<String, Node> building = new LinkedHashMap<>();

    public UiSnapshot(AccessibilityWindowInfo window, String rootRef, int rotation) throws Exception {
        AccessibilityNodeInfo root = window.getRoot();
        if (root == null) throw new IllegalStateException("window_unavailable: no accessible root");
        this.rootRef = rootRef; windowId = window.getId(); displayId = window.getDisplayId(); this.rotation = rotation;
        packageName = string(root.getPackageName()); bounds = new Rect(); window.getBoundsInScreen(bounds);
        JSONObject tree = visit(root, "0", 0);
        treeJson = tree.toString(); fingerprint = digest(treeJson);
        nodes = Collections.unmodifiableMap(new LinkedHashMap<>(building)); truncated = cut;
    }

    private UiSnapshot(UiSnapshot source, Map<String, Node> scopedNodes, boolean scopedTruncated) {
        this.rootRef = source.rootRef; this.packageName = source.packageName; this.treeJson = source.treeJson;
        this.fingerprint = source.fingerprint; this.windowId = source.windowId; this.displayId = source.displayId;
        this.rotation = source.rotation; this.bounds = new Rect(source.bounds);
        this.nodes = Collections.unmodifiableMap(new LinkedHashMap<>(scopedNodes)); this.truncated = scopedTruncated;
    }

    UiSnapshot withScopedNodes(Map<String, Node> scopedNodes, boolean scopedTruncated) {
        return new UiSnapshot(this, scopedNodes, scopedTruncated);
    }

    private JSONObject visit(AccessibilityNodeInfo node, String path, int depth) throws Exception {
        if (System.nanoTime() >= deadline || Thread.currentThread().isInterrupted()) throw new IllegalStateException("observation_timeout: UI tree traversal exceeded its budget");
        Rect rect = new Rect(); node.getBoundsInScreen(rect);
        if (!rect.intersect(bounds)) rect.set(bounds.left, bounds.top, bounds.left, bounds.top);
        boolean hidden = node.isPassword();
        boolean press = has(node, AccessibilityNodeInfo.ACTION_CLICK);
        boolean set = has(node, AccessibilityNodeInfo.ACTION_SET_TEXT) && !hidden;
        JSONObject json = new JSONObject().put("ref", path).put("role", role(node)).put("subrole", bounded(node.getClassName()))
            .put("nativeIdentity", identity(node))
            .put("identifier", bounded(node.getViewIdResourceName())).put("title", hidden ? "" : bounded(node.getContentDescription()))
            .put("description", hidden ? "Protected input" : bounded(node.getHintText()))
            .put("value", hidden ? "" : bounded(valueText(node))).put("canPress", press && node.isEnabled() && !hidden)
            .put("canFocus", node.isFocusable() && !hidden).put("canSetValue", set && node.isEnabled())
            .put("canScroll", node.isScrollable()).put("isTextInput", node.isEditable() && !hidden)
            .put("focused", node.isFocused()).put("offscreen", !node.isVisibleToUser()).put("checked", node.isChecked())
            .put("enabled", node.isEnabled()).put("password", hidden)
            .put("rect", rect(rect.left - bounds.left, rect.top - bounds.top, rect.width(), rect.height()))
            .put("actions", new JSONArray());
        if (press && !hidden) json.getJSONArray("actions").put("press");
        if (set) json.getJSONArray("actions").put("setText");
        if (node.isScrollable()) json.getJSONArray("actions").put("scroll");
        building.put(refPrefix + path, new Node(path, node, json));
        JSONArray children = new JSONArray();
        int childCount = node.getChildCount();
        boolean truncatedHere = false;
        for (int i = 0; i < childCount; i++) {
            if (building.size() >= MAX_NODES || ++childVisits > MAX_NODES * 2 || depth >= MAX_DEPTH || textBudget <= 0) { cut = true; truncatedHere = true; break; }
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) children.put(visit(child, path + "." + i, depth + 1));
        }
        json.put("truncated", truncatedHere).put("children", children);
        return json;
    }

    private String bounded(CharSequence raw) {
        String text = string(raw);
        int length = Math.min(text.length(), Math.min(8192, Math.max(0, textBudget)));
        if (length < text.length()) cut = true;
        textBudget -= length;
        return text.substring(0, length);
    }

    public JSONObject outline(double scaleX, double scaleY) throws Exception {
        JSONObject tree = new JSONObject(treeJson);
        scale(tree, scaleX, scaleY, refPrefix);
        return tree;
    }

    /** Rebuild a subtree outline while carrying the base observation's live node refs. */
    ScopedView scopedView(String scopePath, String scopeRef, UiSnapshot base) {
        Map<String, String> baseRefByPath = new HashMap<>();
        for (Map.Entry<String, Node> entry : base.nodes.entrySet()) {
            String path = entry.getValue().path;
            if (path.equals(scopePath) || path.startsWith(scopePath + ".")) baseRefByPath.put(path, entry.getKey());
        }
        Map<String, String> refsByPath = new LinkedHashMap<>();
        Map<String, Node> scopedNodes = new LinkedHashMap<>();
        boolean foundRoot = false;
        for (Map.Entry<String, Node> entry : nodes.entrySet()) {
            String path = entry.getValue().path;
            if (!path.equals(scopePath) && !path.startsWith(scopePath + ".")) continue;
            if (path.equals(scopePath)) foundRoot = true;
            String ref;
            if (path.equals(scopePath)) {
                ref = scopeRef;
            } else {
                String baseRef = baseRefByPath.get(path);
                Node baseNode = baseRef == null ? null : base.nodes.get(baseRef);
                ref = baseNode != null && baseNode.identity.equals(entry.getValue().identity) ? baseRef : entry.getKey();
            }
            refsByPath.put(path, ref);
            scopedNodes.put(ref, new Node(entry.getValue()));
        }
        if (!foundRoot) throw new IllegalStateException("stale_element: scope node is no longer available");
        return new ScopedView(scopedNodes, refsByPath);
    }

    JSONObject scopedOutline(String scopePath, Map<String, String> refsByPath, double scaleX, double scaleY, boolean[] truncatedOut) throws Exception {
        JSONObject tree = new JSONObject(treeJson);
        JSONObject node = findByPath(tree, scopePath);
        if (node == null) throw new IllegalStateException("stale_element: scope node is unavailable in the current outline");
        JSONObject scoped = new JSONObject(node.toString());
        rewriteScoped(scoped, refsByPath, scaleX, scaleY, truncatedOut);
        return scoped;
    }

    private static JSONObject findByPath(JSONObject node, String path) throws Exception {
        if (path.equals(node.optString("ref"))) return node;
        JSONArray children = node.getJSONArray("children");
        for (int i = 0; i < children.length(); i++) {
            JSONObject found = findByPath(children.getJSONObject(i), path);
            if (found != null) return found;
        }
        return null;
    }

    private static void rewriteScoped(JSONObject node, Map<String, String> refsByPath, double sx, double sy, boolean[] truncatedOut) throws Exception {
        String path = node.getString("ref");
        String ref = refsByPath.get(path);
        if (ref == null) throw new IllegalStateException("stale_element: scoped subtree changed during refresh");
        node.put("ref", ref);
        node.remove("nativeIdentity");
        if (node.optBoolean("truncated")) truncatedOut[0] = true;
        scaleRect(node.getJSONObject("rect"), sx, sy);
        JSONArray children = node.getJSONArray("children");
        for (int i = 0; i < children.length(); i++) rewriteScoped(children.getJSONObject(i), refsByPath, sx, sy, truncatedOut);
    }

    private static void scale(JSONObject node, double sx, double sy, String prefix) throws Exception {
        node.put("ref", prefix + node.getString("ref"));
        node.remove("nativeIdentity");
        scaleRect(node.getJSONObject("rect"), sx, sy);
        JSONArray children = node.getJSONArray("children");
        for (int i = 0; i < children.length(); i++) scale(children.getJSONObject(i), sx, sy, prefix);
    }

    private static void scaleRect(JSONObject r, double sx, double sy) throws Exception {
        r.put("x", r.getDouble("x") * sx).put("y", r.getDouble("y") * sy)
            .put("w", r.getDouble("w") * sx).put("h", r.getDouble("h") * sy);
    }

    public AccessibilityNodeInfo resolve(AccessibilityWindowInfo window, String ref) {
        return resolve(window, ref, true);
    }

    /** Scope validation checks identity and availability without treating a changing label as a different node. */
    public AccessibilityNodeInfo resolveStable(AccessibilityWindowInfo window, String ref) {
        return resolve(window, ref, false);
    }

    private AccessibilityNodeInfo resolve(AccessibilityWindowInfo window, String ref, boolean checkLabel) {
        Node expected = nodes.get(ref);
        if (expected == null) throw new IllegalStateException("stale_element: ref does not belong to this observation");
        AccessibilityNodeInfo node = window.getRoot();
        String[] path = expected.path.split("\\.");
        for (int i = 1; i < path.length && node != null; i++) node = node.getChild(Integer.parseInt(path[i]));
        if (node == null || !node.refresh() || !expected.identity.equals(identity(node)))
            throw new IllegalStateException("stale_element: target identity changed");
        if (node.isPassword()) throw new IllegalStateException("protected_input: password fields are not supported");
        if (checkLabel && !expected.editable) {
            String liveText = valueText(node);
            String liveDescription = string(node.getContentDescription());
            if (liveText.length() != expected.textLength || liveText.hashCode() != expected.textHash
                || liveDescription.length() != expected.descriptionLength || liveDescription.hashCode() != expected.descriptionHash)
                throw new IllegalStateException("stale_element: target label changed");
        }
        if (!node.isEnabled() || !node.isVisibleToUser()) throw new IllegalStateException("target_unavailable: target is not visible and enabled");
        return node;
    }

    static boolean has(AccessibilityNodeInfo node, int action) {
        for (AccessibilityNodeInfo.AccessibilityAction item : node.getActionList()) if (item.getId() == action) return true;
        return false;
    }
    static String identity(AccessibilityNodeInfo node) {
        return shortString(node.getPackageName()) + "|" + shortString(node.getClassName()) + "|" + shortString(node.getViewIdResourceName()) + "|" + shortString(node.getUniqueId());
    }
    static String role(AccessibilityNodeInfo node) {
        if (node.isEditable()) return "AXTextField";
        if (node.isCheckable()) return "AXCheckBox";
        if (node.isClickable()) return "AXButton";
        if (node.isScrollable()) return "AXScrollArea";
        if (node.getText() != null) return "AXStaticText";
        return "AXGroup";
    }
    static String string(CharSequence value) { return value == null ? "" : value.toString(); }
    static String valueText(AccessibilityNodeInfo node) {
        if (node.isPassword() || node.isShowingHintText()) return "";
        return string(node.getText());
    }
    private static String shortString(CharSequence value) { String text = string(value); return text.substring(0, Math.min(1024, text.length())); }
    static JSONObject rect(double x, double y, double width, double height) throws Exception {
        return new JSONObject().put("x", x).put("y", y).put("w", Math.max(0, width)).put("h", Math.max(0, height));
    }
    static JSONObject rect(Rect rect) throws Exception { return rect(rect.left, rect.top, rect.width(), rect.height()); }
    private static String digest(String value) throws Exception {
        byte[] bytes = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
        return java.util.Base64.getEncoder().encodeToString(bytes);
    }
}
