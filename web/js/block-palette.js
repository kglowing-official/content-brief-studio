import { canDrop, newBlock } from './doc.js';

/**
 * 편집 창(+ 여기에 추가)의 [블록 추가] 탭 — 블록을 골라 문서의 원하는 자리에 끌어다 놓는다.
 *
 * - 끄는 동안 창은 흐려지고(마우스가 그 밑의 문서에 닿는다) 놓을 자리가 파란 선(가로 꽉 차게)이나
 *   파란 반쪽 상자(가로 절반)로 보인다. 화면 위·아래 끝으로 가면 문서가 저절로 내려간다.
 * - 맨 위 블록의 양쪽 끝(폭의 20%) 위에서 놓으면 그 블록 옆에 가로 절반 — 둘이 칸 나누기가 된다.
 *   그 밖에는 마우스 밑 블록의 위·아래(박스 안·칸 안이면 그 안에). 블록 밖(여백·문서 아래)이면 맨 위 단계에서 세로 위치로.
 * - 놓을 수 있는지는 doc.js canDrop 한 곳이 정한다(스텝은 맨 위에만, 스텝·Do's·칸 나누기 옆에는 절반으로 못 놓음).
 * - 끌지 않고 누르기만 하면(키보드 Enter 포함) 창을 연 그 자리에 넣는다.
 *
 * 끌기는 HTML 끌어 놓기 대신 포인터 이벤트로 한다 — 끄는 모양(작은 카드)·자리 표시·저절로 내려가기를 직접 그린다.
 */

export const BLOCKS = [
  { kind: 'video', name: '영상', note: '영상·GIF 자리' },
  { kind: 'step', name: 'Step', note: 'GIF + 스텝 칸' },
  { kind: 'h1', name: '제목 1', note: '큰 제목' },
  { kind: 'h2', name: '제목 2', note: '중간 제목' },
  { kind: 'h3', name: '제목 3', note: '작은 제목' },
  { kind: 'text', name: '텍스트', note: '글 한 단락' },
  { kind: 'divider', name: '구분선', note: '가로줄' },
];

/** 블록 모양 미리보기(카드 위쪽) — 노션 문서에 놓였을 때 모양을 줄여서. */
function thumb(kind) {
  const t = document.createElement('span');
  t.className = `block-thumb bt-${kind}`;
  const part = (cls, text = '') => {
    const s = document.createElement('span');
    s.className = cls;
    if (text) s.textContent = text;
    return s;
  };
  if (kind === 'video') t.append(part('bt-gray', '▶'));
  else if (kind === 'step') {
    const lines = part('bt-lines');
    lines.append(part('bt-title'), part('bt-line'), part('bt-line bt-short'));
    t.append(part('bt-gray'), lines);
  } else if (kind === 'h1' || kind === 'h2' || kind === 'h3') t.append(part(`bt-h bt-${kind}`, `제목 ${kind[1]}`));
  else if (kind === 'text') {
    const lines = part('bt-lines');
    lines.append(part('bt-line'), part('bt-line'), part('bt-line bt-short'));
    t.append(lines);
  } else if (kind === 'divider') t.append(part('bt-rule'));
  return t;
}

const SIDE = 0.2; // 맨 위 블록 폭의 양쪽 이만큼 위에서 놓으면 가로 절반
const EDGE = 56; // 화면 위·아래 끝 이 안으로 오면 저절로 내려간다(px)
const MOVE_MIN = 5; // 이만큼 움직여야 끌기로 본다(그 전에 떼면 누르기)

/**
 * @param {{ grid: HTMLElement, pop: HTMLElement, root: HTMLElement, getDoc: () => object,
 *   canStart: () => boolean, onPick: (node:object) => void, onDrop: (node:object, target:object) => void }} o
 *   onPick = 누르기만 했다(창을 연 자리에), onDrop = 끌어서 놓았다(target 은 doc.js canDrop 의 모양).
 */
