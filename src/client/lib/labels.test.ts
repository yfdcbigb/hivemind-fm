import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  type DialLabel,
  type LabelInput,
  type LabelPlacement,
  LANES_ABOVE,
  LANES_BELOW,
  MARKER_STYLE,
  countConflicts,
  dialLabels,
  labelWidth,
  lanesUsed,
  layoutLabels,
  pillText,
} from './labels.ts';
import { DIAL_PAD, DIAL_W, xOf } from './dial.ts';

const OPTS = { min: 0, max: DIAL_W, lanes: 3, gap: 3, margin: 3 };
const W = (text: string) => labelWidth(text, 10.5);

const reveal = (take: number, call: number, t: number): LabelInput[] => [
  { id: 'crowd', x: xOf(t), width: W('CROWD 102.2') },
  { id: 'call', x: xOf(call), width: W('YOUR CALL 101.0') },
  { id: 'take', x: xOf(take), width: W('YOUR TAKE 101.4') },
];

const byId = (placed: LabelPlacement[], id: string): LabelPlacement => {
  const p = placed.find((q) => q.id === id);
  assert.ok(p, `missing ${id}`);
  return p;
};

const assertInBounds = (placed: LabelPlacement[]) => {
  for (const p of placed) {
    assert.ok(p.left >= OPTS.min - 1e-9, `${p.id} left ${p.left}`);
    assert.ok(p.right <= OPTS.max + 1e-9, `${p.id} right ${p.right}`);
  }
};

describe('labelWidth', () => {
  test('grows with text length and font size', () => {
    assert.ok(labelWidth('YOUR CALL 101.0', 10.5) > labelWidth('CROWD 102.2', 10.5));
    assert.ok(labelWidth('CROWD', 12) > labelWidth('CROWD', 10));
    assert.equal(labelWidth('', 10, 4), 8);
  });
});

