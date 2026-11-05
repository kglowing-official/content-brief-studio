import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  canDrop, dropBlock, imageSlots, isBlockList, newBlock, removeAt, slotScene, stepTimeline, tidyColumns,
} from '../web/js/doc.js';
import { isVideoSlot } from '../web/js/preview.js';
import { docToBlocks } from '../src/notion/convert.js';
import { collectTranslatable } from '../web/js/translatable.js';
import { lintDoc } from '../web/js/lint.js';

// 편집 창 [블록 추가] 탭 — 끌어 놓을 자리와 놓은 뒤 문서 모양(web/js/block-palette.js 가 쓰는 doc.js 함수들)

const P = (text) => ({ type: 'paragraph', id: `p-${text}`, text });
const step = (id, title) => ({
  type: 'step', id, title, hook: false, star: false, seconds: 4,
  image: { type: 'image', id: `${id}-img`, slot: 'step', label: '참고 GIF', ratio: 1.78 },
  action: ['손등에 바른다'], visual: [], subtitle: [], narration: [],
});

function sample() {
  return {
    version: 1,
    title: '시험 문서',
    meta: { brand: 'TEST' },
    nodes: [
      { type: 'heading', id: 'h', level: 2, text: '장면' },
      step('s1', '첫 스텝'),
      { type: 'callout', id: 'c', icon: '💡', color: 'gray_background', children: [P('박스 글')] },
      { type: 'grid', id: 'g', kind: 'do', perItem: true, items: [{ title: '하나', desc: '' }] },
      P('끝 글'),
    ],
  };
}

test('newBlock — 블록마다 기존 노드와 같은 모양', () => {
  const v = newBlock('video');
  assert.equal(v.type, 'image');
  assert.equal(v.slot, 'video');
  assert.ok(v.id && v.ratio < 1, '처음엔 가로 꽉 차게 모양(16:9)');
  const s = newBlock('step');
  assert.equal(s.type, 'step');
  assert.equal(s.image.slot, 'step');
  assert.deepEqual([s.action, s.visual, s.subtitle, s.narration], [[], [], [], []]);
  assert.equal(newBlock('h1').level, 1);
  assert.equal(newBlock('h3').level, 3);
  assert.equal(newBlock('h2').text, '');
  assert.equal(newBlock('text').type, 'paragraph');
  assert.equal(newBlock('divider').type, 'divider');
  assert.notEqual(newBlock('text').id, newBlock('text').id);
  assert.throws(() => newBlock('nope'));
});

test('isBlockList — 맨 위·박스 안·칸 안만, Do\'s 항목은 아니다', () => {
  const doc = sample();
  assert.ok(isBlockList(doc, ['nodes']));
  assert.ok(isBlockList(doc, ['nodes', 2, 'children']));
  assert.ok(!isBlockList(doc, ['nodes', 3, 'items']));
  assert.ok(!isBlockList(doc, ['nodes', 1, 'action']));
  const cols = dropBlock(doc, newBlock('text'), { path: ['nodes', 0], side: 'right' }).doc;
  assert.ok(isBlockList(cols, ['nodes', 0, 'columns', 1]));
});

test('가로 꽉 차게 — 맨 위·박스 안 그 자리에', () => {
  const doc = sample();
  const v = newBlock('video');
  const top = dropBlock(doc, v, { containerPath: ['nodes'], index: 1 });
  assert.deepEqual(top.path, ['nodes', 1]);
  assert.equal(top.doc.nodes[1].id, v.id);
  assert.equal(top.doc.nodes.length, doc.nodes.length + 1);
  assert.equal(doc.nodes.length, 5, '원본은 그대로(되돌리기 기록)');

  const inBox = dropBlock(doc, newBlock('h3'), { containerPath: ['nodes', 2, 'children'], index: 1 });
  assert.deepEqual(inBox.path, ['nodes', 2, 'children', 1]);
  assert.equal(inBox.doc.nodes[2].children[1].type, 'heading');

  // 끝을 넘는 번호는 맨 끝으로
  const end = dropBlock(doc, newBlock('divider'), { containerPath: ['nodes'], index: 99 });
  assert.deepEqual(end.path, ['nodes', 5]);
});

