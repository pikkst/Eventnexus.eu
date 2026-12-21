import { expect, test } from '@playwright/test';
import { assessProjectStatusChange as assess } from '../../src/lib/admin/project-status';

test('normal paths use the documented lifecycle graph', () => {
  const ordinary = [
    ['new', 'reviewed'],
    ['reviewed', 'accepted'],
    ['reviewed', 'new'],
    ['accepted', 'in_progress'],
    ['in_progress', 'awaiting_client_input'],
    ['in_progress', 'delivered'],
    ['in_progress', 'blocked'],
    ['in_progress', 'on_hold'],
    ['awaiting_client_input', 'in_progress'],
    ['awaiting_client_input', 'blocked'],
    ['blocked', 'in_progress'],
    ['blocked', 'on_hold'],
    ['on_hold', 'in_progress'],
    ['delivered', 'completed'],
  ];
  for (const [from, to] of ordinary) {
    expect(assess({ from, to })).toEqual({
      kind: 'allowed',
      from,
      to,
      note: null,
      override: false,
    });
  }
});

test('reject and archive require an explicit boolean confirmation', () => {
  for (const [from, to] of [
    ['new', 'rejected'],
    ['reviewed', 'rejected'],
    ['on_hold', 'archived'],
    ['rejected', 'archived'],
    ['completed', 'archived'],
  ]) {
    expect(assess({ from, to })).toEqual({ kind: 'confirmation_required' });
    expect(assess({ from, to, confirmed: 'true' })).toEqual({
      kind: 'confirmation_required',
    });
    expect(assess({ from, to, confirmed: true })).toMatchObject({
      kind: 'allowed',
      override: false,
    });
  }
});

test('override can archive an active project but cannot reopen or skip stages', () => {
  for (const from of [
    'new',
    'reviewed',
    'accepted',
    'in_progress',
    'awaiting_client_input',
    'delivered',
    'blocked',
  ]) {
    const to = 'archived';
    expect(assess({ from, to, confirmed: true })).toEqual({
      kind: 'invalid_transition',
    });
    expect(assess({ from, to, archiveOverride: true })).toEqual({
      kind: 'confirmation_required',
    });
    expect(
      assess({ from, to, archiveOverride: true, confirmed: true })
    ).toMatchObject({
      kind: 'allowed',
      override: true,
    });
  }
  for (const [from, to] of [
    ['archived', 'new'],
    ['archived', 'archived'],
    ['new', 'completed'],
    ['rejected', 'reviewed'],
    ['delivered', 'delivered'],
  ]) {
    expect(
      assess({ from, to, archiveOverride: true, confirmed: true })
    ).toEqual({ kind: 'invalid_transition' });
  }
});

test('moving a delivered project back requires a bounded nonblank note', () => {
  const input = { from: 'delivered', to: 'in_progress' };
  expect(assess(input)).toEqual({ kind: 'note_required' });
  expect(assess({ ...input, note: ' \t ' })).toEqual({ kind: 'note_required' });
  expect(assess({ ...input, note: 'x'.repeat(1001) })).toEqual({
    kind: 'invalid_note',
  });
  expect(
    assess({ ...input, note: '  Clarify acceptance criteria  ' })
  ).toMatchObject({
    kind: 'allowed',
    note: 'Clarify acceptance criteria',
  });
});

test('unknown states and non-text notes are not accepted', () => {
  expect(assess({ from: '__proto__', to: 'archived' })).toEqual({
    kind: 'invalid_status',
  });
  expect(assess({ from: 'new', to: null })).toEqual({ kind: 'invalid_status' });
  expect(assess({ from: 'new', to: 'reviewed', note: {} })).toEqual({
    kind: 'invalid_note',
  });
});
