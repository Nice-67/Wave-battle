'use strict';
/* ================== ค่าตั้งเกม ================== */
const MAX_HP = 100, HAND_MAX = 5, FIELD_MAX = 3, START_HAND = 2;
const Q_TIME = 30000, SQ_TIME = 30000, ACT_TIME = 20000;
const REVEAL_TIME = 4500, FX_TIME = 1800, GRACE = 700;
const SPECIAL_EVERY = 8;

/* ================== ระบบกระเป๋าเงินและไอเทม (ไม่รีเซ็ต) ================== */
const Wallet = {
  get gold() { return parseInt(localStorage.getItem('wb_gold') || '0', 10); },
  set gold(v) { localStorage.setItem('wb_gold', Math.max(0, v)); updateWalletUI(); },
  get diam() { return parseInt(localStorage.getItem('wb_diam') || '0', 10); },
  set diam(v) { localStorage.setItem('wb_diam', Math.max(0, v)); updateWalletUI(); },
  get inv() { try { return JSON.parse(localStorage.getItem('wb_inv') || '[]'); } catch(e) { return []; } },
  addInv(id) { const i = this.inv; if (!i.includes(id)) { i.push(id); localStorage.setItem('wb_inv', JSON.stringify(i)); } },
  has(id) { return this.inv.includes(id); }
};
function updateWalletUI() {
  const g = document.getElementById('goldVal'), d = document.getElementById('diamVal');
  if (g) g.textContent = Wallet.gold;
  if (d) d.textContent = Wallet.diam;
}

/* ================== เครื่องมือช่วย ================== */
const $ = s => document.querySelector(s);
const other = k => (k === 'p1' ? 'p2' : 'p1');
const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const charOf = id => CHARACTERS.find(c => c.id === id) || CHARACTERS[0];
const newPlayer = p => ({ name: p.name, char: p.char, hp: MAX_HP, hand: [], field: [], buffs: {}, dots: [], correct: 0 });

/* ================== เสียงประกอบ ================== */
const SFX = {
  ctx: null,
  unlock() { try { if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)(); if (this.ctx.state === 'suspended') this.ctx.resume(); } catch (e) {} },
  play(name) {
    const seq = {
      correct: [[660, .08], [880, .14]], wrong: [[220, .25]], hit: [[160, .12], [90, .2]],
      card: [[520, .06], [780, .06], [1040, .12]], tick: [[900, .04]], special: [[784, .1], [988, .1], [1319, .2]],
      win: [[523, .12], [659, .12], [784, .12], [1047, .35]], lose: [[392, .2], [330, .2], [262, .4]],
    }[name];
    if (!seq) return;
    try {
      this.unlock(); let t = this.ctx.currentTime;
      for (const [f, d] of seq) {
        const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.type = 'triangle'; o.frequency.value = f;
        g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + d);
        o.connect(g); g.connect(this.ctx.destination); o.start(t); o.stop(t + d + 0.02); t += d;
      }
    } catch (e) {}
  },
};

/* ================== เอนจินเกม ================== */
class Engine {
  constructor({ mode, p1, p2, now, onChange, isBot, botLevel }) {
    this.now = now; this.onChange = onChange; this.isBot = isBot; this.botLevel = botLevel;
    this.timers = []; this.dead = false; this.graceSet = false;
    this.pool = { normal: [], special: [] };
    this.s = {
      mode, phase: 'start', qn: 0, q: null, deadline: 0, answers: {}, result: null,
      actor: null, fx: null, winner: null,
      players: { p1: newPlayer(p1), p2: newPlayer(p2) }, log: [],
    };
  }
  emit() { if (!this.dead) this.onChange(this.s); }
  later(fn, ms) { this.timers.push(setTimeout(() => { if (!this.dead) fn(); }, ms)); }
  clearTimers() { this.timers.forEach(clearTimeout); this.timers = []; }
  destroy() { this.dead = true; this.clearTimers(); }
  log(t) { this.s.log.push(t); if (this.s.log.length > 30) this.s.log.shift(); }

  randCard(special) {
    const ids = Object.keys(CARDS).filter(id => CARDS[id].mode === this.s.mode && !!CARDS[id].special === special);
    return pick(ids);
  }
  giveCard(pk, id) {
    const p = this.s.players[pk];
    if (p.hand.length >= HAND_MAX) { const old = p.hand.shift(); this.log(`🗑️ มือ ${p.name} เต็ม การ์ด ${CARDS[old].name} ถูกทิ้ง`); }
    p.hand.push(id);
  }
  pickQuestion(special) {
    const key = special ? 'special' : 'normal';
    const bank = QUESTIONS[this.s.mode][key];
    if (!this.pool[key].length) this.pool[key] = shuffle(bank.map((_, i) => i));
    const raw = bank[this.pool[key].pop()];
    const order = shuffle([0, 1, 2, 3]);
    return { text: raw.q, c: order.map(i => raw.c[i]), a: order.indexOf(0), e: raw.e, special };
  }

  start() {
    for (const k of ['p1', 'p2']) for (let i = 0; i < START_HAND; i++) this.s.players[k].hand.push(this.randCard(false));
    this.log('⚔️ การต่อสู้เริ่มขึ้นแล้ว!');
    this.nextQuestion();
  }