test('가로 절반 — 맨 위 블록 옆에 놓으면 둘이 칸 나누기가 된다', () => {
  const doc = sample();
  const v = newBlock('video');
  const right = dropBlock(doc, v, { path: ['nodes', 4], side: 'right' });
  const cols = right.doc.nodes[4];
  assert.equal(cols.type, 'columns');
  assert.equal(cols.columns.length, 2);
  assert.equal(cols.columns[0][0].id, 'p-끝 글');
  assert.equal(cols.columns[1][0].id, v.id);
  assert.deepEqual(right.path, ['nodes', 4, 'columns', 1, 0]);

  const left = dropBlock(doc, newBlock('text'), { path: ['nodes', 0], side: 'left' });
  assert.deepEqual(left.path, ['nodes', 0, 'columns', 0, 0]);
  assert.equal(left.doc.nodes[0].columns[1][0].id, 'h');

  // 칸 안에도 위·아래로 더 넣을 수 있다(그 칸 폭 그대로)
  const more = dropBlock(right.doc, newBlock('h2'), { containerPath: ['nodes', 4, 'columns', 1], index: 0 });
  assert.equal(more.doc.nodes[4].columns[1].length, 2);
});

test('놓을 수 없는 자리 — 스텝은 맨 위에만, 스텝·Do\'s·칸 나누기 옆에는 절반 금지', () => {
  const doc = sample();
  const s = newBlock('step');
  assert.ok(canDrop(doc, s, { containerPath: ['nodes'], index: 0 }));
  assert.ok(!canDrop(doc, s, { containerPath: ['nodes', 2, 'children'], index: 0 }), '박스 안');
  assert.ok(!canDrop(doc, s, { path: ['nodes', 0], side: 'left' }), '스텝은 절반으로 못 놓는다');
  const t = newBlock('text');
  assert.ok(!canDrop(doc, t, { path: ['nodes', 1], side: 'right' }), '스텝 옆');
  assert.ok(!canDrop(doc, t, { containerPath: ['nodes', 3, 'items'], index: 0 }), 'Do\'s 항목 사이');
  assert.ok(!canDrop(doc, t, { path: ['nodes', 2, 'children', 0], side: 'left' }), '박스 안 블록 옆은 아니다(맨 위만)');
  const cols = dropBlock(doc, t, { path: ['nodes', 0], side: 'right' }).doc;
  assert.ok(!canDrop(cols, newBlock('video'), { path: ['nodes', 0], side: 'left' }), '칸 나누기 옆');
  assert.ok(!canDrop(cols, s, { containerPath: ['nodes', 0, 'columns', 0], index: 0 }), '스텝은 칸 안에 못');
  assert.throws(() => dropBlock(doc, s, { containerPath: ['nodes', 2, 'children'], index: 0 }));
});

test('스텝 블록 — 번호·시간대가 저절로 맞고 참고 GIF 자리가 생긴다', () => {
  const doc = sample();
  const s = newBlock('step');
  const { doc: next } = dropBlock(doc, s, { containerPath: ['nodes'], index: 1 });
  const tl = stepTimeline(next);
  assert.equal(tl.steps.get(s.id).index, 1);
  assert.equal(tl.steps.get('s1').index, 2, '뒤 스텝 번호가 밀린다');
  assert.equal(tl.steps.get('s1').start, s.seconds);
  assert.ok(imageSlots(next).some((x) => x.node.id === s.image.id));
  assert.ok(isVideoSlot(next, s.image));
});

test('영상 블록 회색 네모 — 가로 꽉 차게면 16:9, 칸 안(가로 절반)이면 스텝 GIF 처럼 세로', () => {
  const doc = sample();
  const wide = dropBlock(doc, newBlock('video'), { containerPath: ['nodes'], index: 0 });
  assert.equal(wide.doc.nodes[0].ratio, 0.5625, '760px 폭에 세로 비율이면 키가 1350px 이 된다');
  const inBox = dropBlock(doc, newBlock('video'), { containerPath: ['nodes', 2, 'children'], index: 0 });
  assert.equal(inBox.doc.nodes[2].children[0].ratio, 0.5625);
  const half = dropBlock(doc, newBlock('video'), { path: ['nodes', 4], side: 'left' });
  assert.equal(half.doc.nodes[4].columns[0][0].ratio, 1.78);
  const cols = dropBlock(doc, newBlock('text'), { path: ['nodes', 4], side: 'right' }).doc;
  const inCol = dropBlock(cols, newBlock('video'), { containerPath: ['nodes', 4, 'columns', 1], index: 1 });
  assert.equal(inCol.doc.nodes[4].columns[1][1].ratio, 1.78);
  // 다른 블록은 그대로
  const step = newBlock('step');
  assert.equal(dropBlock(doc, step, { containerPath: ['nodes'], index: 0 }).doc.nodes[0].image.ratio, step.image.ratio);
});

