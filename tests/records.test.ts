import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanFlights, cleanMarkers, mergeById } from '../src/lib/records.ts';
import { corruptCopies, StoredValue } from '../src/lib/storedValue.ts';
import { MemoryStorage } from './register.mjs';

const trip = { id: 't1', name: '東京', color: '#38bdf8', createdAt: 1, legs: [{ id: 'l1', from: 'TPE', to: 'NRT', flight: 'JX800', date: '2026-01-02', time: '08:30' }] };
const marker = { id: 'm1', name: '家', lat: 25, lon: 121, height: 3, color: '#ef4444', createdAt: 1 };

test('正常資料原封不動，空字串視為沒填', () => {
  const r = cleanFlights({ routes: [{ id: 'r1', from: 'TPE', to: 'HND', color: '#fb923c' }], trips: [{ ...trip, legs: [{ ...trip.legs[0], time: '' }] }] });
  assert.equal(r.dropped, 0);
  assert.equal(r.value.trips[0].legs[0].flight, 'JX800');
  assert.equal(r.value.trips[0].legs[0].time, undefined);
});

test('壞掉的航段、旅行、航線只略過自己並計數', () => {
  const r = cleanFlights({ routes: [null, { id: 'r', from: 'TPE' }], trips: [{ ...trip, legs: [null, ...trip.legs] }, { id: 't2', legs: [null] }, { id: 't3' }] });
  assert.deepEqual(r.value.routes, []);
  assert.deepEqual(r.value.trips.map((t) => [t.id, t.legs.length]), [['t1', 1]]);
  assert.equal(r.dropped, 6);
  assert.equal(cleanFlights([]).dropped, 1);
});

test('標記：超出範圍的座標略過，顏色不能夾帶 HTML', () => {
  const evil = '"/><img src=x onerror=alert(1)>';
  const r = cleanMarkers([marker, { ...marker, id: 'm2', lat: 999 }, { ...marker, id: 'm3', color: evil }, { ...marker, id: 'm4', lon: 190 }]);
  assert.deepEqual(r.value.map((m) => m.id), ['m1', 'm3', 'm4']);
  assert.match(r.value[1].color, /^#[0-9a-f]{6}$/);
  assert.equal(r.value[2].lon, -170);
  assert.equal(r.dropped, 2);
});

test('舊資料有抵達時間：視為當時那班自動帶入的', () => {
  const r = cleanFlights({ trips: [{ ...trip, legs: [{ ...trip.legs[0], arrive: '12:20-1' }] }] });
  assert.equal(r.value.trips[0].legs[0].auto, 'JX800|2026-01-02');
  assert.equal(r.value.trips[0].legs[0].arrive, '12:20-1');
});

test('合併：同 id 以新的為準，其他保留', () => {
  assert.deepEqual(mergeById([{ id: 'a', v: 1 }, { id: 'b', v: 1 }], [{ id: 'b', v: 2 }, { id: 'c', v: 2 }]), [{ id: 'a', v: 1 }, { id: 'b', v: 2 }, { id: 'c', v: 2 }]);
});

type Item = { id: string };
const items = (raw: unknown) => {
  if (!Array.isArray(raw)) throw new Error('bad');
  const value = raw.filter((x) => x?.id) as Item[];
  return { value, dropped: raw.length - value.length };
};
const add = (id: string) => (l: Item[]) => [...l, { id }];

test('兩個分頁輪流修改，兩邊的資料都留著', () => {
  const s = new MemoryStorage();
  const a = new StoredValue<Item[]>('k', items, [], s);
  const b = new StoredValue<Item[]>('k', items, [], s);
  a.update(add('from-a'));
  b.update(add('from-b'));
  assert.deepEqual(JSON.parse(s.getItem('k')!), [{ id: 'from-a' }, { id: 'from-b' }]);
  assert.equal(a.sync(), true);
  assert.equal(a.value.length, 2);
});

test('讀不出來的內容先另存，開啟時不會被空白資料蓋掉', () => {
  const s = new MemoryStorage();
  s.setItem('k', '{壞掉');
  const v = new StoredValue<Item[]>('k', items, [], s);
  assert.equal(v.recovered, true);
  assert.equal(s.getItem('k'), '{壞掉');
  new StoredValue<Item[]>('k', items, [], s);
  v.update(add('new'));
  assert.deepEqual(Object.values(corruptCopies(s)), ['{壞掉']);
});

test('存檔失敗或儲存區被清空時，畫面上的資料還在', () => {
  const s = new MemoryStorage();
  const v = new StoredValue<Item[]>('k', items, [], s);
  assert.equal(v.update(add('1')), true);
  s.failing = true;
  assert.equal(v.update(add('2')), false);
  assert.equal(v.update(add('3')), false);
  s.failing = false;
  s.clear();
  assert.equal(v.update(add('4')), true);
  assert.equal(JSON.parse(s.getItem('k')!).length, 4);
});