  nextQuestion() {
    this.clearTimers(); this.graceSet = false;
    const s = this.s;
    for (const k of ['p1', 'p2']) {
      const p = s.players[k];
      p.dots = p.dots.filter(d => { p.hp = Math.max(0, p.hp - d.dmg); this.log(`🥁 ${p.name} เสีย HP ${d.dmg}`); d.turns--; return d.turns > 0; });
    }
    if (this.checkOver()) return;
    s.qn++;
    s.q = this.pickQuestion(s.qn % SPECIAL_EVERY === 0);
    s.answers = {}; s.result = null; s.actor = null; s.phase = 'question';
    s.deadline = this.now() + Q_TIME;
    this.later(() => this.resolve(), Q_TIME + 500);
    this.emit();
  }

  answer(pk, qn, choice, elapsed) {
    const s = this.s;
    if (s.phase !== 'question' || qn !== s.qn || s.answers[pk]) return;
    const p = s.players[pk];
    elapsed = Math.max(0, Number(elapsed) || 0);
    if (p.buffs.doppler) { elapsed = Math.max(0, elapsed - 2000); delete p.buffs.doppler; }
    const correct = choice === s.q.a;
    s.answers[pk] = { choice, elapsed: Math.round(elapsed), correct };
    if (s.answers.p1 && s.answers.p2) return this.resolve();
    if (correct && !this.graceSet) { this.graceSet = true; this.later(() => this.resolve(), GRACE); }
    this.emit();
  }

  resolve() {
    const s = this.s;
    if (s.phase !== 'question') return;
    this.clearTimers();
    const win = ['p1', 'p2'].filter(k => s.answers[k] && s.answers[k].correct)
      .sort((a, b) => s.answers[a].elapsed - s.answers[b].elapsed)[0] || null;
    for (const k of ['p1', 'p2']) if (s.answers[k] && s.answers[k].correct) s.players[k].correct++;
    let drawn = null;
    if (win) {
      drawn = this.randCard(s.q.special);
      this.giveCard(win, drawn);
      this.log(`🏆 ${s.players[win].name} ตอบถูกเร็วที่สุด!`);
    } else this.log('❌ ไม่มีใครตอบถูก');
    s.result = { winner: win, drawn };
    s.phase = 'reveal';
    s.deadline = this.now() + REVEAL_TIME;
    this.emit();
    this.later(() => {
      if (win) {
        s.phase = 'action'; s.actor = win; s.deadline = this.now() + ACT_TIME;
        this.emit();
        this.later(() => this.pass(win, true), ACT_TIME + 300);
      } else this.nextQuestion();
    }, REVEAL_TIME);
  }

  play(pk, idx) {
    const s = this.s;
    if (s.phase !== 'action' || s.actor !== pk) return 'ยังไม่ถึงตาของคุณ';
    const me = s.players[pk], id = me.hand[idx];
    if (!id) return 'ไม่พบการ์ด';
    if (CARDS[id].type === 'unit' && me.field.length >= FIELD_MAX) return 'สนามเต็มแล้ว';
    this.clearTimers();
    me.hand.splice(idx, 1);
    const text = this.applyCard(pk, id);
    s.fx = { n: (s.fx ? s.fx.n : 0) + 1, by: pk, card: id, text };
    s.phase = 'fx';
    this.emit();
    this.later(() => { if (!this.checkOver()) this.nextQuestion(); }, FX_TIME);
    return null;
  }

  pass(pk, timeout) {
    const s = this.s;
    if (s.phase !== 'action' || s.actor !== pk) return;
    this.log(timeout ? `⌛ ${s.players[pk].name} หมดเวลา` : `✋ ${s.players[pk].name} เก็บการ์ดไว้`);
    this.nextQuestion();
  }

  applyCard(pk, id) {
    const c = CARDS[id], s = this.s, me = s.players[pk], ok = other(pk), op = s.players[ok];
    let msg = `${me.name} ใช้ ${c.icon} ${c.name}`;
    if (c.type === 'unit') {
      me.field.push({ id, def: c.def || 0, block: !!c.block });
      msg += ' วางยูนิตป้องกัน';
    } else if (c.type === 'effect') {
      if (c.heal) { const h = Math.min(c.heal, MAX_HP - me.hp); me.hp += h; msg += ` ฟื้นฟู ${h} HP`; }
      if (c.buff) { me.buffs[c.buff] = true; msg += ` (${BUFFS[c.buff].label})`; }
    } else {
      if (c.wipe && op.field.length) { msg += ` ทำลายยูนิตศัตรู`; op.field = []; }
      if (c.peek) msg += ` | ดูมือ ${op.name}: ${op.hand.map(h => CARDS[h].name).join(', ') || 'ว่าง'}`;
      if (c.dot) { op.dots.push({ dmg: c.dot.dmg, turns: c.dot.turns }); msg += ` ติดบีตส์`; }
      let dmg = c.dmg || 0;
      if (c.resBonus && op.field.length) { dmg = c.resBonus; msg += ' (สั่นพ้อง!)'; }
      if (dmg > 0) msg += ' → ' + this.damage(pk, ok, dmg, c);
    }
    this.log(msg);
    return msg;
  }

