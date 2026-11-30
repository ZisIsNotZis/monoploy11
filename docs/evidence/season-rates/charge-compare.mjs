// node charge-compare.mjs /path/to/baseline /path/to/changed
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const chars = ['sunxiaomei','atubo','tangtang','wumi'];
const plan = ['roll','6,12','roll','6,12','5,9','roll','5,9','2,8','leave','roll','2,4','buy','buy',
  'roll','leave','roll','6,6','roll','roll','24,8','roll','24,8'];
const [before, after] = await Promise.all(process.argv.slice(2,4).map(replay));
assert.deepEqual(before, after);
assert.deepEqual(before, { day:11, pos:'23,5', plot:'plot_b2', cashBefore:70000, cashAfter:47920,
  rentFactor:1.15, withoutSeason:19200, charged:22080, log:'孙小美 向 糖糖 支付租金 22080' });
console.log(JSON.stringify({ before, after },null,2));

async function replay(root) {
  const load = name => import(pathToFileURL(resolve(root,`src/engine/${name}.js`)));
  const { startSession,runGame } = await load('flow');
  const { rentDue } = await load('economy');
  const { mapRentMultiplier } = await load('map-runtime');
  const { aiAnswer } = await load('ai');
  const s = startSession({seed:41,mapId:'season',startingCash:100000,startingDeposit:100000,startingCards:4,handLimit:8,
    dayLimit:50,moneyCap:30000,priceIndexStart:1,priceIndexStep:.1,priceIndexEveryDays:15,monthlyInterest:.1,
    interestEveryDays:30,hospitalTurns:2,jailTurns:2,lotteryTicket:2000,lotteryEveryDays:10,lotteryJackpotBase:200000,
    smallPlotPrice:8000,bigPlotPrice:20000,participants:chars.map((charId,i)=>({charId,controller:i?'ai':'human'}))});
  const player=s.players[0], plot='plot_b2', marker={};
  let index=0,cashBefore,start,receipt;
  try {
    await runGame(s, {
      render() {
        if (s.day!==11 || cashBefore == null) return;
        const log=s.log.slice(start).find(x=>/^孙小美 向 糖糖 支付租金 [1-9]/.test(x.text))?.text;
        if (!log) return;
        const noSeason = {...s,map:{...s.map,mechanic:null}};
        receipt={ day:s.day,pos:player.position,plot,cashBefore,cashAfter:player.cash,
          rentFactor:mapRentMultiplier(s,{id:plot}),withoutSeason:rentDue(noSeason,player,plot),charged:cashBefore-player.cash,log };
        throw marker;
      },
      async ask(p) {
        if (p.player!==player) return aiAnswer(p,s);
        const choice=plan[index++];
        if (choice==='roll') {
          assert.equal(p.type,'action');
          if(s.day===11) { cashBefore=player.cash;start=s.log.length; }
          return {action:'roll',dice:1};
        }
        if (choice==='leave') { assert.equal(p.type,'bank');return null; }
        if (choice==='buy') { assert.equal(p.type,'buy');return true; }
        assert.equal(p.type,'direction');assert.ok(p.options.includes(choice));return choice;
      },
    });
  } catch (e) { if (e!==marker) throw e; }
  assert.equal(index,plan.length);
  return receipt;
}