export function createBlockPalette({ grid, pop, root, getDoc, canStart, onPick, onDrop }) {
  grid.replaceChildren(...BLOCKS.map((b) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'block-card';
    card.dataset.kind = b.kind;
    card.title = `${b.name} — 끌어서 원하는 자리에 놓기 · 누르면 이 자리에 넣기`;
    const name = document.createElement('span');
    name.className = 'block-name';
    name.textContent = b.name;
    const note = document.createElement('span');
    note.className = 'block-note';
    note.textContent = b.note;
    card.append(thumb(b.kind), name, note);
    return card;
  }));

  const line = document.createElement('div');
  line.className = 'drop-line hidden';
  const half = document.createElement('div');
  half.className = 'drop-half hidden';
  half.textContent = '가로 절반';
  const ghost = document.createElement('div');
  ghost.className = 'block-ghost hidden';
  document.body.append(line, half, ghost);

  /** @type {null | { kind:string, node:object, card:HTMLElement, pointerId:number, x0:number, y0:number, x:number, y:number, on:boolean, target:object|null }} */
  let drag = null;
  let raf = 0;

  /** 마우스 밑 블록(안쪽 → 바깥쪽 차례) — data-block 이 단 경로 */
  function blockChain(hit) {
    const chain = [];
    for (let e = hit?.closest?.('[data-block]'); e && root.contains(e); e = e.parentElement?.closest('[data-block]')) chain.push(e);
    return chain;
  }

  /** 마우스 자리(x, y) → 놓을 자리. 못 놓으면 null. el·edge 는 자리 표시를 그릴 기준. */
  function targetAt(x, y, node) {
    const doc = getDoc();
    if (!doc) return null;
    // 흐려진 창·끄는 카드·자리 표시는 건너뛰고 그 밑의 문서를 본다
    const hit = document.elementsFromPoint(x, y).find((e) => !pop.contains(e) && !ghost.contains(e) && e !== line && e !== half);
    if (hit && root.contains(hit)) {
      const gapEl = hit.closest('.n-gap');
      if (gapEl) {
        const t = { containerPath: JSON.parse(gapEl.dataset.gap), index: Number(gapEl.dataset.index) };
        if (canDrop(doc, node, t)) return { ...t, el: gapEl, edge: 'gap' };
      }
      const chain = blockChain(hit);
      if (chain.length) {
        const top = chain[chain.length - 1];
        const r = top.getBoundingClientRect();
        const side = x < r.left + r.width * SIDE ? 'left' : x > r.right - r.width * SIDE ? 'right' : null;
        const sideTarget = side && { path: JSON.parse(top.dataset.block), side };
        if (sideTarget && canDrop(doc, node, sideTarget)) return { ...sideTarget, el: top };
        for (const e of chain) {
          const p = JSON.parse(e.dataset.block);
          const br = e.getBoundingClientRect();
          const after = y > br.top + br.height / 2;
          const t = { containerPath: p.slice(0, -1), index: Number(p[p.length - 1]) + (after ? 1 : 0) };
          if (canDrop(doc, node, t)) return { ...t, el: e, edge: after ? 'after' : 'before' };
        }
      }
    }
    // 블록 밖 — 미리보기 폭 안이면 맨 위 단계에서 세로 위치로(제목 줄 위면 맨 앞, 문서 아래면 맨 끝)
    const card = root.closest('.doc-card') ?? root;
    const cr = card.getBoundingClientRect();
    if (x < cr.left || x > cr.right) return null;
    const tops = [...root.children].filter((e) => e.dataset.block);
    let k = tops.findIndex((e) => {
      const r = e.getBoundingClientRect();
      return y < r.top + r.height / 2;
    });
    if (k < 0) k = tops.length;
    const index = k < tops.length ? Number(JSON.parse(tops[k].dataset.block)[1]) : (doc.nodes ?? []).length;
    const t = { containerPath: ['nodes'], index };
    if (!canDrop(doc, node, t)) return null;
    if (k < tops.length) return { ...t, el: tops[k], edge: 'before' };
    return tops.length ? { ...t, el: tops[tops.length - 1], edge: 'after' } : { ...t, el: root, edge: 'top' };
  }

  function paintTarget(t) {
    line.classList.toggle('hidden', !t || !!t.side);
    half.classList.toggle('hidden', !t?.side);
    if (!t) return;
    const r = t.el.getBoundingClientRect();
    if (t.side) {
      const w = r.width / 2;
      Object.assign(half.style, {
        left: `${t.side === 'left' ? r.left : r.left + w}px`, top: `${r.top}px`, width: `${w}px`, height: `${Math.max(28, r.height)}px`,
      });
      return;
    }
    const y = t.edge === 'gap' ? r.top + r.height / 2 : t.edge === 'after' ? r.bottom + 2 : t.edge === 'top' ? r.top + 2 : r.top - 2;
    Object.assign(line.style, { left: `${r.left}px`, top: `${y - 2}px`, width: `${r.width}px` });
  }

  function move() {
    if (!drag?.on) return;
    // 끄는 카드는 마우스 오른쪽 아래 — 화면 끝에 닿으면 반대쪽으로(잘려 보이지 않게)
    const gx = drag.x + 14 + ghost.offsetWidth > window.innerWidth ? drag.x - 14 - ghost.offsetWidth : drag.x + 14;
    const gy = drag.y + 12 + ghost.offsetHeight > window.innerHeight ? drag.y - 12 - ghost.offsetHeight : drag.y + 12;
    ghost.style.transform = `translate(${gx}px, ${gy}px)`;
    drag.target = targetAt(drag.x, drag.y, drag.node);
    paintTarget(drag.target);
  }

  // 화면 위·아래 끝에 대고 있으면 문서를 내린다(맨 아래 스텝 뒤에도 놓을 수 있게)
  function tick() {
    raf = 0;
    if (!drag?.on) return;
    const vh = window.innerHeight;
    const dy = drag.y < EDGE ? -Math.ceil((EDGE - drag.y) / 3) : drag.y > vh - EDGE ? Math.ceil((drag.y - (vh - EDGE)) / 3) : 0;
    if (dy) {
      window.scrollBy(0, dy);
      move();
    }
    raf = requestAnimationFrame(tick);
  }

  function begin() {
    drag.on = true;
    const b = BLOCKS.find((x) => x.kind === drag.kind);
    ghost.replaceChildren(thumb(drag.kind), Object.assign(document.createElement('span'), { className: 'block-name', textContent: b?.name ?? '' }));
    ghost.classList.remove('hidden');
    pop.classList.add('is-dragging');
    root.classList.add('is-dropping');
    document.body.classList.add('is-block-dragging');
    window.addEventListener('scroll', move, { passive: true });
    window.addEventListener('keydown', onKey, true);
    raf = requestAnimationFrame(tick);
  }

  function end() {
    if (drag?.card?.hasPointerCapture?.(drag.pointerId)) drag.card.releasePointerCapture(drag.pointerId);
    drag = null;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    line.classList.add('hidden');
    half.classList.add('hidden');
    ghost.classList.add('hidden');
    pop.classList.remove('is-dragging');
    root.classList.remove('is-dropping');
    document.body.classList.remove('is-block-dragging');
    window.removeEventListener('scroll', move);
    window.removeEventListener('keydown', onKey, true);
  }

  function onKey(e) {
    if (e.key !== 'Escape' || !drag) return;
    e.preventDefault();
    e.stopPropagation(); // 창까지 닫히지 않게 — 끌기만 그만둔다
    end();
  }

  grid.addEventListener('pointerdown', (e) => {
    const card = e.target.closest('.block-card');
    if (!card || e.button !== 0 || drag || !canStart()) return;
    e.preventDefault(); // 글자 선택·브라우저 끌기를 막는다
    card.setPointerCapture(e.pointerId);
    drag = {
      kind: card.dataset.kind, node: newBlock(card.dataset.kind), card, pointerId: e.pointerId,
      x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, on: false, target: null,
    };
  });
  grid.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (!drag.on && Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < MOVE_MIN) return;
    if (!drag.on) begin();
    move();
  });
  grid.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    end();
    if (!d.on) { onPick(d.node); return; }
    // 놓은 순간 자리를 다시 본다(끄는 사이 문서가 다시 그려졌을 수 있다)
    const t = targetAt(e.clientX, e.clientY, d.node);
    if (t) onDrop(d.node, { containerPath: t.containerPath, index: t.index, path: t.path, side: t.side });
  });
  grid.addEventListener('pointercancel', () => { if (drag) end(); });
  grid.addEventListener('lostpointercapture', () => { if (drag?.on) end(); });
  // 키보드(Enter·Space)로 누르면 창을 연 자리에. 마우스로 누른 것은 pointerup 이 이미 처리했다(detail > 0).
  grid.addEventListener('click', (e) => {
    const card = e.target.closest('.block-card');
    if (!card || e.detail !== 0 || !canStart()) return;
    onPick(newBlock(card.dataset.kind));
  });

  return { cancel: () => { if (drag) end(); }, isDragging: () => !!drag?.on };
}