  damage(ak, dk, dmg, c) {
    const a = this.s.players[ak], d = this.s.players[dk], parts = [];
    if (a.buffs.double) { dmg *= 2; delete a.buffs.double; parts.push('แทรกสอดเสริม ×2'); }
    if (d.buffs.cancel) { delete d.buffs.cancel; parts.push('ถูกหักล้าง ดาเมจ 0'); return parts.join(' | '); }
    if (d.buffs.refract) { delete d.buffs.refract; dmg = Math.ceil(dmg * 0.4); parts.push(`หักเหเหลือ ${dmg}`); }
    if (d.buffs.reflect) {
      delete d.buffs.reflect;
      const back = Math.floor(dmg / 2); dmg -= back; a.hp = Math.max(0, a.hp - back);
      parts.push(`สะท้อน ${back}`);
    }
    if (!c.bypass) {
      let skip = c.pierce || 0; const keep = [];
      for (const u of d.field) {
        if (dmg <= 0 || skip > 0) { if (dmg > 0) skip--; keep.push(u); continue; }
        const un = CARDS[u.id].name;
        if (u.block) { parts.push(`${un} บล็อก!`); dmg = 0; continue; }
        if (u.def > dmg) { u.def -= dmg; parts.push(`${un} รับ ${dmg}`); dmg = 0; keep.push(u); }
        else { dmg -= u.def; parts.push(`${un} พัง`); }
      }
      d.field = keep;
    } else if (d.field.length) parts.push('อ้อมยูนิต');
    if (dmg > 0) { d.hp = Math.max(0, d.hp - dmg); parts.push(`${d.name} เสีย HP ${dmg}`); }
    return parts.join(' | ');
  }

  checkOver() {
    const s = this.s, a = s.players.p1.hp <= 0, b = s.players.p2.hp <= 0;
    if (!a && !b) return false;
    this.clearTimers();
    s.phase = 'over';
    s.winner = a && b ? 'draw' : a ? 'p2' : 'p1';
    this.log(s.winner === 'draw' ? '🤝 เสมอ!' : `👑 ${s.players[s.winner].name} ชนะ!`);
    
    // คำนวณแจกรางวัล ทอง/เพชร ตามเงื่อนไข
    this.giveRewards(s.winner);

    this.emit();
    return true;
  }

  giveRewards(winner) {
    const isWave = this.s.mode === 'wave';
    const isWin = winner === 'p1'; // ผู้เล่นหลักคือ p1 เสมอ
    let earned = 0;

    if (this.isBot) {
      if (isWin) {
        if (this.botLevel === 'easy') earned = 5;
        else if (this.botLevel === 'normal') earned = 10;
        else if (this.botLevel === 'hard') earned = 20;
      }
    } else {
      // ออนไลน์ 2 คน
      earned = isWin ? 30 : 10;
    }

    if (earned > 0) {
      if (isWave) Wallet.gold += earned;
      else Wallet.diam += earned;
      this.s.earnedReward = { type: isWave ? 'ทอง' : 'เพชร', amount: earned, icon: isWave ? '🪙' : '💎' };
    }
  }
}

/* ================== บอท ================== */
const BOT_LEVELS = {
  easy:   { acc: .55, sacc: .30, min: 8000, max: 18000 },
  normal: { acc: .70, sacc: .45, min: 6000, max: 14000 },
  hard:   { acc: .85, sacc: .65, min: 4000, max: 10000 },
};
class Bot {
  constructor(level) { this.L = BOT_LEVELS[level] || BOT_LEVELS.normal; this.key = 'p2'; this.timers = []; this.lastQ = -1; this.lastAct = -1; this.dead = false; }
  destroy() { this.dead = true; this.timers.forEach(clearTimeout); this.timers = []; }
  wait(fn, ms) { this.timers.push(setTimeout(() => { if (!this.dead && !this.engine.dead) fn(); }, ms)); }
  onState(s) {
    if (s.phase === 'question' && this.lastQ !== s.qn) {
      this.lastQ = s.qn;
      const t = rand(this.L.min, this.L.max);
      const ok = Math.random() < this.L.acc;
      const choice = ok ? s.q.a : pick([0, 1, 2, 3].filter(i => i !== s.q.a));
      const qn = s.qn;
      this.wait(() => this.engine.answer(this.key, qn, choice, t), t);
    }
    if (s.phase === 'action' && s.actor === this.key && this.lastAct !== s.qn) {
      this.lastAct = s.qn;
      this.wait(() => this.act(), rand(1200, 2500));
    }
  }
  act() {
    const s = this.engine.s, me = s.players[this.key], op = s.players[other(this.key)];
    let best = -1, bestScore = 0;
    me.hand.forEach((id, i) => {
      const c = CARDS[id]; let sc = 0;
      if (c.type === 'skill') {
        let d = (c.resBonus && op.field.length) ? c.resBonus : (c.dmg || 0);
        if (me.buffs.double) d *= 2;
        sc = d + (c.dot ? c.dot.dmg * c.dot.turns * 0.8 : 0) + (c.wipe ? op.field.length * 12 : 0);
        if (op.hp <= d && (c.bypass || !op.field.length)) sc += 100;
      } else if (c.type === 'unit') {
        sc = me.field.length >= FIELD_MAX ? -1 : (c.block ? 14 : c.def / 2);
      } else if (c.heal) {
        sc = me.hp <= MAX_HP - c.heal ? c.heal + 5 : 2;
      } else if (c.buff) {
        sc = me.buffs[c.buff] ? 0 : 10;
      }
      if (sc > bestScore) { bestScore = sc; best = i; }
    });
    if (best >= 0) this.engine.play(this.key, best); else this.engine.pass(this.key);
  }
}

