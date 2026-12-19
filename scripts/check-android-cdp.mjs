#!/usr/bin/env node
// Opt-in Termux Chromium CDP acceptance. Uses one local HTTP fixture only.
import assert from 'node:assert/strict';
import http from 'node:http';

if (process.env.PI_CU_ANDROID_CDP !== '1') {
    console.log('SKIP Android CDP checks (PI_CU_ANDROID_CDP=1, Termux Chromium required).');
    process.exit(0);
}
assert.equal(process.platform, 'android', 'Run on Termux/Android with chromium-browser installed.');
const stubReady = process.env.PI_CU_ANDROID_CDP_STUB_READY === '1';
if (stubReady) {
    const { currentPlatformBackend } = await import('../src/platform/index.ts');
    Object.assign(currentPlatformBackend, {
        async ensureReady(_ctx, state) { return { ...state, lastPermissionCheckAt: Date.now() }; },
    });
}
const { default: register } = await import('../extensions/computer-use.ts');
const { shutdownComputerUseSession } = await import('../src/bridge.ts');
const tools = new Map();
register({ registerTool: tool => tools.set(tool.name, tool), registerCommand() {}, on() {} });
const ctx = { cwd: process.cwd(), hasUI: false };
const call = async (name, params) => {
    const result = await tools.get(name).execute(`android-cdp-${name}`, params, undefined, undefined, ctx);
    assert(!result.isError, `${name} returned an error: ${result.content?.[0]?.text ?? ''}`);
    return result;
};
const server = http.createServer((req, res) => {
    const html = req.url === '/next'
        ? '<!doctype html><title>CDP Next</title><h1 id="next">Second page</h1>'
        : '<!doctype html><title>CDP Fixture</title><h1>Local fixture</h1><input id="name" value="hello"><button id="go">Go</button><div id="out">none</div><a href="/next">next</a>';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/`;
try {
    const launched = await call('launch_browser', { url: base });
    assert.equal(launched.details.kind, 'browser_page');
    assert.match(launched.content[0].text, /CDP Fixture/);
    console.log('PASS launch_browser headless Termux Chromium + browser_page state');

    const evaluated = await call('evaluate_browser', {
        stateId: launched.details.stateId,
        expression: "document.title + '|' + document.querySelector('#name').value",
    });
    const evaluationText = evaluated.content.filter(part => part.type === 'text').at(-1).text;
    assert.match(evaluationText, /Evaluation value: "CDP Fixture\|hello"/);
    console.log('PASS evaluate_browser returns evaluated page value');

    const navigated = await call('navigate_browser', { stateId: evaluated.details.stateId, url: `${base}next` });
    assert.match(navigated.content[0].text, /CDP Next/);
    const evaluatedNext = await call('evaluate_browser', {
        stateId: navigated.details.stateId,
        expression: "document.title + '|' + document.querySelector('#next').textContent",
    });
    const nextText = evaluatedNext.content.filter(part => part.type === 'text').at(-1).text;
    assert.match(nextText, /Evaluation value: "CDP Next\|Second page"/);
    console.log('PASS navigate_browser + second page evaluation');
    console.log('Android Termux CDP checks passed.');
} finally {
    server.close();
    await shutdownComputerUseSession();
}