describe('layoutLabels', () => {
  test('far-apart markers share the top lane, centred', () => {
    const placed = layoutLabels(reveal(0, 200, 100).slice(1), OPTS);
    assert.equal(countConflicts(placed, OPTS.margin), 0);
    assert.deepEqual(
      placed.map((p) => [p.lane, p.anchor]),
      [
        [0, 'middle'],
        [0, 'middle'],
      ]
    );
    assertInBounds(placed);
  });

  test('YOU and CROWD close together no longer overlap (the M1 bug)', () => {
    // take 101.4 vs T 102.2: 8 grid units apart, ~11 SVG units.
    const placed = layoutLabels(
      [
        { id: 'crowd', x: xOf(142), width: W('CROWD 102.2') },
        { id: 'take', x: xOf(134), width: W('YOUR TAKE 101.4') },
      ],
      OPTS
    );
    assert.equal(countConflicts(placed, OPTS.margin), 0);
    const crowd = byId(placed, 'crowd');
    const take = byId(placed, 'take');
    const sameLane = crowd.lane === take.lane;
    assert.ok(!sameLane || crowd.right <= take.left || take.right <= crowd.left);
    assertInBounds(placed);
  });

  test('identical positions for all three markers still resolve', () => {
    const placed = layoutLabels(reveal(130, 130, 130), OPTS);
    assert.equal(countConflicts(placed, OPTS.margin), 0);
    assert.ok(lanesUsed(placed) <= 3);
    assertInBounds(placed);
  });

  test('typical good round: call and T close, take far → 2 lanes at most', () => {
    const placed = layoutLabels(reveal(40, 138, 142), OPTS);
    assert.equal(countConflicts(placed, OPTS.margin), 0);
    assert.ok(lanesUsed(placed) <= 2);
  });

  test('labels at the band ends are clamped inside the dial', () => {
    for (const p of [0, 200]) {
      const placed = layoutLabels(reveal(p, p, p), OPTS);
      assertInBounds(placed);
      assert.equal(countConflicts(placed, OPTS.margin), 0);
    }
    const one = layoutLabels([{ id: 'take', x: xOf(0), width: W('YOUR TAKE 88.0') }], OPTS);
    assert.equal(byId(one, 'take').left, 0);
    assert.ok(xOf(0) === DIAL_PAD);
  });

  test('a label flips sides to dodge an unlabelled needle', () => {
    // Call needle (no label, full height) just right of the take pin.
    const right = layoutLabels(
      [
        { id: 'take', x: xOf(100), width: W('YOUR TAKE 98.0') },
        { id: 'call', x: xOf(106), width: null },
      ],
      OPTS
    );
    assert.equal(byId(right, 'take').anchor, 'end');
    assert.equal(byId(right, 'call').lane, -1);
    assert.equal(countConflicts(right, OPTS.margin), 0);

    const left = layoutLabels(
      [
        { id: 'take', x: xOf(100), width: W('YOUR TAKE 98.0') },
        { id: 'call', x: xOf(94), width: null },
      ],
      OPTS
    );
    assert.equal(byId(left, 'take').anchor, 'start');
    assert.equal(countConflicts(left, OPTS.margin), 0);
  });

  test('needle far away → label stays centred', () => {
    const placed = layoutLabels(
      [
        { id: 'take', x: xOf(100), width: W('YOUR TAKE 98.0') },
        { id: 'call', x: xOf(180), width: null },
      ],
      OPTS
    );
    assert.deepEqual([byId(placed, 'take').lane, byId(placed, 'take').anchor], [0, 'middle']);
  });

  test('deterministic and order-preserving', () => {
    const input = reveal(120, 125, 130);
    const a = layoutLabels(input, OPTS);
    const b = layoutLabels(input, OPTS);
    assert.deepEqual(a, b);
    assert.deepEqual(
      a.map((p) => p.id),
      ['crowd', 'call', 'take']
    );
  });

  test('lanesUsed', () => {
    assert.equal(lanesUsed([]), 0);
    assert.equal(lanesUsed(layoutLabels([{ id: 'c', x: 10, width: null }], OPTS)), 0);
    assert.equal(lanesUsed(layoutLabels(reveal(0, 200, 100).slice(1), OPTS)), 1);
    assert.equal(lanesUsed(layoutLabels([{ id: 'c', x: 10, width: null, poleLane: 1 }], OPTS)), 0);
  });
});

