import { expect, test } from '@playwright/test';
import { parseTracking } from '../../src/lib/admin/project-tracking';

const form = () =>
  new URLSearchParams({
    revision: '0',
    adminNotes: ' internal ',
    leadScore: '42',
    nextAction: ' follow up ',
    followUpDate: '2027-01-03',
    assignedAdminId: 'a0fab056-51c7-4744-aa02-cf749b459707',
    projectValueEstimate: '1200.15',
  });
test('normalizes editable fields without status or identity parameters', () => {
  expect(parseTracking(form())).toEqual({
    p_expected_revision: 0,
    p_admin_notes: 'internal',
    p_lead_score: 42,
    p_next_action: 'follow up',
    p_follow_up_date: '2027-01-03',
    p_assigned_admin_id: 'a0fab056-51c7-4744-aa02-cf749b459707',
    p_project_value_estimate: '1200.15',
  });
});
test('rejects duplicate, missing, unexpected and invalid values', () => {
  const duplicate = form();
  duplicate.append('revision', '1');
  expect(parseTracking(duplicate)).toBeNull();
  const missing = form();
  missing.delete('nextAction');
  expect(parseTracking(missing)).toBeNull();
  const extra = form();
  extra.append('status', 'completed');
  expect(parseTracking(extra)).toBeNull();
  for (const [name, value] of [
    ['revision', '-1'],
    ['leadScore', '101'],
    ['leadScore', '1.5'],
    ['followUpDate', '2027-02-29'],
    ['assignedAdminId', 'not-an-id'],
    ['projectValueEstimate', '-1'],
    ['projectValueEstimate', '1e3'],
    ['projectValueEstimate', '1.001'],
    ['adminNotes', 'x'.repeat(4001)],
    ['nextAction', 'x'.repeat(501)],
  ]) {
    const input = form();
    input.set(name, value);
    expect(parseTracking(input), name).toBeNull();
  }
});
test('empty optional fields clear values, zero is retained', () => {
  const input = form();
  for (const key of [
    'adminNotes',
    'nextAction',
    'followUpDate',
    'assignedAdminId',
    'projectValueEstimate',
  ])
    input.set(key, '');
  input.set('leadScore', '0');
  expect(parseTracking(input)).toMatchObject({
    p_admin_notes: null,
    p_lead_score: 0,
    p_next_action: null,
    p_follow_up_date: null,
    p_assigned_admin_id: null,
    p_project_value_estimate: null,
  });
});