/* ================== ระบบออนไลน์ (Firebase) ================== */
const Net = {
  db: null, ref: null, code: null, role: null, offset: 0, started: false, subs: [],
  ready() {
    if (this.db) return true;
    if (typeof firebase === 'undefined') { toast('โหลดระบบออนไลน์ไม่สำเร็จ'); return false; }
    const cfg = window.FIREBASE_CONFIG;
    if (!cfg || !cfg.databaseURL || cfg.databaseURL.includes('YOUR')) { toast('ยังไม่ได้ตั้งค่า Firebase'); return false; }
    firebase.initializeApp(cfg);
    this.db = firebase.database();
    this.db.ref('.info/serverTimeOffset').on('value', s => { Net.offset = s.val() || 0; });
    return true;
  },
  now: () => Date.now() + Net.offset,
  on(path, ev, cb) { const r = this.ref.child(path); r.on(ev, cb); this.subs.push([r, ev, cb]); },
  send(data) { if (this.ref) this.ref.child('inputs').push(data); },
  async create(mode, me) {
    for (let i = 0; i < 10; i++) {
      const code = String(Math.floor(1000 + Math.random() * 9000));
      const ref = this.db.ref('rooms/' + code);
      const res = await ref.transaction(cur => (cur === null ? { mode, host: me, status: 'waiting', createdAt: Date.now() } : undefined));
      if (res.committed) { this.ref = ref; this.code = code; this.role = 'host'; ref.onDisconnect().remove(); return code; }
    }
    throw new Error('สร้างห้องไม่สำเร็จ');
  },
  async join(code, me) {
    const ref = this.db.ref('rooms/' + code);
    const room = (await ref.get()).val();
    if (!room) throw new Error('ไม่พบห้องนี้');
    if (room.guest || room.status !== 'waiting') throw new Error('ห้องเต็มหรือเริ่มเกมแล้ว');
    const res = await ref.child('guest').transaction(cur => (cur === null ? me : undefined));
    if (!res.committed) throw new Error('ห้องเต็มแล้ว');
    this.ref = ref; this.code = code; this.role = 'guest';
    ref.child('guest').onDisconnect().remove();
    return room;
  },
  leave() {
    this.subs.forEach(([r, ev, cb]) => r.off(ev, cb)); this.subs = [];
    if (this.ref) {
      if (this.role === 'host') { this.ref.onDisconnect().cancel(); this.ref.remove(); }
      else { this.ref.child('guest').onDisconnect().cancel(); this.ref.child('guest').remove(); }
    }
    this.ref = null; this.code = null; this.role = null; this.started = false;
  },
};

function normalize(s) {
  if (!s || !s.players) return null;
  const arr = v => (Array.isArray(v) ? v.filter(x => x != null) : v ? Object.values(v) : []);
  s.log = arr(s.log); s.answers = s.answers || {};
  if (s.q) s.q.c = arr(s.q.c);
  for (const k of ['p1', 'p2']) {
    const p = s.players[k];
    p.hand = arr(p.hand); p.field = arr(p.field); p.dots = arr(p.dots); p.buffs = p.buffs || {}; p.correct = p.correct || 0;
  }
  return s;
}

