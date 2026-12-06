import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BIN_W,
  DIAL_PAD,
  DIAL_W,
  GUESS_START_GAP,
  binX,
  guessStart,
  knobAngle,
  pctOf,
  posFromClientX,
  ticks,
  valueForKey,
  xOf,
} from './dial.ts';
import { CENTER, formatFm, readout } from '../../shared/scoring.ts';

describe('dial geometry', () => {
  test('ends and centre map onto the padded band', () => {
    assert.equal(xOf(0), DIAL_PAD);
    assert.equal(xOf(200), DIAL_W - DIAL_PAD);
    assert.equal(xOf(100), DIAL_W / 2);
  });

  test('xOf clamps out-of-range values', () => {
    assert.equal(xOf(-50), DIAL_PAD);
    assert.equal(xOf(999), DIAL_W - DIAL_PAD);
  });

  test('pctOf', () => {
    assert.equal(pctOf(0), 0);
    assert.equal(pctOf(100), 50);
    assert.equal(pctOf(200), 100);
  });

  test('bins tile the band exactly', () => {
    assert.equal(binX(0), DIAL_PAD);
    assert.ok(Math.abs(binX(20) - (DIAL_W - DIAL_PAD)) < 1e-9);
    assert.ok(Math.abs(binX(1) - xOf(10)) < 1e-9);
    assert.ok(Math.abs(BIN_W * 20 - (DIAL_W - 2 * DIAL_PAD)) < 1e-9);
  });
});

describe('posFromClientX (drag value mapping)', () => {
  // Band rendered at 2 px per SVG unit, starting at x = 100.
  const left = 100;
  const width = DIAL_W * 2;

  test('band ends → 0 and 200', () => {
    assert.equal(posFromClientX(left + DIAL_PAD * 2, left, width), 0);
    assert.equal(posFromClientX(left + (DIAL_W - DIAL_PAD) * 2, left, width), 200);
  });

  test('centre → 100 (98.0 FM)', () => {
    assert.equal(posFromClientX(left + width / 2, left, width), 100);
  });

  test('outside the band clamps', () => {
    assert.equal(posFromClientX(0, left, width), 0);
    assert.equal(posFromClientX(5000, left, width), 200);
  });

  test('rounds to the nearest 0.1 MHz', () => {
    // 134 grid units → x = PAD + 134/200·BAND_W SVG units → ×2 px + left
    const px = left + (DIAL_PAD + (134 / 200) * (DIAL_W - 2 * DIAL_PAD)) * 2;
    assert.equal(posFromClientX(px + 0.4, left, width), 134);
    assert.equal(formatFm(posFromClientX(px, left, width)), '101.4');
  });

  test('round-trips every grid value through xOf', () => {
    for (let p = 0; p <= 200; p++) {
      assert.equal(posFromClientX(xOf(p), 0, DIAL_W), p);
    }
  });

  test('zero-width rect falls back to centre', () => {
    assert.equal(posFromClientX(10, 0, 0), 100);
  });
});

describe('valueForKey (keyboard)', () => {
  test('arrows move 0.1 MHz, shift 1.0 MHz', () => {
    assert.equal(valueForKey(100, 'ArrowRight', false), 101);
    assert.equal(valueForKey(100, 'ArrowLeft', false), 99);
    assert.equal(valueForKey(100, 'ArrowUp', true), 110);
    assert.equal(valueForKey(100, 'ArrowDown', true), 90);
  });

  test('PageUp/PageDown move 1.0 MHz', () => {
    assert.equal(valueForKey(100, 'PageUp', false), 110);
    assert.equal(valueForKey(100, 'PageDown', false), 90);
  });

  test('Home/End jump to the poles', () => {
    assert.equal(valueForKey(57, 'Home', false), 0);
    assert.equal(valueForKey(57, 'End', false), 200);
  });

  test('clamps at the ends', () => {
    assert.equal(valueForKey(0, 'ArrowLeft', false), 0);
    assert.equal(valueForKey(195, 'PageUp', false), 200);
  });

  test('other keys are not handled', () => {
    assert.equal(valueForKey(100, 'Enter', false), null);
    assert.equal(valueForKey(100, 'a', false), null);
  });
});

describe('ticks', () => {
  test('21 ticks, majors every 2 MHz, labels at 88/98/108', () => {
    const t = ticks();
    assert.equal(t.length, 21);
    assert.equal(t.filter((x) => x.major).length, 11);
    assert.deepEqual(
      t.filter((x) => x.label !== null).map((x) => x.label),
      ['88', '98', '108']
    );
  });
});

describe('readout (units ↔ MHz text)', () => {
  test('§6.3 examples', () => {
    assert.equal(readout(134, 'Crime', 'Delicacy'), '101.4 FM · leans DELICACY');
    assert.equal(readout(100, 'Crime', 'Delicacy'), '98.0 FM · dead centre');
    assert.equal(readout(0, 'Crime', 'Delicacy'), '88.0 FM · leans CRIME');
  });
});

describe('knobAngle', () => {
  test('sweeps 270° across the band', () => {
    assert.equal(knobAngle(0), -135);
    assert.equal(knobAngle(100), 0);
    assert.equal(knobAngle(200), 135);
    assert.equal(knobAngle(-20), -135);
  });
});

describe('guessStart (step 2 needle never starts on the YOU pin)', () => {
  test('far from the centre → the centre', () => {
    assert.equal(guessStart(0), CENTER);
    assert.equal(guessStart(200), CENTER);
    assert.equal(guessStart(60), CENTER);
    assert.equal(guessStart(140), CENTER);
  });
  test('near the centre → 4 MHz away on the other side', () => {
    assert.equal(guessStart(100), 60);
    assert.equal(guessStart(120), 80);
    assert.equal(guessStart(139), 99);
    assert.equal(guessStart(99), 139);
    assert.equal(guessStart(61), 101);
  });
  test('always ≥ 4 MHz from the opinion and on the band', () => {
    for (let p = 0; p <= 200; p++) {
      const s = guessStart(p);
      assert.ok(Math.abs(s - p) >= GUESS_START_GAP, `opinion ${p} → ${s}`);
      assert.ok(s >= 0 && s <= 200);
    }
  });
});
