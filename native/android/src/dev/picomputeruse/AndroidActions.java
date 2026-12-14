package dev.picomputeruse;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.concurrent.*;
import org.json.JSONArray;
import org.json.JSONObject;

/** One device lane executes these operations. Unknown delivery is never retried here. */
final class AndroidActions {
    private final ComputerUseService service;
    AndroidActions(ComputerUseService service) { this.service = service; }

    JSONObject act(JSONObject args, BridgeServer.Guard guard) throws Exception {
        return batch(new JSONObject().put("actions", new JSONArray().put(args)), guard).getJSONArray("steps").getJSONObject(0);
    }

    JSONObject batch(JSONObject args, BridgeServer.Guard guard) throws Exception {
        JSONArray actions = args.getJSONArray("actions");
        if (actions.length() < 1 || actions.length() > 20) throw new IllegalArgumentException("invalid_request: expected 1 to 20 actions");
        String lookId = actions.getJSONObject(0).getString("lookId");
        ComputerUseService.Observation observation = service.observation(lookId, true);
        for (int i = 0; i < actions.length(); i++) {
            JSONObject action = actions.getJSONObject(i);
            if (!lookId.equals(action.getString("lookId"))) throw new IllegalArgumentException("invalid_request: batch must share one lookId");
            validate(action, observation);
        }
        UiSnapshot current = service.snapshot(observation.snapshot.rootRef);
        requireUnchanged(observation.snapshot, current);
        guard.check();
        service.invalidateWrites();
        JSONArray steps = new JSONArray();
        String outcome = "worked";
        int stoppedAt = -1;
        for (int i = 0; i < actions.length(); i++) {
            JSONObject result;
            try {
                guard.check();
                UiSnapshot before = service.snapshot(observation.snapshot.rootRef);
                requireUnchanged(current, before);
                result = execute(actions.getJSONObject(i), observation, before, guard);
            } catch (Exception error) {
                // An exception can occur after dispatch. Do not invent a delivery class or claim no delivery.
                result = new JSONObject().put("outcome", "unknown")
                    .put("evidence", new JSONObject().put("reason", "Execution stopped: " + error.getMessage()));
                String message = error.getMessage() == null ? "Native failure" : error.getMessage();
                String code = message.contains(":") ? message.substring(0, message.indexOf(':')) : "execution_unknown";
                result.put("error", new JSONObject().put("code", code).put("message", message));
            }
            outcome = result.getString("outcome");
            if (outcome.equals("worked")) {
                try { current = service.snapshot(observation.snapshot.rootRef); }
                catch (Exception afterError) {
                    // The action claimed success, but the successor root is gone. Keep the delivery evidence and stop.
                    result.put("outcome", "unknown");
                    JSONObject evidence = result.optJSONObject("evidence");
                    if (evidence != null) {
                        String reason = evidence.optString("reason", "");
                        evidence.put("reason", (reason.isEmpty() ? "" : reason + " ") + "Post-action observation failed: " + afterError.getMessage());
                    }
                    outcome = "unknown";
                }
            }
            steps.put(result);
            if (!outcome.equals("worked")) { stoppedAt = i; break; }
        }
        JSONObject result = new JSONObject().put("outcome", outcome).put("steps", steps)
            .put("performed", new JSONObject().put("transaction", true).put("actionCount", steps.length()));
        if (stoppedAt >= 0) result.put("stoppedAt", stoppedAt);
        return result;
    }