describe('dialLabels (the three dial markers)', () => {
  const region = (ls: DialLabel[], r: 'above' | 'below') => ls.filter((l) => l.region === r);

  test('static mode has no labels', () => {
    assert.deepEqual(dialLabels('static', 100, 100, 142), []);
  });

  test('V3-B #5: step 1 (take) shows only the blue YOU pill, no red marker', () => {
    const ls = dialLabels('take', 120, 60, null);
    assert.deepEqual(ls.map((l) => [l.kind, l.region, l.text]), [['take', 'above', 'YOU 100.0']]);
  });

  test('V3-B #5: YOU and GUESS differ in label, colour, head shape, pill shape and line pattern', () => {
    const you = MARKER_STYLE.take;
    const guess = MARKER_STYLE.call;
    assert.notEqual(you.color, guess.color);
    assert.equal(you.shape, 'round');
    assert.equal(guess.shape, 'diamond');
    assert.notEqual(you.pillRx, guess.pillRx);
    assert.notEqual(you.dashed, guess.dashed);
    const youText = pillText('take', 100);
    const guessText = pillText('call', 100);
    assert.ok(youText.startsWith('YOU '));
    assert.ok(guessText.startsWith('GUESS '));
    // The guess label must not contain "YOU" (it read like the opinion marker).
    assert.ok(!guessText.includes('YOU'));
  });

  test('plain copy: CROWD 102.2 above, GUESS 101.0 / YOU 101.4 below', () => {
    const ls = dialLabels('reveal', 134, 130, 142);
    assert.deepEqual(
      region(ls, 'above').map((l) => l.text),
      ['CROWD 102.2']
    );
    assert.deepEqual(
      region(ls, 'below').map((l) => l.text),
      ['GUESS 101.0', 'YOU 101.4']
    );
  });

  test('V3-A: the crowd pill reads EST. under 20 real players, CROWD from 20', () => {
    const above = (n: number) =>
      region(dialLabels('reveal', 134, 130, 142, n), 'above').map((l) => l.text);
    assert.deepEqual(above(1), ['EST. 102.2']);
    assert.deepEqual(above(19), ['EST. 102.2']);
    assert.deepEqual(above(20), ['CROWD 102.2']);
  });

  test('call phase: GUESS pill above; the YOU label dodges the bare red needle below', () => {
    const all = dialLabels('call', 100, 140, null);
    const pill = region(all, 'above');
    assert.deepEqual(pill.map((l) => [l.kind, l.text]), [['call', 'GUESS 102.0']]);
    const ls = region(all, 'below');
    const take = ls.find((l) => l.kind === 'take');
    const call = ls.find((l) => l.kind === 'call');
    assert.ok(take && call);
    assert.equal(call.text, null);
    assert.equal(take.text, 'YOU 98.0');
    // The needle only reaches the lane next to the band, so the label hangs in the far lane.
    assert.equal(call.lane, LANES_BELOW - 1);
    assert.equal(take.lane, 0);
    assert.equal(countConflicts(ls, 3), 0);
    // Right at the band end there is no room to flip; the far lane still works.
    assert.equal(countConflicts(region(dialLabels('call', 0, 5, null), 'below'), 3), 0);
  });

  test('a single stack can deadlock; the two-region split does not', () => {
    // take 94.0, T 98.0, call 101.0: in one stack every label covers a pole.
    const one = layoutLabels(
      [
        { id: 'crowd', x: xOf(100), width: W('CROWD 98.0') },
        { id: 'call', x: xOf(130), width: W('YOUR CALL 101.0') },
        { id: 'take', x: xOf(60), width: W('YOUR TAKE 94.0') },
      ],
      OPTS
    );
    assert.ok(countConflicts(one, OPTS.margin) > 0);
    const ls = dialLabels('reveal', 60, 130, 100);
    assert.equal(countConflicts(region(ls, 'above'), 3), 0);
    assert.equal(countConflicts(region(ls, 'below'), 3), 0);
  });

  test('sweep: no overlaps, inside the dial, within the reserved lanes', () => {
    for (let take = 0; take <= 200; take += 5) {
      for (let call = 0; call <= 200; call += 5) {
        for (const t of [0, 3, 57, 100, 143, 199, 200]) {
          const ls = dialLabels('reveal', take, call, t);
          for (const r of ['above', 'below'] as const) {
            const rl = region(ls, r);
            assert.equal(countConflicts(rl, 3), 0, `take ${take} call ${call} t ${t} ${r}: ${JSON.stringify(rl)}`);
            assert.ok(lanesUsed(rl) <= (r === 'above' ? LANES_ABOVE : LANES_BELOW));
          }
          for (const l of ls) {
            assert.ok(l.left >= 0 && l.right <= DIAL_W, `${l.kind} out of bounds at ${take}/${call}/${t}`);
          }
        }
        const cl = dialLabels('call', take, call, null);
        for (const r of ['above', 'below'] as const) {
          assert.equal(countConflicts(region(cl, r), 3), 0, `call phase take ${take} call ${call} ${r}`);
        }
      }
    }
  });

  test('YOU and CROWD labels can never collide (different regions)', () => {
    for (let d = -20; d <= 20; d += 1) {
      const ls = dialLabels('reveal', 140 + d, 60, 140);
      const crowd = ls.find((l) => l.kind === 'crowd');
      const take = ls.find((l) => l.kind === 'take');
      assert.ok(crowd && take);
      assert.notEqual(crowd.region, take.region);
    }
  });
});
