import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { lookupFlight, parseFlights, setLookupKey } from '../src/lib/flightLookup.ts';
import { passportLine1 } from '../src/lib/passport.ts';
import { applyCodes, fmtArrive, joinArrive, patchLeg, readDrafts, splitArrive, writeDraft } from '../src/lib/tripEdit.ts';

beforeEach(() => localStorage.clear());

const auto = { id: 'l', from: 'HKT', to: 'HKG', flight: 'UO725', date: '2027-01-02', time: '11:00', arrive: '15:30', duration: 210, auto: 'UO725|2027-01-02' };

test('換航班號：自動帶入的機場與時間全部清掉', () => {
  const l = patchLeg(auto, { flight: 'UO726' });
  assert.deepEqual([l.from, l.to, l.time, l.arrive, l.duration, l.auto], ['', '', undefined, undefined, undefined, undefined]);
});
test('只換日期：機場留著，時間清掉', () => {
  const l = patchLeg(auto, { date: '2027-01-03' });
  assert.deepEqual([l.from, l.to, l.time, l.arrive, l.duration], ['HKT', 'HKG', undefined, undefined, undefined]);
});
test('自己填的資料、或只是大小寫空白不同：不清', () => {
  assert.equal(patchLeg({ ...auto, auto: '' }, { flight: 'XX1' }).from, 'HKT');
  assert.equal(patchLeg({ ...auto, auto: undefined }, { date: '2027-01-03' }).time, '11:00');
  assert.equal(patchLeg(auto, { flight: 'uo 725' }).time, '11:00');
  assert.equal(patchLeg(auto, { time: '11:05' }).arrive, '15:30');
});

test('快速行程：沒變的段保留，換了機場的段不沿用舊航班', () => {
  let n = 0;
  const legs = [auto, { ...auto, id: 'l2' }, { id: 'l3', from: '', to: '', flight: 'BR1' }, { ...auto, id: 'l4' }];
  const r = applyCodes(legs, ['HKT', 'HKG', 'TPE', 'NRT'], () => `new${n++}`);
  assert.equal(r.legs[0].flight, 'UO725');
  assert.deepEqual([r.legs[1].flight, r.legs[1].arrive, r.legs[1].date], [undefined, undefined, '2027-01-02']);
  assert.equal(r.legs[2].flight, 'BR1');
  assert.deepEqual(r.lost, [2, 4]);
});

test('抵達時間的跨日標示', () => {
  for (const v of ['15:30', '07:10+1', '12:20-1']) {
    const { time, day } = splitArrive(v);
    assert.equal(joinArrive(time, day), v);
  }
  assert.equal(fmtArrive('12:20-1'), '12:20（−1 天）');
  assert.equal(joinArrive('', 1), undefined);
});

test('草稿：各旅行分開存，壞掉的略過', () => {
  const d = { name: 'x', color: '#38bdf8', legs: [auto], itinerary: '' };
  writeDraft('new', d);
  writeDraft('t1', d);
  writeDraft('new', null);
  assert.deepEqual(Object.keys(readDrafts()), ['t1']);
  localStorage.setItem('earth-explorer.trip-drafts.v1', '{"a":{"legs":[null]},"b":1}');
  assert.deepEqual(readDrafts(), {});
});

const api = (depLocal: string, depUtc: string, arrLocal: string, arrUtc: string, extra = {}) => ({
  number: 'XX 1',
  departure: { airport: { iata: 'HND' }, scheduledTime: { local: depLocal, utc: depUtc } },
  arrival: { airport: { iata: 'HNL' }, scheduledTime: { local: arrLocal, utc: arrUtc } },
  ...extra,
});
test('航班結果：隔天 +1、跨換日線前一天 −1、共用班號只留營運的', () => {
  const back = api('2027-01-02 00:05+09:00', '2027-01-01 15:05Z', '2027-01-01 12:20-10:00', '2027-01-01 22:20Z');
  const [f] = parseFlights([back, { ...back, codeshareStatus: 'IsCodeshared' }]);
  assert.deepEqual([f.arrive, f.minutes], ['12:20-1', 435]);
  assert.equal(parseFlights([api('2027-01-02 23:40+08:00', '2027-01-02 15:40Z', '2027-01-03 07:10+01:00', '2027-01-03 06:10Z')])[0].arrive, '07:10+1');
  assert.deepEqual(parseFlights({}), []);
});

test('查不到的結果：自動查詢用快取，手動查詢會重查', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(null, { status: 204 });
  };
  setLookupKey('test');
  assert.equal((await lookupFlight('XX1', '2027-01-02')).ok, false);
  await lookupFlight('XX1', '2027-01-02');
  assert.equal(calls, 1);
  await lookupFlight('XX1', '2027-01-02', undefined, true);
  assert.equal(calls, 2);
});

test('護照最後一行：名字再長日期都完整，沒日期就不寫 SINCE', () => {
  for (const name of ['', 'DANIEL', 'Maximiliana Alexandrovna-Constantinopoulou']) {
    const l = passportLine1(name, '2024-12-24', 23);
    assert.match(l, /<<SINCE24DEC2024<|<<SINCE24DEC24</);
    assert.equal(l.length, 50);
  }
  assert.ok(!passportLine1('DANIEL', undefined, 3).includes('SINCE'));
});