    private void validate(JSONObject action, ComputerUseService.Observation observation) throws Exception {
        String name = action.getString("action");
        JSONObject params = action.optJSONObject("params");
        if (params == null) params = new JSONObject();
        String policy = action.optString("policy", "default");
        if (!(policy.equals("foreground") || policy.equals("default") || policy.equals("background") || policy.equals("ax_only")))
            throw new IllegalArgumentException("invalid_request: invalid delivery policy");
        JSONObject target = action.getJSONObject("target");
        boolean semanticFocus = (name.equals("typeText") || name.equals("keypress")) && !target.has("ref");
        boolean physical = (!target.has("ref") && !semanticFocus) || name.equals("drag");
        if (policy.equals("background") || policy.equals("ax_only"))
            throw new IllegalStateException("foreground_required: Android preview does not guarantee focus-preserving background actions");
        if (physical && !name.equals("click") && !name.equals("press") && !name.equals("drag"))
            throw new IllegalArgumentException("unsupported_operation: use a scrollable ref for scroll, or drag.path for a swipe");
        if (observation.snapshot.truncated) throw new IllegalStateException("incomplete_observation: act only from a complete UI observation");
        if (!name.equals("press") && !name.equals("click") && !name.equals("setText") && !name.equals("typeText") && !name.equals("keypress") && !name.equals("scroll") && !name.equals("drag"))
            throw new IllegalArgumentException("unsupported_operation: " + name + " is not available on Android");
        if (!params.optString("button", "left").equals("left") || params.optInt("clickCount", 1) != 1)
            throw new IllegalArgumentException("unsupported_operation: only a single primary click is supported");
        if (name.equals("setText") && (!target.has("ref") || !params.has("text") || params.getString("text").length() > 8192))
            throw new IllegalArgumentException("invalid_request: setText needs a ref and at most 8192 characters");
        if (name.equals("typeText") && (!params.has("text") || params.getString("text").length() > 8192))
            throw new IllegalArgumentException("invalid_request: typeText needs at most 8192 characters");
        if (name.equals("keypress")) {
            JSONArray keys = params.optJSONArray("keys");
            if (keys == null || keys.length() < 1 || keys.length() > 2)
                throw new IllegalArgumentException("invalid_request: keypress needs one key or a modifier pair");
            String key = Keys.normalizeKeys(keyStrings(keys));
            if (key == null)
                throw new IllegalArgumentException("unsupported_operation: key " + keys + " is not supported on Android");
            if (Keys.isTextEdit(key) && target.has("ref")
                && !observation.snapshot.nodes.get(target.getString("ref")).editable)
                throw new IllegalArgumentException("unsupported_operation: " + key.toLowerCase(java.util.Locale.ROOT) + " target is not editable");
        }
        if (target.has("ref") && !observation.snapshot.nodes.containsKey(target.getString("ref")))
            throw new IllegalArgumentException("stale_element: ref does not belong to this observation");
        if (name.equals("typeText") && target.has("ref") && !observation.snapshot.nodes.get(target.getString("ref")).editable)
            throw new IllegalArgumentException("unsupported_operation: typeText target is not editable");
        if (physical && !observation.image) throw new IllegalStateException("image_required: coordinate input requires an image-bearing observation");
        if (name.equals("drag")) {
            JSONArray path = params.getJSONArray("path");
            if (path.length() < 2 || path.length() > 100) throw new IllegalArgumentException("invalid_request: drag path needs 2 to 100 points");
            for (int i = 0; i < path.length(); i++) point(path.getJSONObject(i), observation);
        } else if (!target.has("ref") && !semanticFocus) {
            point(target.has("focus") ? target.getJSONObject("focus") : target, observation);
        }
    }