/* ================== ควบคุมหน้าจอ ================== */
const App = {
  ctx: null, state: null, lastQn: -1, qShownAt: 0, answeredQ: -1, myChoice: null,
  lastFx: 0, lastPhaseKey: '', prevHp: {}, leftShown: false,

  render(s) {
    this.state = s;
    if (!this.ctx) return;
    const me = this.ctx.me, op = other(me);
    if (s.phase === 'question' && s.qn !== this.lastQn) {
      this.lastQn = s.qn; this.qShownAt = performance.now(); this.answeredQ = -1; this.myChoice = null;
    }
    $('#oppBar').innerHTML = barHTML(s, op, false);
    $('#myBar').innerHTML = barHTML(s, me, true);
    $('#oppField').innerHTML = fieldHTML(s.players[op]);
    $('#myField').innerHTML = fieldHTML(s.players[me]);
    $('#myHand').innerHTML = handHTML(s, me);
    $('#center').innerHTML = centerHTML(s, me) + `<div class="log" onclick="App.showLog()">📜 ${esc(s.log[s.log.length - 1] || '')}</div>`;
    this.effects(s, me);
    this.tick();
  },

  effects(s, me) {
    for (const k of ['p1', 'p2']) {
      const hp = s.players[k].hp, prev = this.prevHp[k];
      if (prev != null && hp !== prev) {
        const av = document.getElementById('av-' + k);
        if (av) {
          const f = document.createElement('div');
          f.className = 'float ' + (hp < prev ? 'dmg' : 'heal');
          f.textContent = (hp > prev ? '+' : '') + (hp - prev);
          av.appendChild(f);
          if (hp < prev) { av.classList.add('hit'); SFX.play('hit'); if (k === me && navigator.vibrate) navigator.vibrate(150); }
        }
      }
      this.prevHp[k] = hp;
    }
    const key = s.phase + ':' + s.qn;
    if (key !== this.lastPhaseKey) {
      this.lastPhaseKey = key;
      if (s.phase === 'reveal') SFX.play(s.result && s.result.winner === me ? 'correct' : 'wrong');
      if (s.phase === 'question' && s.q && s.q.special) SFX.play('special');
      if (s.phase === 'over') SFX.play(s.winner === me ? 'win' : 'lose');
    }
    if (s.fx && s.fx.n !== this.lastFx) { this.lastFx = s.fx.n; if (s.phase === 'fx') SFX.play('card'); }
  },

  tick() {
    const s = this.state, el = document.getElementById('timerFill');
    if (!s || !el || !this.ctx) return;
    const total = s.phase === 'question' ? Q_TIME : s.phase === 'action' ? ACT_TIME : REVEAL_TIME;
    const left = Math.max(0, s.deadline - this.ctx.now());
    el.style.width = Math.min(100, (left / total) * 100) + '%';
    const t = document.getElementById('timerText');
    if (t) t.textContent = '⏱️ ' + Math.ceil(left / 1000) + ' วิ';
  },

  answer(i) {
    const s = this.state;
    if (!s || s.phase !== 'question' || this.answeredQ === s.qn) return;
    this.answeredQ = s.qn; this.myChoice = i;
    const elapsed = performance.now() - this.qShownAt;
    SFX.play('tick');
    if (this.ctx.type === 'guest') Net.send({ t: 'answer', qn: s.qn, choice: i, elapsed: Math.round(elapsed) });
    else this.ctx.engine.answer(this.ctx.me, s.qn, i, elapsed);
    this.render(this.state);
  },

  tapHand(i) {
    const s = this.state, me = this.ctx.me, id = s.players[me].hand[i];
    if (!id) return;
    showCardModal(id, s.phase === 'action' && s.actor === me ? i : null);
  },

  play(i) {
    closeModal();
    const s = this.state, me = this.ctx.me;
    if (!s || s.phase !== 'action' || s.actor !== me) return toast('ยังไม่ถึงตาของคุณ');
    const id = s.players[me].hand[i];
    if (!id) return;
    if (CARDS[id].type === 'unit' && s.players[me].field.length >= FIELD_MAX) return toast('สนามเต็มแล้ว');
    if (this.ctx.type === 'guest') Net.send({ t: 'play', idx: i });
    else { const err = this.ctx.engine.play(me, i); if (err) toast(err); }
  },

  pass() {
    const s = this.state, me = this.ctx.me;
    if (!s || s.phase !== 'action' || s.actor !== me) return;
    if (this.ctx.type === 'guest') Net.send({ t: 'pass' });
    else this.ctx.engine.pass(me);
  },

  stop() {
    if (this.ctx) { if (this.ctx.engine) this.ctx.engine.destroy(); if (this.ctx.bot) this.ctx.bot.destroy(); }
    Net.leave();
    this.ctx = null; this.state = null; this.lastQn = -1; this.answeredQ = -1; this.myChoice = null;
    this.lastFx = 0; this.lastPhaseKey = ''; this.prevHp = {}; this.leftShown = false;
    updateWalletUI();
  },
  home() { this.stop(); closeModal(); show('home'); },
  quit() { if (confirm('ต้องการออกจากเกมนี้ใช่ไหม?')) this.home(); },
  again() { const isBot = this.ctx && this.ctx.type === 'bot'; this.home(); if (isBot) startBot(); },
  showLog() {
    if (!this.state) return;
    openModal(`<h2>📜 บันทึกการต่อสู้</h2><ul>${this.state.log.slice().reverse().map(l => `<li>${esc(l)}</li>`).join('')}</ul>
      <button class="btn ghost" onclick="closeModal()">ปิด</button>`);
  },
};

/* ---------- สร้าง HTML ส่วนต่าง ๆ ---------- */
function barHTML(s, k, isMe) {
  const p = s.players[k], ch = charOf(p.char), pct = (Math.max(0, p.hp) / MAX_HP) * 100;
  const buffs = Object.keys(p.buffs || {}).filter(b => BUFFS[b])
    .map(b => `<span class="buff" onclick="toast('${BUFFS[b].label}')">${BUFFS[b].icon}</span>`).join('')
    + p.dots.map(d => `<span class="buff" onclick="toast('ติดบีตส์')">🥁</span>`).join('');
  const answered = !isMe && s.phase === 'question' && s.answers[k] ? '<span class="ans-dot">✔ ตอบแล้ว</span>' : '';
  return `<div class="avatar" id="av-${k}">${ch.icon}</div>
    <div class="info">
      <div class="name">${esc(p.name)} ${isMe ? '<small>(คุณ)</small>' : ''} ${answered}</div>
      <div class="hp"><div class="hp-fill ${pct < 30 ? 'low' : ''}" style="width:${pct}%"></div><span>❤️ ${p.hp}/${MAX_HP}</span></div>
      <div class="buffs">${buffs}</div>
    </div>
    ${isMe ? `<div class="side-info">✅ ${p.correct} ข้อ</div>`
           : `<div class="side-info">🂠 ×${p.hand.length}</div><button class="quit" onclick="App.quit()">✖</button>`}`;
}

function fieldHTML(p) {
  let h = '';
  for (let i = 0; i < FIELD_MAX; i++) {
    const u = p.field[i];
    h += u ? `<div class="unit" onclick="showCardModal('${u.id}')"><div class="u-icon">${CARDS[u.id].icon}</div>
              <div>${CARDS[u.id].name}</div><div class="u-def">${u.block ? '🛡️ บล็อก' : '🛡️ ' + u.def}</div></div>`
           : '<div class="slot">ช่องยูนิต</div>';
  }
  return h;
}

