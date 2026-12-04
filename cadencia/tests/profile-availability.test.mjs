import test from 'node:test';
import assert from 'node:assert/strict';
import { renderProfile, profilePreferencesPayload, bindAvailabilityControls } from '../public/profile-ui.mjs';

function formData(entries = []) {
  const form = new FormData();
  form.append('level', 'intermediate');
  for (const [name, value] of entries) form.append(name, value);
  return form;
}

test('profile payload preserves four independent sports on the same day', () => {
  const payload = profilePreferencesPayload(formData([
    ['availabilitySpecified', 'on'], ['strengthSpecified', 'on'], ['swimSpecified', 'on'],
    ['runDays', '1'], ['bikeDays', '1'], ['swimDays', '1'], ['strengthDays', '1'], ['strengthDays', '5'],
  ]));
  assert.deepEqual(payload.availability, { run: [1], bike: [1], swim: [1], strength: [1, 5] });
});

test('profile payload distinguishes unknown strength from explicitly no strength days', () => {
  const legacy = profilePreferencesPayload(formData([['availabilitySpecified', 'on'], ['runDays', '2']]));
  assert.deepEqual(legacy.availability, { run: [2], bike: [] });
  assert.equal(Object.hasOwn(legacy.availability, 'strength'), false);
  const explicit = profilePreferencesPayload(formData([['availabilitySpecified', 'on'], ['strengthSpecified', 'on']]));
  assert.deepEqual(explicit.availability, { run: [], bike: [], strength: [] });
  const cleared = profilePreferencesPayload(formData([['strengthSpecified', 'true'], ['strengthDays', '3']]));
  assert.equal(cleared.availability, null);
});

test('read-only profile displays unknown legacy strength rather than unavailable', () => {
  const html = renderProfile({ profile: { availability: { run: [1], bike: [1] } } });
  const rows = html.match(/<tr><th scope="row">[^]*?<\/tr>/g);
  assert.equal(rows.length, 7);
  assert.match(html, /<th scope="col">Força \/ musculação<\/th>/);
  assert.equal((rows[0].match(/>Disponível<\/span>/g) || []).length, 2);
  for (const row of rows) assert.match(row, /Não informado<\/span><\/td><\/tr>$/);
  assert.match(html, /Várias modalidades podem estar disponíveis no mesmo dia/);
  assert.match(html, /sem impedir agendamentos/);
});

test('read-only profile displays strength-only availability and explicit empty days', () => {
  const html = renderProfile({ profile: { availability: { run: [], bike: [], swim: [], strength: [3] } } });
  const rows = html.match(/<tr><th scope="row">[^]*?<\/tr>/g);
  assert.doesNotMatch(rows.join(''), /Não informado/);
  assert.match(rows[2], /Disponível<\/span><\/td><\/tr>$/);
  assert.equal((rows.join('').match(/>Disponível<\/span>/g) || []).length, 1);
});

test('editable profile renders seven independent checkboxes for each modality', () => {
  const html = renderProfile({ profile: { availability: { run: [1], bike: [1], swim: [1], strength: [1] } } }, { canEditPreferences: true });
  for (const sport of ['run', 'bike', 'swim', 'strength']) {
    assert.equal((html.match(new RegExp(`type="checkbox" name="${sport}Days"`, 'g')) || []).length, 7);
    assert.match(html, new RegExp(`name="${sport}Days" value="1" checked`));
  }
  assert.match(html, /type="hidden" name="strengthSpecified"/);
  assert.match(html, /type="hidden" name="swimSpecified"/);
  const legacy = renderProfile({ profile: { availability: { run: [1], bike: [1] } } }, { canEditPreferences: true });
  assert.match(legacy, /type="checkbox" name="strengthSpecified"/);
  assert.match(legacy, /Musculação ainda não informada/);
  assert.match(legacy, /type="checkbox" name="swimSpecified"/);
  assert.match(legacy, /Natação ainda não informada/);
});

test('swimming is optional in legacy forms and explicitly empty when informed without days', () => {
  const legacy = profilePreferencesPayload(formData([['availabilitySpecified', 'on']]));
  assert.equal(Object.hasOwn(legacy.availability, 'swim'), false);
  const saved = profilePreferencesPayload(formData([['availabilitySpecified', 'on'], ['swimSpecified', 'true']]));
  assert.deepEqual(saved.availability, {run: [], bike: [], swim: []});
});

class Control extends EventTarget {
  constructor(name, { checked = false, type = 'checkbox' } = {}) {
    super();
    Object.assign(this, { name, checked, type, disabled: false });
  }
  change(checked) {
    this.checked = checked;
    this.dispatchEvent(new Event('change'));
  }
}

function controls({ informed = false, specified = true } = {}) {
  const availabilitySpecified = new Control('availabilitySpecified', { checked: specified });
  const strengthSpecified = new Control('strengthSpecified', { type: informed ? 'hidden' : 'checkbox' });
  const days = ['runDays', 'bikeDays', 'strengthDays'].map(name => new Control(name, { checked: true }));
  bindAvailabilityControls({ elements: { availabilitySpecified, strengthSpecified }, querySelectorAll: () => days });
  return { availabilitySpecified, strengthSpecified, days };
}

test('availability controls allow simultaneous sports and preserve day selections across toggles', () => {
  const { availabilitySpecified, strengthSpecified, days } = controls();
  assert.deepEqual(days.map(input => input.disabled), [false, false, true]);
  strengthSpecified.change(true);
  assert.deepEqual(days.map(input => input.disabled), [false, false, false]);
  assert.ok(days.every(input => input.checked));
  availabilitySpecified.change(false);
  assert.ok(days.every(input => input.disabled));
  assert.equal(strengthSpecified.disabled, true);
  availabilitySpecified.change(true);
  assert.ok(days.every(input => input.checked && !input.disabled));
});

test('saved strength availability stays explicit while all its days can be unchecked', () => {
  const { availabilitySpecified, strengthSpecified, days } = controls({ informed: true });
  days[2].change(false);
  assert.equal(strengthSpecified.disabled, false);
  assert.equal(days[2].disabled, false);
  availabilitySpecified.change(false);
  availabilitySpecified.change(true);
  assert.equal(days[2].checked, false);
  assert.equal(days[2].disabled, false);
});

test('swimming and strength controls are independent and preserve chosen days when toggled', () => {
  const availabilitySpecified = new Control('availabilitySpecified', { checked: true });
  const swimSpecified = new Control('swimSpecified');
  const strengthSpecified = new Control('strengthSpecified', { type: 'hidden' });
  const swim = new Control('swimDays', { checked: true });
  const strength = new Control('strengthDays', { checked: true });
  bindAvailabilityControls({ elements: { availabilitySpecified, swimSpecified, strengthSpecified }, querySelectorAll: () => [swim, strength] });
  assert.equal(swim.disabled, true);
  assert.equal(strength.disabled, false);
  swimSpecified.change(true);
  assert.equal(swim.disabled, false);
  availabilitySpecified.change(false);
  assert.equal(swimSpecified.disabled, true);
  assert.equal(swim.disabled, true);
  availabilitySpecified.change(true);
  assert.equal(swim.checked, true);
  assert.equal(swim.disabled, false);
  assert.equal(strength.disabled, false);
});
