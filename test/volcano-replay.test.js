import test from 'node:test';
import assert from 'node:assert/strict';
import { startSession, runGame } from '../src/engine/flow.js';
import { aiAnswer } from '../src/engine/ai.js';
import { rentDue } from '../src/engine/economy.js';

test('Volcano seed 2072: last closed day is free, first open day bills, next turn continues', async () => {
  const s = startSession({ mapId:'volcano', seed:2072, participants: [
    { charId:'sunxiaomei', controller:'human', team:'t1' },
    { charId:'atubo', controller:'ai', team:'t2' },
  ] });
  const [visitor, owner] = s.players;
  const first = new Map(), end = new Map(), stop = Symbol('done');
  const record = () => ({ cash:visitor.cash, ownerDeposit:owner.deposit, position:visitor.position,
    bill:rentDue(s, visitor, 'plot_b1', 2) });
  try {
    await runGame(s, {
      render() {
        if (s.day > 18) throw stop;
        if (s.day < 12) return;
        if (!first.has(s.day)) first.set(s.day, record());
      },
      async ask(p) {
        if (p.player === owner) {
          if (!end.has(s.day)) end.set(s.day, record());
          return aiAnswer(p,s);
        }
        const answer = ({ action:{action:'roll',dice:1}, direction:p.options?.[0], buy:true,
          bank:{action:'leave'} })[p.type];
        assert.notEqual(answer,undefined,`D${s.day}: ${p.type}`);
        return answer;
      },
    });
  } catch (error) { if (error !== stop) throw error; }
  assert.deepEqual(s.map.runtime.eruption, { plotId:'plot_b1', name:'西北商会', reopensOn:17 });
  for (const [day,position,due,boardReward] of [[12,'4,5',0,13000],[16,'3,5',0,0],[17,'4,5',6600,0]]) {
    assert.equal(end.get(day).position,position);
    assert.equal(first.get(day).cash + boardReward - end.get(day).cash,due);
    assert.equal(end.get(day).ownerDeposit - first.get(day).ownerDeposit,due);
    assert.ok(s.log.some(l=>l.day===day&&l.text.startsWith(`孙小美 向 阿土伯 支付租金 ${due}`)));
  }
  assert.ok(s.log.some(l=>l.day===17&&l.text==='孙小美 向 阿土伯 支付租金 6600（西北商会 · 恢复收租）'));
  assert.deepEqual([...first].map(([day, record])=>[day,record.bill]),[[12,0],[13,0],[14,0],[15,0],[16,0],[17,13200],[18,13200]]);
  assert.ok(s.log.some(l=>l.day===18&&l.text.startsWith('孙小美 掷出')));
  assert.equal(end.get(18).position,'6,6');
  assert.equal(end.get(18).cash,first.get(18).cash);
  assert.ok(!s.log.some(l=>l.day===18&&l.text.startsWith('孙小美 向 阿土伯 支付租金')));
});