function statText(c) {
  if (c.type === 'unit') return c.block ? '🛡️ บล็อก' : '🛡️ ' + c.def;
  if (c.type === 'skill') return c.dot ? `🥁 ${c.dot.dmg}×${c.dot.turns}` : '⚔️ ' + c.dmg + (c.resBonus ? '/' + c.resBonus : '');
  if (c.heal) return '💚 +' + c.heal;
  return BUFFS[c.buff].icon + ' บัฟ';
}

function cardHTML(id, cls = '', onclick = '') {
  const c = CARDS[id];
  return `<div class="card t-${c.type} ${c.special ? 'special' : ''} ${cls}" ${onclick ? `onclick="${onclick}"` : ''}>
    <div class="c-icon">${c.icon}</div><div class="c-name">${c.name}</div><div class="c-stat">${statText(c)}</div></div>`;
}

function handHTML(s, me) {
  const p = s.players[me];
  if (!p.hand.length) return '<div class="hand-empty">ยังไม่มีการ์ด<br>ตอบคำถามเพื่อจั่วการ์ด!</div>';
  const can = s.phase === 'action' && s.actor === me;
  return p.hand.map((id, i) => cardHTML(id, can ? 'playable' : '', `App.tapHand(${i})`)).join('');
}

function centerHTML(s, me) {
  const op = other(me), P = s.players, q = s.q;
  if (s.phase === 'over') {
    const w = s.winner, win = w === me, draw = w === 'draw', isBot = App.ctx.type === 'bot';
    let rewardHTML = '';
    if (s.earnedReward) {
      rewardHTML = `<p style="color:var(--gold);margin-top:8px">ได้รับรางวัล: <b>+${s.earnedReward.amount} ${s.earnedReward.type} ${s.earnedReward.icon}</b></p>`;
    }
    return `<div class="over"><div class="over-icon">${draw ? '🤝' : win ? '🏆' : '💀'}</div>
      <h2>${draw ? 'เสมอ!' : win ? 'ชัยชนะ!' : 'พ่ายแพ้...'}</h2>
      <p>คุณตอบถูก ${P[me].correct} ข้อ · คู่ต่อสู้ตอบถูก ${P[op].correct} ข้อ</p>
      ${rewardHTML}
      <button class="btn gold" onclick="App.again()" style="margin-top:10px">${isBot ? '🔁 เล่นอีกครั้ง' : '🏠 กลับหน้าหลัก'}</button>
      ${isBot ? '<button class="btn ghost" onclick="App.home()" style="margin-top:6px">🏠 หน้าหลัก</button>' : ''}</div>`;
  }
  if (s.phase === 'fx' && s.fx) {
    return `<div class="fx"><div class="fx-by">${esc(P[s.fx.by].name)} ร่ายการ์ด!</div>${cardHTML(s.fx.card, 'big')}
      <div class="fx-text">${esc(s.fx.text)}</div></div>`;
  }
  if (s.phase === 'action') {
    const mine = s.actor === me;
    return `<div class="q-head"><span>🃏 ช่วงใช้การ์ด</span><span id="timerText"></span></div>
      <div class="timer"><div class="timer-fill" id="timerFill"></div></div>
      ${mine ? `<div class="act-title">✨ ตาของคุณ!<br>แตะการ์ดในมือเพื่อใช้</div>
        <button class="btn ghost" onclick="App.pass()">✋ ข้าม</button>`
      : `<div class="act-title">⏳ ${esc(P[s.actor].name)} กำลังเลือกการ์ด...</div>`}`;
  }
  if (!q) return '<div class="act-title">กำลังเตรียมการต่อสู้...</div>';

  const reveal = s.phase === 'reveal', myAns = s.answers[me];
  const answered = App.answeredQ === s.qn || !!myAns;
  const choices = q.c.map((c, i) => {
    let cls = '';
    if (reveal) cls = i === q.a ? 'correct' : myAns && myAns.choice === i ? 'wrong' : '';
    else if (answered && (App.myChoice === i || (myAns && myAns.choice === i))) cls = 'picked';
    return `<button class="choice ${cls}" ${reveal || answered ? 'disabled' : ''} onclick="App.answer(${i})">${'กขคง'[i]}. ${esc(c)}</button>`;
  }).join('');

  let foot;
  if (reveal) {
    const r = s.result || {};
    const line = k => { const a = s.answers[k]; return `${esc(P[k].name)}: ${a ? (a.correct ? '✅ ' : '❌ ') + (a.elapsed / 1000).toFixed(1) + 'วิ' : '⌛ ไม่ตอบ'}`; };
    let res = r.winner ? `🏆 <b>${esc(P[r.winner].name)}</b> ตอบเร็วที่สุด!` : '❌ ไม่มีใครตอบถูก';
    foot = `<div class="result">${res}<div class="times">${line(me)} · ${line(op)}</div></div><div class="explain">💡 ${esc(q.e)}</div>`;
  } else {
    foot = `<div class="q-status">${answered ? '✅ ส่งแล้ว รอผล...' : ''}${s.answers[op] ? '<span class="opp-ans">⚡ คู่ต่อสู้ตอบแล้ว!</span>' : ''}</div>`;
  }
  return `<div class="q-head"><span>ข้อ ${s.qn}</span>${q.special ? '<span class="badge-special">⭐ พิเศษ</span>' : ''}<span id="timerText"></span></div>
    <div class="timer"><div class="timer-fill" id="timerFill"></div></div>
    <div class="q-text">${esc(q.text)}</div><div class="choices">${choices}</div>${foot}`;
}