    private JSONObject execute(JSONObject action, ComputerUseService.Observation observation, UiSnapshot before, BridgeServer.Guard guard) throws Exception {
        String name = action.getString("action");
        JSONObject target = action.getJSONObject("target");
        JSONObject params = action.optJSONObject("params"); if (params == null) params = new JSONObject();
        AccessibilityWindowInfo window = service.window(before.rootRef);
        if (!window.isActive() && !window.isFocused()) throw new IllegalStateException("foreground_required: open the target app manually before acting");
        if (name.equals("typeText")) return typeText(action, observation, before, window, guard);
        if (name.equals("keypress")) return keypress(action, observation, before, window, guard);
        if (!target.has("ref") || name.equals("drag")) return gesture(action, observation, before, guard);
        AccessibilityNodeInfo node = observation.snapshot.resolve(window, target.getString("ref"));
        int nativeAction;
        Bundle arguments = null;
        switch (name) {
            case "setText":
                nativeAction = AccessibilityNodeInfo.ACTION_SET_TEXT;
                arguments = new Bundle(); arguments.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, params.getString("text"));
                break;
            case "press": case "click": nativeAction = AccessibilityNodeInfo.ACTION_CLICK; break;
            case "scroll":
                double x = params.optDouble("scrollX", 0), y = params.optDouble("scrollY", 0);
                if (!Double.isFinite(x) || !Double.isFinite(y) || (x == 0 && y == 0))
                    throw new IllegalArgumentException("unsupported_operation: semantic scroll needs scrollX or scrollY");
                boolean horizontal = x != 0 && (y == 0 || Math.abs(x) > Math.abs(y));
                double delta = horizontal ? x : y;
                if (!horizontal) {
                    nativeAction = delta > 0 ? AccessibilityNodeInfo.ACTION_SCROLL_FORWARD : AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD;
                } else {
                    int preferred = delta > 0 ? AccessibilityNodeInfo.ACTION_SCROLL_FORWARD : AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD;
                    int directional = delta > 0 ? AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_RIGHT.getId()
                        : AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_LEFT.getId();
                    nativeAction = UiSnapshot.has(node, preferred) ? preferred : directional;
                }
                break;
            default: throw new IllegalArgumentException("unsupported_operation: " + name);
        }
        if (!UiSnapshot.has(node, nativeAction)) throw new IllegalArgumentException("unsupported_operation: target does not advertise this action");
        guard.check();
        boolean delivered = node.performAction(nativeAction, arguments);
        if (!delivered) return result("unknown", false, "Accessibility action returned false; side effects are not ruled out.");
        Thread.sleep(150); guard.check();
        if (name.equals("setText")) {
            AccessibilityNodeInfo after = observation.snapshot.resolve(service.window(before.rootRef), target.getString("ref"));
            return result(params.getString("text").equals(UiSnapshot.valueText(after)) ? "worked" : "unknown", true, "Compared the target's text after delivery.");
        }
        String detail;
        try {
            UiSnapshot after = service.snapshot(before.rootRef);
            // State change is evidence, not proof of an arbitrary button's application-level meaning.
            detail = before.fingerprint.equals(after.fingerprint)
                ? "Action accepted; no verified result. Use an explicit postcondition."
                : "UI changed after delivery; use an explicit postcondition to confirm the requested result.";
        } catch (RuntimeException observeError) {
            detail = "Action delivered; the source window changed or closed before verification (" + observeError.getMessage() + ").";
        }
        return result("unknown", true, detail);
    }

    private static AccessibilityNodeInfo focusedNode(AccessibilityWindowInfo window, boolean requireEditable) throws Exception {
        AccessibilityNodeInfo root = window.getRoot();
        if (root == null) return null;
        AccessibilityNodeInfo focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (focused == null && !requireEditable) focused = root.findFocus(AccessibilityNodeInfo.FOCUS_ACCESSIBILITY);
        if (focused == null || !focused.isEnabled() || !focused.isVisibleToUser()) return null;
        if (requireEditable && !focused.isEditable()) return null;
        return focused;
    }

    private JSONObject typeText(JSONObject action, ComputerUseService.Observation observation, UiSnapshot before,
                                AccessibilityWindowInfo window, BridgeServer.Guard guard) throws Exception {
        JSONObject target = action.getJSONObject("target");
        JSONObject params = action.getJSONObject("params");
        String added = params.getString("text");
        String ref = target.has("ref") ? target.getString("ref") : null;
        AccessibilityNodeInfo node = ref != null
            ? observation.snapshot.resolve(window, ref) : focusedNode(window, true);
        if (node == null) throw new IllegalStateException("target_unavailable: no focused editable input");
        if (node.isPassword()) throw new IllegalStateException("protected_input: password fields are not supported");
        if (!node.isEditable()) throw new IllegalArgumentException("unsupported_operation: typeText target is not editable");
        if (!UiSnapshot.has(node, AccessibilityNodeInfo.ACTION_SET_TEXT))
            throw new IllegalArgumentException("unsupported_operation: target does not advertise set text");
        String existing = UiSnapshot.valueText(node);
        int start = node.getTextSelectionStart(), end = node.getTextSelectionEnd();
        if (start < 0 || end < 0 || start > existing.length() || end > existing.length()) {
            start = existing.length(); end = existing.length();
        }
        if (end < start) { int swap = start; start = end; end = swap; }
        String next = existing.substring(0, start) + added + existing.substring(end);
        int cursor = start + added.length();
        Bundle arguments = new Bundle();
        arguments.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, next);
        guard.check();
        boolean delivered = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments);
        if (!delivered) return result("unknown", false, "Accessibility action returned false; side effects are not ruled out.");
        Thread.sleep(150); guard.check();
        AccessibilityNodeInfo after = ref != null
            ? observation.snapshot.resolve(service.window(before.rootRef), ref) : focusedNode(service.window(before.rootRef), true);
        boolean matched = after != null && next.equals(UiSnapshot.valueText(after));
        if (matched && UiSnapshot.has(after, AccessibilityNodeInfo.ACTION_SET_SELECTION)) {
            Bundle selection = new Bundle();
            selection.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, cursor);
            selection.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, cursor);
            after.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, selection);
        }
        return result(matched ? "worked" : "unknown", true,
            matched ? "Compared the target's text after inserting at the reported selection." : "Inserted text could not be verified against the target.");
    }

    private static String[] keyStrings(JSONArray keys) {
        String[] values = new String[keys.length()];
        for (int i = 0; i < values.length; i++) values[i] = keys.optString(i);
        return values;
    }

    private JSONObject keypress(JSONObject action, ComputerUseService.Observation observation, UiSnapshot before,
                                AccessibilityWindowInfo window, BridgeServer.Guard guard) throws Exception {
        JSONObject target = action.getJSONObject("target");
        JSONArray keys = action.getJSONObject("params").getJSONArray("keys");
        String key = Keys.normalizeKeys(keyStrings(keys));
        guard.check();
        if ("BACK".equals(key) || "HOME".equals(key) || "RECENTS".equals(key)) {
            int global = "BACK".equals(key) ? AccessibilityService.GLOBAL_ACTION_BACK
                : "HOME".equals(key) ? AccessibilityService.GLOBAL_ACTION_HOME : AccessibilityService.GLOBAL_ACTION_RECENTS;
            boolean performed = service.performGlobalAction(global);
            if (!performed) return result("unknown", false, "Global action returned false; delivery is not guaranteed.");
            Thread.sleep(150); guard.check();
            return result("unknown", true, "Global key delivered; observe and check the postcondition.");
        }
        if (Keys.isTextEdit(key)) {
            return textKey(action, observation, before, window, key, guard);
        }
        AccessibilityNodeInfo node = target.has("ref")
            ? observation.snapshot.resolve(window, target.getString("ref")) : focusedNode(window, false);
        if (node == null) throw new IllegalStateException("target_unavailable: no focused control for Enter");
        if (node.isPassword()) throw new IllegalStateException("protected_input: password fields are not supported");
        int imeEnter = AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId();
        if (!UiSnapshot.has(node, imeEnter) && !UiSnapshot.has(node, AccessibilityNodeInfo.ACTION_CLICK)) {
            AccessibilityNodeInfo editable = focusedNode(window, true);
            if (editable != null && UiSnapshot.has(editable, imeEnter)) node = editable;
        }
        int nativeAction;
        if (UiSnapshot.has(node, imeEnter)) nativeAction = imeEnter;
        else if (UiSnapshot.has(node, AccessibilityNodeInfo.ACTION_CLICK)) nativeAction = AccessibilityNodeInfo.ACTION_CLICK;
        else throw new IllegalArgumentException("unsupported_operation: target does not advertise Enter");
        guard.check();
        boolean delivered = node.performAction(nativeAction);
        if (!delivered) return result("unknown", false, "Accessibility action returned false; side effects are not ruled out.");
        Thread.sleep(150); guard.check();
        UiSnapshot after = service.snapshot(before.rootRef);
        return result("unknown", true, before.fingerprint.equals(after.fingerprint)
            ? "Enter accepted; no verified result. Use an explicit postcondition."
            : "UI changed after Enter; use an explicit postcondition to confirm the requested result.");
    }

    private AccessibilityNodeInfo textTarget(String ref, ComputerUseService.Observation observation,
                                             UiSnapshot before, AccessibilityWindowInfo window) throws Exception {
        AccessibilityNodeInfo node = ref != null
            ? observation.snapshot.resolve(window, ref) : focusedNode(window, true);
        if (node == null) throw new IllegalStateException("target_unavailable: no focused editable input");
        if (node.isPassword()) throw new IllegalStateException("protected_input: password fields are not supported");
        if (!node.isEditable()) throw new IllegalArgumentException("unsupported_operation: key target is not editable");
        return node;
    }

    private JSONObject textKey(JSONObject action, ComputerUseService.Observation observation, UiSnapshot before,
                               AccessibilityWindowInfo window, String key, BridgeServer.Guard guard) throws Exception {
        JSONObject target = action.getJSONObject("target");
        String ref = target.has("ref") ? target.getString("ref") : null;
        AccessibilityNodeInfo node = textTarget(ref, observation, before, window);
        String existing = UiSnapshot.valueText(node);
        int start = node.getTextSelectionStart(), end = node.getTextSelectionEnd();
        if (start < 0 || end < 0 || start > existing.length() || end > existing.length()) {
            start = existing.length(); end = existing.length();
        }
        if (end < start) { int swap = start; start = end; end = swap; }
        if ("LEFT".equals(key) || "RIGHT".equals(key) || "SHIFT_LEFT".equals(key) || "SHIFT_RIGHT".equals(key)
            || "UP".equals(key) || "DOWN".equals(key) || "SHIFT_UP".equals(key) || "SHIFT_DOWN".equals(key)
            || "LINE_START".equals(key) || "LINE_END".equals(key) || "SHIFT_LINE_START".equals(key) || "SHIFT_LINE_END".equals(key)
            || "WORD_LEFT".equals(key) || "WORD_RIGHT".equals(key)) {
            if (!UiSnapshot.has(node, AccessibilityNodeInfo.ACTION_SET_SELECTION))
                throw new IllegalArgumentException("unsupported_operation: target does not advertise selection");
            TextCursor.Selection wanted = TextCursor.move(existing, node.getTextSelectionStart(), node.getTextSelectionEnd(), key);
            int newStart = wanted.start, newEnd = wanted.end;
            Bundle selection = new Bundle();
            selection.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, newStart);
            selection.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, newEnd);
            guard.check();
            boolean delivered = node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, selection);
            if (!delivered) return result("unknown", false, "Accessibility action returned false; side effects are not ruled out.");
            Thread.sleep(150); guard.check();
            AccessibilityNodeInfo after = textTarget(ref, observation, before, service.window(before.rootRef));
            boolean matched = after.getTextSelectionStart() == newStart && after.getTextSelectionEnd() == newEnd;
            return result(matched ? "worked" : "unknown", true,
                matched ? "Compared the selection after cursor movement." : "Cursor selection could not be verified.");
        }
        if ("SELECT_ALL".equals(key)) {
            if (!UiSnapshot.has(node, AccessibilityNodeInfo.ACTION_SET_SELECTION))
                throw new IllegalArgumentException("unsupported_operation: target does not advertise selection");
            if (existing.isEmpty()) return result("worked", true, "Text is empty; selection stays empty.");
            Bundle selection = new Bundle();
            selection.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, 0);
            selection.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, existing.length());
            guard.check();
            boolean delivered = node.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, selection);
            if (!delivered) return result("unknown", false, "Accessibility action returned false; side effects are not ruled out.");
            Thread.sleep(150); guard.check();
            AccessibilityNodeInfo after = textTarget(ref, observation, before, service.window(before.rootRef));
            boolean matched = after.getTextSelectionStart() == 0 && after.getTextSelectionEnd() == existing.length();
            return result(matched ? "worked" : "unknown", true,
                matched ? "Compared the selection after select all." : "Selection could not be verified.");
        }
        if ("COPY".equals(key) || "CUT".equals(key)) {
            int nativeAction = "COPY".equals(key) ? AccessibilityNodeInfo.ACTION_COPY : AccessibilityNodeInfo.ACTION_CUT;
            if (!UiSnapshot.has(node, nativeAction))
                throw new IllegalArgumentException("unsupported_operation: target does not advertise " + key.toLowerCase(java.util.Locale.ROOT));
            if (end <= start) return result("didnt", false, "No text selection for " + key.toLowerCase(java.util.Locale.ROOT) + ".");
            guard.check();
            boolean delivered = node.performAction(nativeAction);
            if (!delivered) return result("unknown", false, "Accessibility action returned false; side effects are not ruled out.");
            Thread.sleep(150); guard.check();
            if ("COPY".equals(key)) return result("unknown", true, "Copy delivered; clipboard content is not read.");
            AccessibilityNodeInfo after = textTarget(ref, observation, before, service.window(before.rootRef));
            String expected = existing.substring(0, start) + existing.substring(end);
            boolean matched = expected.equals(UiSnapshot.valueText(after));
            return result(matched ? "worked" : "unknown", true,
                matched ? "Compared the target's text after cutting the selection." : "Cut result could not be verified.");
        }
        if ("PASTE".equals(key)) {
            if (!UiSnapshot.has(node, AccessibilityNodeInfo.ACTION_PASTE))
                throw new IllegalArgumentException("unsupported_operation: target does not advertise paste");
            guard.check();
            boolean delivered = node.performAction(AccessibilityNodeInfo.ACTION_PASTE);
            if (!delivered) return result("unknown", false, "Accessibility action returned false; side effects are not ruled out.");
            Thread.sleep(150); guard.check();
            AccessibilityNodeInfo after = textTarget(ref, observation, before, service.window(before.rootRef));
            boolean changed = !existing.equals(UiSnapshot.valueText(after));
            return result(changed ? "worked" : "unknown", true,
                changed ? "Observed text change after paste delivery." : "Paste delivered; no text change observed.");
        }
        if (!UiSnapshot.has(node, AccessibilityNodeInfo.ACTION_SET_TEXT))
            throw new IllegalArgumentException("unsupported_operation: target does not advertise set text");
        if (start == end && "WORD_BACKSPACE".equals(key)) {
            int boundary = TextCursor.move(existing, start, start, "WORD_LEFT").start;
            if (boundary == start) return result("didnt", false, "No word before the cursor.");
            start = boundary;
        } else if (start == end && "WORD_DELETE".equals(key)) {
            int boundary = TextCursor.move(existing, end, end, "WORD_RIGHT").start;
            if (boundary == end) return result("didnt", false, "No word after the cursor.");
            end = boundary;
        }
        String next; int cursor;
        if (start != end) {
            next = existing.substring(0, start) + existing.substring(end);
            cursor = start;
        } else if ("BACKSPACE".equals(key)) {
            if (start == 0) return result("didnt", false, "No character before the cursor.");
            next = existing.substring(0, start - 1) + existing.substring(start);
            cursor = start - 1;
        } else if ("DELETE".equals(key)) {
            if (start >= existing.length()) return result("didnt", false, "No character after the cursor.");
            next = existing.substring(0, start) + existing.substring(start + 1);
            cursor = start;
        } else {
            throw new IllegalArgumentException("unsupported_operation: " + key.toLowerCase(java.util.Locale.ROOT));
        }
        Bundle arguments = new Bundle();
        arguments.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, next);
        guard.check();
        boolean delivered = node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, arguments);
        if (!delivered) return result("unknown", false, "Accessibility action returned false; side effects are not ruled out.");
        Thread.sleep(150); guard.check();
        AccessibilityNodeInfo after = textTarget(ref, observation, before, service.window(before.rootRef));
        boolean matched = next.equals(UiSnapshot.valueText(after));
        if (matched && UiSnapshot.has(after, AccessibilityNodeInfo.ACTION_SET_SELECTION)) {
            Bundle selection = new Bundle();
            selection.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, cursor);
            selection.putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, cursor);
            after.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, selection);
        }
        return result(matched ? "worked" : "unknown", true,
            matched ? "Compared the target's text after deleting at the reported selection." : "Deletion could not be verified against the target.");
    }

    private JSONObject gesture(JSONObject action, ComputerUseService.Observation observation, UiSnapshot before, BridgeServer.Guard guard) throws Exception {
        AccessibilityWindowInfo window = service.window(before.rootRef);
        if (!window.isActive()) throw new IllegalStateException("foreground_required: target window is not active");
        Path path = new Path();
        JSONArray points = action.getString("action").equals("drag") ? action.getJSONObject("params").getJSONArray("path")
            : new JSONArray().put(action.getJSONObject("target").has("focus") ? action.getJSONObject("target").getJSONObject("focus") : action.getJSONObject("target"));
        float[][] screenPoints = new float[points.length()][];
        for (int i = 0; i < points.length(); i++) {
            float[] xy = point(points.getJSONObject(i), observation);
            screenPoints[i] = xy;
            if (i == 0) path.moveTo(xy[0], xy[1]); else path.lineTo(xy[0], xy[1]);
        }
        // Check every segment, including overlay crossings between two unobscured endpoints.
        // Status bars, the keyboard and floating windows still block any intersecting touch path.
        for (AccessibilityWindowInfo other : service.windows()) {
            if (other.getId() == window.getId() || other.getLayer() <= window.getLayer()) continue;
            Rect bounds = new Rect(); other.getBoundsInScreen(bounds);
            if (TouchGeometry.intersects(screenPoints, bounds.left, bounds.top, bounds.right, bounds.bottom))
                throw new IllegalStateException("target_occluded: another window overlaps the touch path");
        }
        boolean tap = !action.getString("action").equals("drag") && points.length() == 1;
        GestureDescription gesture = new GestureDescription.Builder().setDisplayId(before.displayId)
            .addStroke(new GestureDescription.StrokeDescription(path, 0, TouchGeometry.strokeDurationMs(screenPoints))).build();
        CompletableFuture<Boolean> completion = new CompletableFuture<>();
        guard.check();
        boolean dispatched = service.dispatchGesture(gesture, new android.accessibilityservice.AccessibilityService.GestureResultCallback() {
            @Override public void onCompleted(GestureDescription gesture) { completion.complete(true); }
            @Override public void onCancelled(GestureDescription gesture) { completion.complete(false); }
        }, null);
        boolean completed = false;
        if (dispatched) {
            // Retain the device lane until this physical gesture has settled, even after cancellation.
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
            boolean interrupted = false;
            try {
                while (true) {
                    try { completed = completion.get(Math.max(1, deadline - System.nanoTime()), TimeUnit.NANOSECONDS); break; }
                    catch (InterruptedException error) { interrupted = true; }
                }
            } finally { if (interrupted) Thread.currentThread().interrupt(); }
        }
        if (tap && completed) {
            try {
                AccessibilityNodeInfo afterFocus = focusedNode(service.window(before.rootRef), true);
                if (afterFocus != null && !afterFocus.isPassword()) {
                    Rect bounds = new Rect(); afterFocus.getBoundsInScreen(bounds);
                    float tx = screenPoints[0][0], ty = screenPoints[0][1];
                    boolean inside = tx >= bounds.left - 2 && tx <= bounds.right + 2
                        && ty >= bounds.top - 2 && ty <= bounds.bottom + 2;
                    if (inside) {
                        JSONObject verified = result("worked", true, "Tap verified editable focus at the touch point.");
                        verified.getJSONObject("performed").put("delivery", "hid").put("grounding", "coordinates");
                        return verified;
                    }
                }
            } catch (RuntimeException ignored) { /* Focus verification is optional evidence. */ }
        }
        JSONObject result = result("unknown", completed, "Gesture delivery is not proof of application success. Observe and check the postcondition.");
        result.getJSONObject("performed").put("delivery", "hid").put("grounding", "coordinates");
        return result;
    }

    private static float[] point(JSONObject point, ComputerUseService.Observation observation) throws Exception {
        double x = point.getDouble("x"), y = point.getDouble("y");
        if (!Double.isFinite(x) || !Double.isFinite(y) || x < 0 || y < 0 || x >= observation.width || y >= observation.height)
            throw new IllegalArgumentException("invalid_coordinates: point outside observation image");
        return new float[] {(float)(observation.snapshot.bounds.left + x * observation.snapshot.bounds.width() / observation.width),
            (float)(observation.snapshot.bounds.top + y * observation.snapshot.bounds.height() / observation.height)};
    }
    private static void requireUnchanged(UiSnapshot expected, UiSnapshot current) {
        if (!current.rootRef.equals(expected.rootRef) || !current.packageName.equals(expected.packageName)
            || !current.fingerprint.equals(expected.fingerprint) || current.rotation != expected.rotation || !current.bounds.equals(expected.bounds))
            throw new IllegalStateException("stale_state: UI changed; observe again before acting");
    }
    private static JSONObject result(String outcome, boolean delivered, String reason) throws Exception {
        return new JSONObject().put("outcome", outcome).put("performed", new JSONObject().put("delivery", "ax").put("grounding", "description"))
            .put("evidence", new JSONObject().put("delivered", delivered).put("reason", reason));
    }
}
