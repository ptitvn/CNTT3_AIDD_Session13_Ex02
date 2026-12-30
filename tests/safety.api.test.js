import {after, before, describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {startServer} from './server-helper.js';

const valid = {roomId: 1, owner: 'Nam', title: 'Họp thử', date: '2030-05-06', startTime: '09:00', endTime: '10:00'};
const VIETNAMESE_RE = /[àáảãạăắằẳẵặâấầẩẫậđèéẻẽẹêếềểễệìíỉĩịòóỏõọôốồổỗộơớờởỡợùúủũụưứừửữựỳýỷỹỵ]/i;

describe('Booking API safety', () => {
  let server;
  before(async () => {
    server = await startServer();
  });
  after(async () => {
    await server.stop();
  });

  const post = (body) => server.api('/api/bookings', {method: 'POST', body});
  const expectHealthy = async () => {
    const health = await server.api('/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, {ok: true});
  };
  const expectBadRequest = async (res, expectedError) => {
    assert.equal(res.status, 400);
    assert.equal(typeof res.body.error, 'string');
    assert.match(res.body.error, VIETNAMESE_RE);
    if (expectedError) assert.equal(res.body.error, expectedError);
    await expectHealthy();
  };

  it('rejects a title made of spaces only', async () => {
    assert.equal((await post(JSON.stringify({...valid, title: '   '}))).status, 400);
  });

  it('rejects a date that does not exist', async () => {
    assert.equal((await post(JSON.stringify({...valid, date: '2030-02-31'}))).status, 400);
  });

  it('rejects a room that does not exist', async () => {
    assert.equal((await post(JSON.stringify({...valid, roomId: 9999}))).status, 400);
  });

  it('moves a booking to a free time', async () => {
    assert.equal((await post(JSON.stringify({...valid, date: '2030-05-07'}))).status, 201);
    const list = (await server.api('/api/bookings')).body;
    const target = list.find((booking) => booking.date === '2030-05-07');
    const moved = await server.api(`/api/bookings/${target.id}/reschedule`, {
      method: 'PATCH',
      body: JSON.stringify({startTime: '09:30', endTime: '10:30'}),
    });
    assert.equal(moved.status, 200);
  });

  it('refuses to move a booking onto another one', async () => {
    await post(JSON.stringify({...valid, date: '2030-05-08'}));
    await post(JSON.stringify({...valid, date: '2030-05-08', startTime: '11:00', endTime: '12:00'}));
    const list = (await server.api('/api/bookings')).body;
    const second = list.find((booking) => booking.date === '2030-05-08' && booking.startTime === '11:00');
    const moved = await server.api(`/api/bookings/${second.id}/reschedule`, {
      method: 'PATCH',
      body: JSON.stringify({startTime: '09:30', endTime: '10:30'}),
    });
    assert.equal(moved.status, 409);
  });

  it('rejects malformed, empty, null, non-object, and missing-field payloads on POST /api/bookings without crashing', async () => {
    const cases = [
      {body: '{bad', expectedError: 'Dữ liệu không hợp lệ'},
      {body: '', expectedError: 'Dữ liệu không hợp lệ'},
      {body: 'null', expectedError: 'Dữ liệu không hợp lệ'},
      {body: '[]', expectedError: 'Dữ liệu không hợp lệ'},
      {body: '"abc"', expectedError: 'Dữ liệu không hợp lệ'},
      {body: '123', expectedError: 'Dữ liệu không hợp lệ'},
      {body: '{}', expectedError: 'Thông tin chưa hợp lệ'},
    ];
    for (const {body, expectedError} of cases) {
      await expectBadRequest(await post(body), expectedError);
    }
  });

  it('rejects malformed, null, non-object, and invalid-scope payloads on cancel endpoints without crashing or cancelling', async () => {
    await post(JSON.stringify({...valid, date: '2030-05-09'}));
    const target = (await server.api('/api/bookings')).body.find((b) => b.date === '2030-05-09');
    assert.ok(target);

    for (const method of ['PATCH', 'POST']) {
      for (const body of ['{bad', 'null', '[]', '"abc"', '123', '{"scope":"invalid"}', '{"scope":123}']) {
        const res = await server.api(`/api/bookings/${target.id}/cancel`, {method, body});
        await expectBadRequest(res, 'Dữ liệu không hợp lệ');
      }
    }

    const after = (await server.api('/api/bookings')).body.find((b) => b.id === target.id);
    assert.equal(after.status, 'booked');
  });

  it('rejects malformed, empty, null, and non-object payloads on PATCH /api/bookings/:id/reschedule without crashing', async () => {
    await post(JSON.stringify({...valid, date: '2030-05-10'}));
    const target = (await server.api('/api/bookings')).body.find((b) => b.date === '2030-05-10');
    assert.ok(target);

    for (const body of ['{bad', '', 'null', '[]', '"abc"', '123']) {
      const res = await server.api(`/api/bookings/${target.id}/reschedule`, {method: 'PATCH', body});
      await expectBadRequest(res, 'Dữ liệu không hợp lệ');
    }
  });

  it('allows cancelling with an empty body as single scope', async () => {
    await post(JSON.stringify({...valid, date: '2030-05-11'}));
    const target = (await server.api('/api/bookings')).body.find((b) => b.date === '2030-05-11');
    assert.ok(target);

    const res = await server.api(`/api/bookings/${target.id}/cancel`, {method: 'PATCH', body: ''});
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'cancelled');
    assert.deepEqual(res.body.cancelledIds, [target.id]);
    await expectHealthy();
  });
});
