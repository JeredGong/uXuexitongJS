import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const testDir = dirname(fileURLToPath(import.meta.url));
const scriptPath = resolve(testDir, '../src/main_script/script.js');
const scriptSource = readFileSync(scriptPath, 'utf8');

function extractFunction(startMarker, endMarker) {
    const start = scriptSource.indexOf(startMarker);
    const end = scriptSource.indexOf(endMarker, start);
    assert.notEqual(start, -1, `missing function marker: ${startMarker}`);
    assert.notEqual(end, -1, `missing function marker: ${endMarker}`);
    return scriptSource.slice(start, end).trim();
}

const nodeTypeSource = extractFunction('function nodeType(node)', '\nfunction nextCourse()');
const continueSource = extractFunction(
    'function continueToNextChapter()',
    '\nfunction findOuterDoc()',
);
const tryStartVideoSource = extractFunction(
    'async function tryStartVideo(',
    '\nfunction autoPlayVideo(',
);

function makeSpan({ onclick = null, onclickAttribute = null, title = '', onClick = () => {} } = {}) {
    return {
        onclick,
        title,
        getAttribute(name) {
            return name === 'onclick' ? onclickAttribute : null;
        },
        click: onClick,
    };
}

function makeNode({ span = null, titleSpan = null, pending = false } = {}) {
    return {
        querySelector(selector) {
            if (selector === '.course-name') return span;
            if (selector === '.course-title') return titleSpan;
            if (selector === '.orangeNew') return pending ? {} : null;
            return null;
        },
    };
}

function createNodeTypeContext(extra = {}) {
    const context = vm.createContext({
        console: { log() {}, warn() {}, error() {} },
        ...extra,
    });
    vm.runInContext(
        `const COURSE_TREE_NODE_INTERACT_FEATURE_CLASS = '.course-name';\n` +
            `const COURSE_TREE_NODE_TITLE_FEATURE_CLASS = '.course-title';\n${nodeTypeSource}`,
        context,
    );
    return context;
}

test('nodeType handles null, title, blocked, pending, and finished nodes', () => {
    const context = createNodeTypeContext();

    assert.equal(context.nodeType(null), 'Unknown');
    assert.equal(context.nodeType(makeNode({ titleSpan: { title: 'group' } })), 'Title');
    assert.equal(context.nodeType(makeNode({ span: makeSpan() })), 'Block');
    assert.equal(
        context.nodeType(
            makeNode({
                span: makeSpan({ onclickAttribute: "getTeacherAjax('course')" }),
                pending: true,
            }),
        ),
        'Pending',
    );
    assert.equal(
        context.nodeType(
            makeNode({ span: makeSpan({ onclickAttribute: "getTeacherAjax('course')" }) }),
        ),
        'Finished',
    );
    assert.equal(
        context.nodeType(makeNode({ span: makeSpan({ onclick() {} }), pending: true })),
        'Pending',
    );
});

function createChapterContext(sequence, currentTitle) {
    const confirmations = [];
    const context = vm.createContext({
        DEFAULT_SLEEP_TIME: 0,
        allTaskDown: false,
        nextCooldown: false,
        nextLock: false,
        console: { log() {}, warn() {}, error() {} },
        confirm(message) {
            confirmations.push(message);
        },
        document: {
            getElementById(id) {
                return id === 'prevNextFocusNext' ? { style: { display: 'block' } } : null;
            },
        },
        findCourseTree() {},
        initializeTreeIndex() {
            return currentTitle;
        },
        nextCourse() {
            return sequence.shift() ?? null;
        },
        setTimeout() {},
        timeSleep() {
            return Promise.resolve();
        },
    });
    vm.runInContext(
        `const COURSE_TREE_NODE_INTERACT_FEATURE_CLASS = '.course-name';\n` +
            `const COURSE_TREE_NODE_TITLE_FEATURE_CLASS = '.course-title';\n` +
            `const COURSE_TREE_NODE_CURRENT_FEATURE_CLASS = 'active';\n` +
            `const NEXTBTN_ID = 'prevNextFocusNext';\n${nodeTypeSource}\n${continueSource}`,
        context,
    );
    return { confirmations, context };
}

test('chapter switching exits cleanly when the current pending node is last', () => {
    const current = makeNode({
        span: makeSpan({ onclickAttribute: 'getTeacherAjax()', title: 'current' }),
        pending: true,
    });
    const { confirmations, context } = createChapterContext([current], 'current');

    assert.doesNotThrow(() => context.continueToNextChapter());
    assert.equal(context.nextLock, false);
    assert.equal(context.allTaskDown, true);
    assert.equal(confirmations.length, 1);
});

test('chapter switching skips non-pending nodes and clicks the next pending chapter', async () => {
    let clickCount = 0;
    const current = makeNode({
        span: makeSpan({ onclickAttribute: 'getTeacherAjax()', title: 'current' }),
        pending: true,
    });
    const title = makeNode({ titleSpan: { title: 'group' } });
    const finished = makeNode({
        span: makeSpan({ onclickAttribute: 'getTeacherAjax()', title: 'finished' }),
    });
    const blocked = makeNode({ span: makeSpan({ title: 'blocked' }) });
    const next = makeNode({
        span: makeSpan({
            onclickAttribute: 'getTeacherAjax()',
            title: 'next',
            onClick() {
                clickCount += 1;
            },
        }),
        pending: true,
    });
    const { confirmations, context } = createChapterContext(
        [current, title, finished, blocked, next],
        'current',
    );

    context.continueToNextChapter();
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(clickCount, 1);
    assert.equal(confirmations.length, 0);
    assert.equal(context.nextLock, false);
});

function createVideoContext(speedEnabled) {
    const calls = { force: 0, menu: 0, mute: 0 };
    const context = vm.createContext({
        DEFAULT_SLEEP_TIME: 0,
        DEFAULT_SPEED: 2,
        DEFAULT_SPEED_OPTION: speedEnabled,
        VIDEO_HAS_LAUNCHED_FEATURE_CLASS: 'started',
        console: { log() {}, warn() {}, error() {} },
        forcePlaybackRate() {
            calls.force += 1;
        },
        muteVideo() {
            calls.mute += 1;
        },
        selectMenuItem() {
            calls.menu += 1;
        },
        timeSleep() {
            return Promise.resolve();
        },
    });
    vm.runInContext(tryStartVideoSource, context);
    return { calls, context };
}

test('disabled speed mode leaves playback rate and speed menu untouched', async () => {
    const { calls, context } = createVideoContext(false);
    const videoDiv = { classList: { contains: () => true } };

    await context.tryStartVideo(videoDiv, null, [], {});

    assert.deepEqual(calls, { force: 0, menu: 0, mute: 1 });
});