/* ---------- ร้านค้าและป๊อปอัป ---------- */
let shopTab = 'wave';
function openShop() {
  renderShopModal();
}
function renderShopModal() {
  const items = SHOP_ITEMS.filter(i => i.mode === shopTab);
  const cur = shopTab === 'wave' ? `🪙 ${Wallet.gold} ทอง` : `💎 ${Wallet.diam} เพชร`;
  const html = `<h2>🛍️ ร้านค้าสมบัติเวทมนตร์</h2>
    <div class="wallet-bar" style="margin:6px 0"><span>มีอยู่: <b>${cur}</b></span></div>
    <div class="shop-tabs">
      <button class="${shopTab==='wave'?'on':''}" onclick="shopTab='wave';renderShopModal()">🌊 คลังทอง (คลื่น)</button>
      <button class="${shopTab==='sound'?'on':''}" onclick="shopTab='sound';renderShopModal()">🔊 คลังเพชร (เสียง)</button>
    </div>
    <div class="shop-grid">
      ${items.map(item => {
        const owned = Wallet.has(item.id);
        return `<div class="shop-item">
          <div class="shop-icon">${item.icon}</div>
          <div class="shop-name">${item.name}</div>
          <div class="shop-price">${item.price} ${shopTab==='wave'?'🪙':'💎'}</div>
          <p style="font-size:11px;opacity:.8;margin-bottom:6px">${item.desc}</p>
          ${owned ? '<button class="btn ghost" disabled style="padding:6px;font-size:12px">✅ ครอบครองแล้ว</button>'
                  : `<button class="btn gold" style="padding:6px;font-size:12px" onclick="buyItem('${item.id}')">ซื้อไอเทม</button>`}
        </div>`;
      }).join('')}
    </div>
    <button class="btn ghost" style="margin-top:10px" onclick="closeModal()">ปิด</button>`;
  openModal(html);
}

function buyItem(id) {
  const item = SHOP_ITEMS.find(i => i.id === id);
  if (!item || Wallet.has(id)) return;
  const isWave = item.mode === 'wave';
  const myCur = isWave ? Wallet.gold : Wallet.diam;
  if (myCur < item.price) return toast(`มี${isWave?'ทอง':'เพชร'}ไม่พอซื้อไอเทมนี้!`);

  if (isWave) Wallet.gold -= item.price;
  else Wallet.diam -= item.price;
  Wallet.addInv(id);
  SFX.play('correct');
  toast(`🎉 ซื้อ "${item.name}" สำเร็จ!`);
  renderShopModal();
}

function openModal(html) { $('#modalBox').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); }
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 2500);
}
function showCardModal(id, playIdx = null) {
  const c = CARDS[id];
  openModal(`${cardHTML(id, 'big')}
    <div class="type-tag">${TYPE_LABEL[c.type]}${c.special ? ' · ⭐ พิเศษ' : ''}</div>
    <p class="center-txt">${c.desc}</p>
    <div class="phy">🔬 <b>หลักฟิสิกส์:</b> ${c.phy}</div>
    ${playIdx !== null ? `<button class="btn gold" onclick="App.play(${playIdx})">✨ ใช้การ์ด</button>` : ''}
    <button class="btn ghost" onclick="closeModal()">ปิด</button>`);
}
function showHowTo() {
  openModal(`<h2>📜 วิธีเล่น</h2><ul>
    <li>เล่นโหมดคลื่นสะสม 🪙 ทอง | โหมดคลื่นเสียงสะสม 💎 เพชร</li>
    <li>ชนะบอท(ง่าย+5, ปานกลาง+10, ยาก+20) | ชนะออนไลน์(+30, แพ้+10)</li>
    <li>ใช้ทองและเพชรซื้อไอเทมสะสมระดับตำนานในร้านค้า</li>
    <li>ตอบถูกและเร็วที่สุดจะได้จั่วการ์ดและใช้สกิลโจมตี</li></ul>
    <button class="btn gold" onclick="closeModal()">เข้าใจแล้ว!</button>`);
}
function showGallery() {
  const m = Settings.mode, ids = Object.keys(CARDS).filter(id => CARDS[id].mode === m);
  openModal(`<h2>🃏 คลังการ์ด ${MODE_NAME[m]}</h2><div class="gallery">${ids.map(id => cardHTML(id, '', `showCardModal('${id}')`)).join('')}</div>
    <button class="btn ghost" onclick="closeModal()">ปิด</button>`);
}
function opponentLeft() {
  if (!App.ctx || App.leftShown) return;
  App.leftShown = true;
  if (App.ctx.engine) App.ctx.engine.destroy();
  openModal(`<h2>😢 คู่สู้ออกจากเกม</h2><button class="btn gold" onclick="App.home()">หลัก</button>`);
}

