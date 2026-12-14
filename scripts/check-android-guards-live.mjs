#!/usr/bin/env node
// Opt-in native guard acceptance. Only the companion's harmless fixture is allowed.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { AndroidHelperClient } from '../src/platform/android/helper.ts';
import { createAndroidBackend } from '../src/platform/android/backend.ts';

if (process.env.PI_CU_ANDROID_LIVE !== '1') {
    console.log('SKIP Android guard live checks (PI_CU_ANDROID_LIVE=1 required).');
    process.exit(0);
}
assert.equal(process.platform, 'android');
const client = new AndroidHelperClient();
const backend = createAndroidBackend(client);
const fixture = async (image = false) => {
    const roots = await backend.listRoots({bundleId:'dev.picomputeruse'});
    const root = roots.find(item => item.isFocused);
    assert(root, 'Open the safe test page manually. Stop without inspecting another app.');
    const look = await backend.observe({target:{rootRef:root.rootRef},readText:'never',includeImage:image});
    assert(look.parsedOutline.nodes.some(item => item.value === 'Pi Computer Use test page'), 'Fixture marker missing; stop.');
    return look;
};
const ref = (look, id) => {
    const node = look.parsedOutline.nodes.find(item => item.identifier === `dev.picomputeruse:id/${id}`);
    assert(node, `Missing fixture ${id}`); return node.wireRef;
};
const action = (look, id, name, params = {}, policy = 'default') => ({lookId:look.lookId,action:name,target:{ref:ref(look,id)},params,policy});
const rejectCode = async (promise, code) => await assert.rejects(promise, error => error.code === code, `Expected ${code}`);
try {
    let look = await fixture();
    const second = await fixture();
    await rejectCode(client.command('readText',{lookId:second.lookId,elementRef:ref(look,'fixture_input')}), 'stale_element');
    await rejectCode(client.command('act',action(look,'fixture_input','setText',{text:'must not be written'},'ax_only')), 'foreground_required');
    await rejectCode(client.command('act',action(look,'fixture_input','keypress',{keys:['F12']})), 'unsupported_operation');
    await rejectCode(client.command('act',{lookId:look.lookId,action:'click',target:{x:1,y:1},params:{},policy:'default'}), 'image_required');
    console.log('PASS native ref ownership, headless/unsupported input, image-required guards');

    if (backend.capabilities?.ocr) {
        const horizontal = look.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_horizontal');
        if (horizontal?.wireRef) {
            await client.command('act', {lookId: look.lookId, action: 'scroll', target: {ref: horizontal.wireRef}, params: {scrollX: -1000, scrollY: 0}, policy: 'default'}).catch(() => undefined);
        }
        const ocrLook = await backend.observe({target:{rootRef:look.window.rootRef},readText:'always',includeImage:true});
        assert(ocrLook.image, 'OCR requires a captured image');
        assert.equal(ocrLook.readText?.executed, true, 'OCR execution flag must be set');
        const marker = ocrLook.parsedOutline.nodes.find(item => item.pictureOnly && /OCR CANVAS MARKER/i.test(item.title));
        assert(marker && marker.rect && marker.rect.w > 0 && marker.rect.h > 0, 'OCR must discover the canvas-only marker');
        const duplicate = ocrLook.parsedOutline.nodes.find(item => item.pictureOnly && /Pi Computer Use test page/i.test(item.title));
        assert(!duplicate, 'OCR must not duplicate AX labels');
        console.log('PASS OCR discovers canvas-only text and skips AX duplicates');
    } else {
        console.log('SKIP OCR live check (tesseract not available)');
    }
    look = await fixture();

    const value = `Batch 验证 ${Date.now()}`;
    const result = await client.command('actBatch',{actions:[
        action(look,'fixture_input','setText',{text:value}),
        action(look,'fixture_save','press'),
        action(look,'fixture_input','setText',{text:'MUST NOT RUN'}),
    ]});
    assert.equal(result.outcome,'unknown');
    assert.equal(result.steps.length,2);
    assert.equal(result.steps[0].outcome,'worked');
    assert.equal(result.steps[1].outcome,'unknown');
    assert.equal(result.stoppedAt,1);
    await rejectCode(client.command('act',action(look,'fixture_save','press')), 'stale_state');
    const after = await fixture();
    const input = after.parsedOutline.nodes.find(item => item.identifier.endsWith('/fixture_input'));
    const saved = after.parsedOutline.nodes.find(item => item.identifier.endsWith('/fixture_result'));
    assert.equal(input.value,value);
    assert.equal(saved.value,`Saved: ${value}`);
    console.log('PASS native batch stops at uncertain press; third action not delivered; old writes stale');

    // A queued mutation must not run after its client cancels. The wait holds the native device lane.
    look = await fixture();
    const blocker = client.command('waitFor',{rootRef:look.window.rootRef,text:'nonexistent fixture blocker',gone:false,timeoutMs:600},{timeoutMs:2000});
    await delay(100);
    const abort = new AbortController();
    const queued = client.command('act',action(look,'fixture_input','setText',{text:'MUST NOT RUN AFTER CANCEL'}),{signal:abort.signal});
    await delay(100); abort.abort();
    await assert.rejects(queued,/aborted/);
    assert.equal((await blocker).found,false);
    const unchanged = await fixture();
    assert.equal(unchanged.parsedOutline.nodes.find(item=>item.identifier.endsWith('/fixture_input')).value,value);
    console.log('PASS cancelled queued mutation does not run after device lane becomes free');

    look = await fixture(true);
    assert(look.image);
    await rejectCode(client.command('act',{lookId:look.lookId,action:'click',target:{x:look.image.width,y:1},params:{},policy:'default'}), 'invalid_coordinates');
    await rejectCode(client.command('act',{lookId:look.lookId,action:'click',target:{x:-1,y:1},params:{},policy:'default'}), 'invalid_coordinates');
    // The title can sit under an edge-to-edge status bar. Touch a noninteractive content row instead.
    const row = look.parsedOutline.nodes.find(item=>item.value==='Test row 1');
    assert(row.rect?.w > 0 && row.rect?.h > 0);
    const x = row.rect.x + row.rect.w/2, y = row.rect.y + row.rect.h/2;
    const roots = await backend.listRoots({});
    const own = roots.find(item=>item.rootRef===look.window.rootRef);
    assert(own?.isFocused, 'Fixture must still be focused before the touch');
    const sx = own.framePoints.x + x * own.framePoints.w / look.image.width;
    const sy = own.framePoints.y + y * own.framePoints.h / look.image.height;
    for (const other of roots.filter(item=>item.rootRef!==own.rootRef && item.zOrder < own.zOrder)) {
        const r = other.framePoints;
        assert(!(sx>=r.x-1 && sy>=r.y-1 && sx<=r.x+r.w+1 && sy<=r.y+r.h+1), 'Fixture test point is obscured; stop without input');
    }
    const tap = await client.command('act',{lookId:look.lookId,action:'click',target:{x,y},params:{},policy:'default'});
    assert.equal(tap.outcome,'unknown');
    assert.equal(tap.performed?.delivery,'hid',JSON.stringify(tap));
    assert.equal(tap.evidence.delivered,true,JSON.stringify(tap));
    console.log('PASS screenshot-coordinate bounds + physical tap; delivered gesture remains unknown');

    look = await fixture();
    const inputNode = look.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input');
    let scopeNode = inputNode?.parent;
    while (scopeNode && scopeNode.children.length < 2) scopeNode = scopeNode.parent;
    assert(scopeNode?.wireRef, 'Need a fixture container for scoped refresh');
    const scoped = await client.command('look', {
        rootRef: look.window.rootRef, baseLookId: look.lookId, scopeRef: scopeNode.wireRef,
        readText: 'never', includeImage: false,
    });
    assert.equal(scoped.outline.ref, scopeNode.wireRef, 'Scoped outline root must preserve its wire ref');
    assert(scoped.outline.children.length > 0, 'Scoped outline must contain the refreshed subtree');
    const scopedFlatten = root => [root, ...(root.children ?? []).flatMap(scopedFlatten)];
    const scopedInputNode = scopedFlatten(scoped.outline).find(item => item.identifier === 'dev.picomputeruse:id/fixture_input');
    assert(scopedInputNode, 'Scoped outline must keep the input node');
    assert.equal(scopedInputNode.ref, inputNode.wireRef, 'Known refs must survive scoped refresh');
    const scopedBase = `Scope 验证 ${Date.now()}`;
    const scopedAct = await client.command('act', {lookId: scoped.lookId, action: 'setText', target: {ref: scopedInputNode.ref}, params: {text: scopedBase}, policy: 'default'});
    assert.equal(scopedAct.outcome, 'worked', JSON.stringify(scopedAct));
    const afterScope = await fixture();
    assert.equal(afterScope.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, scopedBase);
    console.log('PASS scoped look preserves refs and writes through the scoped observation');

    look = await fixture();
    const typed = await client.command('act', action(look, 'fixture_input', 'typeText', {text: ' appended'}));
    assert.equal(typed.outcome, 'worked', JSON.stringify(typed));
    const afterType = await fixture();
    assert.equal(afterType.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, scopedBase + ' appended');
    look = await fixture();
    const entered = await client.command('act', action(look, 'fixture_save', 'keypress', {keys: ['Enter']}));
    assert.equal(entered.evidence?.delivered, true, JSON.stringify(entered));
    const afterEnter = await fixture();
    assert.equal(afterEnter.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_result').value, `Saved: ${scopedBase} appended`);
    console.log('PASS typeText appends and verifies; keypress Enter invokes a target action');

    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'setText', {text: 'abcd'}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Left']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Left']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'typeText', {text: 'XY'}))).outcome, 'worked');
    const afterInsert = await fixture();
    assert.equal(afterInsert.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, 'abXYcd');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'setText', {text: 'abcd'}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['ShiftLeft']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'typeText', {text: 'Z'}))).outcome, 'worked');
    const afterReplace = await fixture();
    assert.equal(afterReplace.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, 'abcZ');
    console.log('PASS typeText inserts at cursor and replaces the selected range');

    look = await fixture();
    const dialogButton = look.parsedOutline.nodes.find(item => item.value === 'Open test dialog');
    assert(dialogButton?.wireRef, 'Fixture dialog button must exist');
    const opened = await client.command('act', {lookId: look.lookId, action: 'press', target: {ref: dialogButton.wireRef}, params: {}, policy: 'default'});
    assert.equal(opened.evidence?.delivered, true, JSON.stringify(opened));
    await delay(400);
    const dialogRoots = await backend.listRoots({bundleId: 'dev.picomputeruse'});
    const dialogRoot = dialogRoots.find(item => item.title === 'Test dialog') ?? dialogRoots.find(item => item.isFocused);
    assert(dialogRoot, 'Opening the fixture dialog must produce a successor root');
    const dialogLook = await backend.observe({target: {rootRef: dialogRoot.rootRef}, readText: 'never', includeImage: false});
    assert(dialogLook.parsedOutline.nodes.some(item => item.value === 'No external side effects.'), 'Fixture dialog marker missing');
    const back = await client.command('act', {
        lookId: dialogLook.lookId, action: 'keypress',
        target: {ref: dialogLook.parsedOutline.root.wireRef}, params: {keys: ['Back']}, policy: 'default',
    });
    assert.equal(back.evidence?.delivered, true, JSON.stringify(back));
    await delay(400);
    const restored = await fixture();
    assert(restored.parsedOutline.nodes.some(item => item.value === 'Pi Computer Use test page'));
    console.log('PASS keypress Back closes the dialog and preserves delivered evidence');

    look = await fixture();
    const longValue = 'L'.repeat(5000);
    const setLong = await client.command('act', action(look, 'fixture_input', 'setText', {text: longValue}));
    assert.equal(setLong.outcome, 'worked', JSON.stringify(setLong));
    look = await fixture();
    const longInput = look.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input');
    assert(longInput?.wireRef, 'Long input node must exist');
    const firstPage = await client.command('readText', {lookId: look.lookId, elementRef: longInput.wireRef, offset: 0, limit: 2000});
    assert.equal(firstPage.totalChars, 5000);
    assert.equal(firstPage.text.length, 2000);
    assert.equal(firstPage.hasMore, true);
    const secondPage = await client.command('readText', {lookId: look.lookId, elementRef: longInput.wireRef, offset: 2000, limit: 2000});
    assert.equal(secondPage.text, 'L'.repeat(2000));
    assert.equal(secondPage.hasMore, true);
    const thirdPage = await client.command('readText', {lookId: look.lookId, elementRef: longInput.wireRef, offset: 4000, limit: 2000});
    assert.equal(thirdPage.text, 'L'.repeat(1000));
    assert.equal(thirdPage.totalChars, 5000);
    assert.equal(thirdPage.hasMore, false);
    console.log('PASS long text read pages full node text');

    look = await fixture();
    const editValue = 'abcde';
    const setEdit = await client.command('act', action(look, 'fixture_input', 'setText', {text: editValue}));
    assert.equal(setEdit.outcome, 'worked', JSON.stringify(setEdit));
    look = await fixture();
    const backspace = await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Backspace']}));
    assert.equal(backspace.outcome, 'worked', JSON.stringify(backspace));
    const afterBackspace = await fixture();
    assert.equal(afterBackspace.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, 'abcd');
    console.log('PASS keypress Backspace deletes at the reported selection');

    look = await fixture();
    const cursorStart = await client.command('act', action(look, 'fixture_input', 'setText', {text: 'abcde'}));
    assert.equal(cursorStart.outcome, 'worked', JSON.stringify(cursorStart));
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Left']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Right']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Left']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Backspace']}))).outcome, 'worked');
    const afterCursor = await fixture();
    assert.equal(afterCursor.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, 'abce');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'setText', {text: 'abcde'}))).outcome, 'worked');
    look = await fixture();
    const shiftLeft = await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['ShiftLeft']}));
    assert.equal(shiftLeft.outcome, 'worked', JSON.stringify(shiftLeft));
    look = await fixture();
    const shiftCut = await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Cut']}));
    assert.equal(shiftCut.outcome, 'worked', JSON.stringify(shiftCut));
    const afterShift = await fixture();
    assert.equal(afterShift.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, 'abcd');
    console.log('PASS Left/Right cursor movement and ShiftLeft selection editing');

    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'setText', {text: 'abcde'}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Up']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Down']}))).outcome, 'worked');
    look = await fixture();
    const shiftUp = await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['ShiftUp']}));
    assert.equal(shiftUp.outcome, 'worked', JSON.stringify(shiftUp));
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Cut']}))).outcome, 'worked');
    const afterShiftUp = await fixture();
    assert.equal(afterShiftUp.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, '');
    console.log('PASS Up/Down cursor movement and ShiftUp selection');

    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'setText', {text: 'abcde'}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Left']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['LineStart']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['LineEnd']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['ShiftLineStart']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Cut']}))).outcome, 'worked');
    const afterLine = await fixture();
    assert.equal(afterLine.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, '');
    console.log('PASS LineStart/LineEnd and ShiftLineStart selection');

    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'setText', {text: 'hello brave world'}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Ctrl', 'Left']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Ctrl', 'Backspace']}))).outcome, 'worked');
    const afterWordBackspace = await fixture();
    assert.equal(afterWordBackspace.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, 'hello world');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'setText', {text: 'hello brave'}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['LineStart']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Ctrl', 'Right']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Ctrl', 'Delete']}))).outcome, 'worked');
    const afterWordDelete = await fixture();
    assert.equal(afterWordDelete.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, 'hello ');
    console.log('PASS Ctrl+Left/Right and Ctrl+Backspace/Delete word editing');

    look = await fixture();
    const clipValue = 'clip 123';
    const setClip = await client.command('act', action(look, 'fixture_input', 'setText', {text: clipValue}));
    assert.equal(setClip.outcome, 'worked', JSON.stringify(setClip));
    look = await fixture();
    const selectAll = await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['SelectAll']}));
    assert.equal(selectAll.outcome, 'worked', JSON.stringify(selectAll));
    look = await fixture();
    const cut = await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Cut']}));
    assert.equal(cut.outcome, 'worked', JSON.stringify(cut));
    const afterCut = await fixture();
    assert.equal(afterCut.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, '');
    look = await fixture();
    const paste = await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Paste']}));
    assert.equal(paste.outcome, 'worked', JSON.stringify(paste));
    const afterPaste = await fixture();
    assert.equal(afterPaste.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, clipValue);
    console.log('PASS keypress SelectAll, Cut, and Paste round-trip text');

    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'setText', {text: 'chord 9'}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Ctrl', 'A']}))).outcome, 'worked');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Ctrl', 'X']}))).outcome, 'worked');
    const afterChordCut = await fixture();
    assert.equal(afterChordCut.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, '');
    look = await fixture();
    assert.equal((await client.command('act', action(look, 'fixture_input', 'keypress', {keys: ['Cmd', 'V']}))).outcome, 'worked');
    const afterChordPaste = await fixture();
    assert.equal(afterChordPaste.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_input').value, 'chord 9');
    console.log('PASS Ctrl/Cmd chord aliases map to text clipboard actions');

    look = await fixture();
    const horizontal = look.parsedOutline.nodes.find(item => item.identifier === 'dev.picomputeruse:id/fixture_horizontal');
    assert(horizontal?.wireRef, 'Horizontal fixture scroll area must exist');
    const firstItemBefore = look.parsedOutline.nodes.find(item => item.value === 'Horizontal item 1');
    assert(firstItemBefore?.rect, 'Horizontal item 1 must be visible before scrolling');
    const scrolled = await client.command('act', {
        lookId: look.lookId, action: 'scroll', target: {ref: horizontal.wireRef},
        params: {scrollX: 500, scrollY: 0}, policy: 'default',
    });
    assert.equal(scrolled.evidence?.delivered, true, JSON.stringify(scrolled));
    await delay(250);
    look = await fixture();
    const firstItemAfter = look.parsedOutline.nodes.find(item => item.value === 'Horizontal item 1');
    assert(firstItemAfter?.rect, 'Horizontal item 1 must remain in the outline after scrolling');
    assert(firstItemAfter.rect.x < firstItemBefore.rect.x, `Expected horizontal movement: ${firstItemBefore.rect.x} -> ${firstItemAfter.rect.x}`);
    console.log('PASS horizontal semantic scroll moves the fixture strip');
    console.log('Android native guard live checks passed.');
} finally { await backend.shutdown(); }
