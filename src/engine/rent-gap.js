// #4423：「面板写 14,200、摘要也写 14,200，但没人告诉我被砍了 5,000」。
//
// 引擎每次收租写三行（顺序固定）：
//   ① `<付方> 向 <收方> 应付租金 N（店） · … · 现金不够，会破产`   flow.js 结算前
//   ② `<付方> 付不出 N（租金），破产`                              economy.pay() 破产分支
//   ③ `<付方> 实付租金 M（店），<收方> 收到 M · …`                  flow.js 结算后
// ①③ 的金额不等，就说明这一笔没付满；② 存在则说明原因是「付方把全部身家付完即破产」。
//
// 本文件是这层解释的**唯一**来源：面板、结算摘要都从这里读，不在各自那里再算一遍。
// 它只读 state.log，不改 state、不读随机数 —— 与 rentRowsFor / rentEarnedOn 同一口径（只认实付行）。
const OWE = /^(\S+) 向 (\S+) 应付租金 (\d+)（([^）]+)）(.*)$/;
const PAID = /^(\S+) 实付租金 (\d+)（([^）]+)），(\S+) 收到 (\d+)/;
const BUST = /^(\S+) 付不出 (\d+)（([^）]*)），破产$/;
const CLOSED = /停业中，不计租/;

// 一次收租 = 一条记录。paired 用「同日 + 同付方 + 同店名」配对实付行，
// 最多往后看 3 行（破产时中间夹着 ②），与 #4423 探针同一规则。
export function rentTransfers(state) {
  const log = state?.log ?? [];
  const rows = [];
  log.forEach((entry, k) => {
    const o = OWE.exec(entry.text);
    if (!o) return;
    const plot = o[4].trim();
    let paidIdx = null, paid = null;
    for (let d = 1; d <= 3; d++) {
      const m = PAID.exec(log[k + d]?.text ?? '');
      if (m && m[1] === o[1] && m[3] === plot) { paidIdx = k + d; paid = m; break; }
    }
    const owed = Number(o[3]);
    // 没有实付行 = 引擎没结算这一笔（夹具/旧日志），不猜金额。
    const got = paid ? Number(paid[5]) : null;
    const bust = log.slice(k, (paidIdx ?? k) + 1).map(x => BUST.exec(x.text)).find(Boolean);
    rows.push({ k, day: entry.day, payer: o[1], owner: o[2], plot, owed: owed,
      paid: paid ? Number(paid[2]) : null, got,
      closed: CLOSED.test(entry.text), note: (o[5] ?? '').trim(),
      bust: !!bust, bustAmount: bust ? Number(bust[2]) : null });
  });
  return rows;
}

// 谁被砍了、砍了多少、为什么。cause 只由日志里的事实给出，不由金额推断：
//   bankrupt —— 有 ② 那一行，且付方付完就清零；
//   closed   —— 应付行标明停业不计租（这时 owed 通常是 0，进不了下面的差额判断）；
//   unknown  —— 两者都没有（例如夹具只写了金额）。unknown 时句子不许说原因。
export function rentGapRows(state, ownerName) {
  return rentTransfers(state)
    .filter(r => r.owner === ownerName && r.paid != null && r.owed > r.paid)
    .map(r => ({ ...r, gap: r.owed - r.paid,
      cause: r.bust ? 'bankrupt' : r.closed ? 'closed' : 'unknown' }));
}

// 面板与摘要共用的一句。故意写成纯函数：输入一条 gap 行，输出一句话，
// 测试可以直接构造错行（把 cause 改成 closed）看它是否还替我们说「破产」。
export function rentGapSentence(row) {
  if (!row || !(row.gap > 0)) return '';
  const head = `应收 ${n(row.owed)} · 实到 ${n(row.paid)} · 差 ${n(row.gap)}`;
  if (row.cause === 'bankrupt') {
    if (!(row.bustAmount >= row.paid)) {
      // 破产行写的应付额必须不小于实到额，否则这不是「把全部身家付出来」那一档。
      throw new Error(`gap 行自称破产，但破产行金额 ${row.bustAmount} < 实到 ${row.paid}`);
    }
    return `${head}：${row.payer}只剩 ${n(row.paid)}，付完即破产`;
  }
  if (row.cause === 'closed') return `${head}：${row.plot}停业，不计租`;
  // 没有证据就不编主体，也不编原因。
  return `${head}：${row.payer}没付满（日志没写下原因）`;
}

// 「谁付不出、付到多少封顶」—— 第二句。与上面共用同一行事实，换个问法：
// 少收的钱到底是被谁的什么封住的。没有破产证据时只能说不知道，不补主语。
export function rentGapCause(row) {
  if (!row || !(row.gap > 0)) return '';
  if (row.cause === 'bankrupt') {
    return `${row.payer}的全部身家只有 ${n(row.paid)}，这已是能拿到的上限；付完他破产出局，剩下的 ${n(row.gap)} 追不回来。`;
  }
  if (row.cause === 'closed') return `${row.plot}那天在停业，规则上本来就不收租。`;
  return `日志里只有金额，没有写下是谁的原因，所以这里不补主语。`;
}

// 「下一局能做什么」—— 第三句。只说由这条事实直接给出的那一件，不做策略许诺。
export function rentGapAdvice(row) {
  if (!row || !(row.gap > 0)) return '';
  if (row.cause === 'bankrupt') {
    return `下一局这一笔追不回来：报价不随对方余额缩水，付完破产也不补收。你能改的是让它被踩到更多次，改不了踩上来那个人口袋里的钱。`;
  }
  if (row.cause === 'closed') return `下一局先看清那条街还在不在停业，再决定要不要把旺季打到它上面。`;
  return `下一局遇到这一类差额，先看当天的付方余额；日志没写原因时不要以为是自己算错了。`;
}

// 差多少、几笔 —— 面板一行只装得下这个。
export function rentGapSummary(state, ownerName) {
  const rows = rentGapRows(state, ownerName);
  return { rows, hits: rows.length, owed: rows.reduce((a, r) => a + r.owed, 0),
    paid: rows.reduce((a, r) => a + r.paid, 0),
    gap: rows.reduce((a, r) => a + r.gap, 0) };
}

const n = v => Math.round(v).toLocaleString('en-US');