test('영상 블록 — 영상·GIF 상자로 열리고, 옆 칸 글이 장면이 된다', () => {
  const doc = sample();
  const v = newBlock('video');
  assert.ok(isVideoSlot(doc, v), '새로 생성한 문서에서도 영상 상자');
  assert.ok(!isVideoSlot(doc, { slot: 'product' }));
  assert.ok(!isVideoSlot(doc, { slot: 'do' }), '새 문서의 Do\'s 사진은 예전처럼 사진만');
  const { doc: next, path } = dropBlock(doc, v, { path: ['nodes', 4], side: 'left' });
  const scene = slotScene(next, path);
  assert.equal(scene.kind, 'text');
  assert.deepEqual(scene.lines, ['끝 글']);
});

test('tidyColumns — 절반 블록 하나를 지우면 남은 쪽이 가로 꽉 차게', () => {
  const doc = sample();
  const v = newBlock('video');
  const { doc: cols } = dropBlock(doc, v, { path: ['nodes', 4], side: 'right' });
  const gone = tidyColumns(removeAt(cols, ['nodes', 4, 'columns', 1, 0]));
  assert.equal(gone.nodes[4].type, 'paragraph');
  assert.equal(gone.nodes[4].id, 'p-끝 글');
  assert.equal(gone.nodes.length, 5);
  // 둘 다 지우면 칸 나누기째 없어진다
  const both = tidyColumns(removeAt(removeAt(cols, ['nodes', 4, 'columns', 1, 0]), ['nodes', 4, 'columns', 0, 0]));
  assert.equal(both.nodes.length, 4);
  // 칸이 셋인데 하나가 비면 둘로(비율도 같이)
  const three = {
    nodes: [{
      type: 'columns', id: 'k', ratios: [1, 2, 3], columns: [[P('a')], [], [P('c')]],
    }],
  };
  const t = tidyColumns(three);
  assert.deepEqual(t.nodes[0].columns.map((c) => c[0].text), ['a', 'c']);
  assert.deepEqual(t.nodes[0].ratios, [1, 3]);
  // 바꿀 것이 없으면 같은 문서
  assert.equal(tidyColumns(doc), doc);
});

test('노션 게시·옮기기·검사 — 새 블록이 그대로 지나간다', () => {
  let doc = sample();
  const v = newBlock('video');
  doc = dropBlock(doc, v, { path: ['nodes', 4], side: 'right' }).doc;
  doc = dropBlock(doc, newBlock('h1'), { containerPath: ['nodes'], index: 0 }).doc; // 빈 제목
  doc = dropBlock(doc, newBlock('text'), { containerPath: ['nodes'], index: 0 }).doc; // 빈 글
  doc = dropBlock(doc, newBlock('divider'), { containerPath: ['nodes'], index: 0 }).doc;
  const uploads = new Map(imageSlots(doc).map((s) => [s.node.id, `up-${s.node.id}`]));
  const blocks = docToBlocks(doc, uploads);
  assert.equal(blocks[0].type, 'divider');
  assert.equal(blocks[1].type, 'paragraph');
  assert.deepEqual(blocks[1].paragraph.rich_text, []);
  assert.equal(blocks[2].type, 'heading_1');
  const list = blocks.filter((b) => b.type === 'column_list').at(-1); // 앞의 것은 스텝(제목 + 칸 나누기)
  assert.equal(list.column_list.children.length, 2);
  assert.equal(list.column_list.children[0].column.children[0].type, 'paragraph');
  assert.equal(list.column_list.children[1].column.children[0].type, 'image');
  assert.equal(list.column_list.children[1].column.children[0].image.file_upload.id, `up-${v.id}`);
  // 빈 글은 옮길 것이 없다
  assert.ok(!collectTranslatable(doc).some((it) => !String(it.text).trim()));
  assert.doesNotThrow(() => lintDoc(doc));
});