/* ================== หน้าหลัก ================== */
const Settings = { mode: 'wave', level: 'normal', char: 'mage' };
function save() {
  localStorage.setItem('wb_settings', JSON.stringify(Settings));
  localStorage.setItem('wb_name', $('#nameInput').value.trim());
}
function profile() { save(); return { name: ($('#nameInput').value.trim() || 'ผู้กล้า').slice(0, 12), char: Settings.char }; }
function show(id) { document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id)); }
function setupSeg(sel, key) {
  const box = $(sel);
  box.querySelectorAll('button').forEach(b => {
    b.classList.toggle('on', b.dataset.v === Settings[key]);
    b.onclick = () => { Settings[key] = b.dataset.v; box.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); save(); };
  });
}
function renderChars() {
  $('#charList').innerHTML = CHARACTERS.map(c =>
    `<div class="char ${c.id === Settings.char ? 'on' : ''}" onclick="pickChar('${c.id}')"><div class="ci">${c.icon}</div><div class="cn">${c.name}</div></div>`).join('');
  $('#charTitle').textContent = charOf(Settings.char).title;
}
function pickChar(id) { Settings.char = id; save(); renderChars(); }

/* ---------- เริ่มเกม ---------- */
function startBot() {
  SFX.unlock(); App.stop();
  const me = profile();
  const ch = pick(CHARACTERS.filter(c => c.id !== me.char));
  const bot = new Bot(Settings.level);
  const engine = new Engine({
    mode: Settings.mode, p1: me, p2: { name: 'บอท ' + ch.name, char: ch.id }, now: () => Date.now(),
    isBot: true, botLevel: Settings.level,
    onChange: s => { App.render(s); bot.onState(s); },
  });
  bot.engine = engine;
  App.ctx = { type: 'bot', me: 'p1', engine, bot, now: () => Date.now() };
  show('battle');
  engine.start();
}

async function createRoom() {
  SFX.unlock();
  if (!Net.ready()) return;
  App.stop();
  const me = profile(), mode = Settings.mode;
  try {
    const code = await Net.create(mode, me);
    $('#roomCode').textContent = code;
    $('#lobbyMode').textContent = 'โหมด: ' + MODE_NAME[mode];
    show('lobby');
    Net.on('guest', 'value', snap => {
      const g = snap.val();
      if (g && !Net.started) { Net.started = true; Net.ref.child('status').set('playing'); startHostGame(mode, me, g); }
      else if (!g && Net.started && App.state && App.state.phase !== 'over') opponentLeft();
    });
  } catch (e) { toast(e.message); }
}

function startHostGame(mode, me, g) {
  const guest = { name: String(g.name || 'ผู้ท้าชิง').slice(0, 12), char: g.char };
  const engine = new Engine({
    mode, p1: me, p2: guest, now: Net.now, isBot: false,
    onChange: s => { App.render(s); if (Net.ref) Net.ref.child('state').set(JSON.parse(JSON.stringify(s))); },
  });
  App.ctx = { type: 'host', me: 'p1', engine, now: Net.now };
  Net.on('inputs', 'child_added', snap => {
    const v = snap.val(); snap.ref.remove();
    if (!v) return;
    if (v.t === 'answer') engine.answer('p2', v.qn, v.choice, v.elapsed);
    else if (v.t === 'play') engine.play('p2', v.idx);
    else if (v.t === 'pass') engine.pass('p2');
  });
  show('battle');
  engine.start();
}

async function joinRoom() {
  SFX.unlock();
  const code = $('#codeInput').value.trim();
  if (!/^\d{4}$/.test(code)) return toast('กรอกเลขห้อง 4 หลัก');
  if (!Net.ready()) return;
  App.stop();
  try {
    const room = await Net.join(code, profile());
    App.ctx = { type: 'guest', me: 'p2', now: Net.now };
    show('battle');
    ['#oppBar', '#myBar', '#oppField', '#myField', '#myHand'].forEach(sel => { $(sel).innerHTML = ''; });
    $('#center').innerHTML = `<div class="act-title">เข้าห้อง ${code} สำเร็จ!<br>กำลังเริ่มเกม...</div>`;
    Net.on('state', 'value', snap => {
      const s = normalize(snap.val());
      if (s) { Net.started = true; App.render(s); }
      else if (Net.started && App.state && App.state.phase !== 'over') opponentLeft();
    });
    Net.on('host', 'value', snap => {
      if (!snap.val() && App.ctx && (!App.state || App.state.phase !== 'over')) opponentLeft();
    });
  } catch (e) { toast(e.message); }
}

/* ================== เริ่มทำงาน ================== */
(function init() {
  try { Object.assign(Settings, JSON.parse(localStorage.getItem('wb_settings') || '{}')); } catch (e) {}
  $('#nameInput').value = localStorage.getItem('wb_name'] || '';
  $('#nameInput').addEventListener('change', save);
  renderChars();
  setupSeg('#modeSeg', 'mode');
  setupSeg('#levelSeg', 'level');
  $('#btnBot').onclick = startBot;
  $('#btnCreate').onclick = createRoom;
  $('#btnJoin').onclick = joinRoom;
  $('#btnCancelRoom').onclick = () => App.home();
  $('#btnShop').onclick = openShop;
  $('#btnHow').onclick = showHowTo;
  $('#btnCards').onclick = showGallery;
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
  updateWalletUI();
  setInterval(() => App.tick(), 100);
})();
