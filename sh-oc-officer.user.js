// ==UserScript==
// @name         SH OC 官面板（大锅饭统计与新开建议）
// @namespace    http://tampermonkey.net/
// @version      0.5.4
// @description  OC 官专用：统计大锅饭（7~8 级）OC 和人手，按三套安全余量和个人历史速度建议现在开几个，并给出原因文案
// @author       mingMingMing
// @match        https://www.torn.com/factions.php?step=your*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @connect      api.torn.com
// @updateURL    https://raw.giteeusercontent.com/xiao_ming007/torn-oc-dafuofan/raw/master/sh-oc-officer.user.js
// @downloadURL  https://raw.giteeusercontent.com/xiao_ming007/torn-oc-dafuofan/raw/master/sh-oc-officer.user.js
// ==/UserScript==

// 设计文档：OC新开推荐方案.md（模型见第 4、5 节，面板见 11.1，文案见 11.2）

(function () {
  "use strict";

  // ==================== 核心计算（不依赖页面，可在 Node 里测试） ====================
  const OcCore = (function () {
    const H = 3600;
    const DAY = 86400;
    const isBig = (d) => d === 7 || d === 8;

    const DEFAULT_CFG = {
      // 激进、中间、保守：人从 OC 出来后多久进下一个（小时）
      buffers: [0, 3, 6],
      // 新开的大锅饭按几人本算（偏保守取最大）
      newSize: 6,
      // 最多试算再开几个
      maxNew: 5,
      // 最近多少天做过 7~8 级算大锅饭
      historyDays: 30,
      // 超过多少小时没上线不算人力
      offlineHours: 24,
      // 入帮不满多少天不能进 OC
      recruitDays: 3,
      // 稳妥上限 ≈ 理论上限 × 这个比例（文档 4.7：80 人理论约 25、稳妥约 20）
      safeRatio: 0.8,
      // 拉不到日志时手填的大锅饭总人数
      fallbackTotal: 0,
      // 手动名单：算作大锅饭（id 或名字）
      manualAdd: [],
      // 手动名单：不算大锅饭（id 或名字）
      manualRemove: [],
      // 睡觉的开始时刻（0~23 点，用电脑本地时间，和面板上显示的时间一致）；开始和结束填一样表示不睡、随时能操作
      sleepStart: 1,
      // 睡觉的结束时刻（0~23 点，本地时间）
      sleepEnd: 8,
      // 醒着时大概每隔多久看一次面板（小时）
      checkEvery: 2,
      // 往后看多少小时：只统计这个范围内的人没位置可进的空等
      planHorizonH: 36,
      // 比较"现在开"和"晚一点开"时，最多往后看多少小时的可操作时刻（更远的到时候再点一次重新算）
      deferMaxH: 12,
      // 预计"下一个 OC"：多开 1 个至少能让大家少空等多少人·时，才算值得开
      nextMinGain: 8,
      // 分批开最多算几个
      planMaxOpens: 6,
      // 一批最多开几个
      maxPerBatch: 2,
      // 同一时刻没人进的 OC（已刷出的加新开的）最多几个
      maxEmptyOcs: 2,
    };

    // ---------- 小工具 ----------
    function median(arr) {
      if (!arr.length) return null;
      const s = [...arr].sort((a, b) => a - b);
      const m = s.length >> 1;
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    }
    const pad = (n) => String(n).padStart(2, "0");
    function fmtClock(sec) {
      const d = new Date(sec * 1000);
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    function fmtDur(h) {
      if (h < 1) return `${Math.max(1, Math.round(h * 60))} 分钟`;
      return `${Math.round(h)} 小时`;
    }
    const r0 = (x) => Math.round(x);
    const STATE_CN = { Traveling: "在飞", Abroad: "在国外", Hospital: "住院", Jail: "坐牢", Federal: "联邦监狱" };

    // ---------- OC 官能操作的时刻 ----------
    // 返回相对现在的小时数列表，第一个一定是 0（正在看面板，现在就能操作）。
    // 醒着时每 checkEvery 小时一次；每次睡前留一个"睡前最后一刻"（睡觉开始前 10 分钟）；睡觉的时间段里没有，醒来的那一刻算一次
    function buildChecks(now, cfg, extra) {
      const s = Number(cfg.sleepStart), e = Number(cfg.sleepEnd);
      const sleeps = Number.isFinite(s) && Number.isFinite(e) && s !== e;
      const inSleep = (t) => {
        if (!sleeps) return false;
        const d = new Date((now + t * H) * 1000);
        const h = d.getHours() + d.getMinutes() / 60;
        return s < e ? h >= s && h < e : h >= s || h < e;
      };
      const step = Math.max(0.5, Number(cfg.checkEvery) || 2);
      const horizon = Number(cfg.planHorizonH) || 36;
      const minute = 1 / 60;
      const out = [0];
      const wakeIdx = [];
      let t = 0;
      while (out.length < 40) {
        let nt = t + step;
        if (nt > horizon) break;
        if (inSleep(nt)) {
          // 找到睡觉开始的那一分钟，睡前最后一刻 = 开始前 10 分钟
          let b = t, g = 0;
          while (!inSleep(b) && g++ < 3000) b += minute;
          const last = b - 10 * minute;
          if (last > t + minute && last <= horizon) { out.push(last); t = last; }
          // 醒来的那一刻
          let w = Math.max(b, nt);
          g = 0;
          while (inSleep(w) && g++ < 3000) w += minute;
          nt = w;
          if (nt > horizon) break;
          wakeIdx.push(out.length);
        }
        out.push(nt);
        t = nt;
      }
      const wakeTimes = wakeIdx.map((i) => out[i]);
      const waitList = out.slice();
      // 有队伍要结束的时刻（醒着的）也算一个候选：人出来的那一刻前你要把新的开好
      for (const x of extra || []) if (x > minute && x <= horizon && !inSleep(x)) out.push(x);
      out.sort((a, b) => a - b);
      const merged = [];
      for (const x of out) {
        const last = merged.length ? merged[merged.length - 1] : undefined;
        if (last !== undefined && x - last < 2 * minute) {
          if (!wakeTimes.includes(last) && wakeTimes.includes(x)) merged[merged.length - 1] = x;
          continue;
        }
        merged.push(x);
      }
      merged.wake = merged.map((x, i) => (wakeTimes.includes(x) ? i : -1)).filter((i) => i >= 0);
      merged.waitList = waitList;
      return merged;
    }

    // 这一次决定要比较的"开的时刻"：只看最近的一段（deferMaxH 小时内）。
    // 更远的不用比：到时候你会再点一次，那时工具会按新数据重新算。
    // 例外：睡觉就在这段时间里开始的话，把醒来那一刻也算进去，因为睡着的时候没法操作，只能在睡前开或者醒来再开
    function decisionChecks(checks, cfg) {
      const cap = Number(cfg.deferMaxH) || 12;
      const wakes = new Set(checks.wake || []);
      let last = 0;
      checks.forEach((c, i) => { if (c <= cap) last = i; });
      if (last + 1 < checks.length && wakes.has(last + 1)) last += 1;
      return checks.slice(0, last + 1);
    }

    class MinHeap {
      constructor(cmp) { this.a = []; this.cmp = cmp; }
      get size() { return this.a.length; }
      push(x) {
        const a = this.a; a.push(x);
        let i = a.length - 1;
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (this.cmp(a[i], a[p]) >= 0) break;
          [a[i], a[p]] = [a[p], a[i]]; i = p;
        }
      }
      pop() {
        const a = this.a; const top = a[0]; const last = a.pop();
        if (a.length) {
          a[0] = last;
          let i = 0;
          for (;;) {
            const l = 2 * i + 1, r = l + 1; let m = i;
            if (l < a.length && this.cmp(a[l], a[m]) < 0) m = l;
            if (r < a.length && this.cmp(a[r], a[m]) < 0) m = r;
            if (m === i) break;
            [a[i], a[m]] = [a[m], a[i]]; i = m;
          }
        }
        return top;
      }
    }

    // ---------- 整理数据 ----------
    // raw: { now(秒), recruiting, planning, completed(已完成 OC，拉不到时为 null), members }
    function buildModel(raw, cfgIn) {
      const cfg = Object.assign({}, DEFAULT_CFG, cfgIn || {});
      const now = raw.now;
      const members = raw.members || [];
      const byId = new Map(members.map((m) => [m.id, m]));
      const nameOf = (id) => (id != null && byId.get(id) ? byId.get(id).name : id == null ? "?" : `#${id}`);
      const current = [...(raw.recruiting || []), ...(raw.planning || [])];
      const logAvailable = Array.isArray(raw.completed);
      const completed = logAvailable ? raw.completed : [];

      // 历史：每个人参加过的 OC（已完成的 + 现在的）
      const hist = new Map();
      const lastEnd = new Map();
      const did78 = new Set();
      const didAny = new Set();
      const addHist = (uid, rec) => { if (!hist.has(uid)) hist.set(uid, []); hist.get(uid).push(rec); };
      let oldestLog = null;
      for (const c of completed) {
        if (c.executed_at) oldestLog = oldestLog === null ? c.executed_at : Math.min(oldestLog, c.executed_at);
        for (const s of c.slots || []) {
          const u = s.user;
          if (!u || u.id == null) continue;
          addHist(u.id, { joinedAt: u.joined_at || 0, executedAt: c.executed_at || null, difficulty: c.difficulty });
          if (c.executed_at) {
            lastEnd.set(u.id, Math.max(lastEnd.get(u.id) || 0, c.executed_at));
            if (c.executed_at >= now - cfg.historyDays * DAY) {
              didAny.add(u.id);
              if (isBig(c.difficulty)) did78.add(u.id);
            }
          }
        }
      }
      for (const c of current) {
        for (const s of c.slots || []) {
          const u = s.user;
          if (u && u.id != null) addHist(u.id, { joinedAt: u.joined_at || 0, executedAt: null, difficulty: c.difficulty });
        }
      }

      // 每个人"上一个 OC 结束 → 进下一个大锅饭"的间隔（小时）
      const gapCache = new Map();
      function gapsOf(uid) {
        if (gapCache.has(uid)) return gapCache.get(uid);
        const h = (hist.get(uid) || []).slice().sort((a, b) => a.joinedAt - b.joinedAt);
        const g = [];
        for (let i = 1; i < h.length; i++) {
          const prev = h[i - 1], next = h[i];
          if (prev.executedAt && next.joinedAt >= prev.executedAt && isBig(next.difficulty)) {
            g.push((next.joinedAt - prev.executedAt) / H);
          }
        }
        gapCache.set(uid, g);
        return g;
      }

      // 现在的 OC
      const allOcs = current.map((c) => {
        const users = (c.slots || []).filter((s) => s.user && s.user.id != null).map((s) => s.user);
        const first = users.slice().sort((a, b) => (a.joined_at || 0) - (b.joined_at || 0))[0];
        return {
          id: c.id, name: c.name, level: c.difficulty, N: (c.slots || []).length, joined: users.map((u) => u.id),
          firstId: first ? first.id : null,
          started: !!c.planning_at,
          qe: c.ready_at ? (c.ready_at - now) / H : null,
        };
      });
      const ocs = allOcs.filter((o) => isBig(o.level));
      // 同名的 OC 用第一个进去的人区分，写成"Cleared for Takeoff（7 级，Arstro 那队）"
      const sameName = {};
      for (const o of ocs) sameName[o.name] = (sameName[o.name] || 0) + 1;
      for (const o of ocs) {
        o.tag = sameName[o.name] > 1 ? (o.firstId != null ? `${nameOf(o.firstId)} 那队` : "还没人进的那队") : "";
        o.full = o.started && o.joined.length === o.N;
        o.blocked = false;
        if (o.full) {
          if (o.qe !== null && o.qe < 0) {
            // 满员但到点没执行：有人卡住（住院、坐牢、在飞）。知道恢复时间就按恢复时间估，不知道（比如在飞）先按半小时估
            let until = 0;
            for (const uid of o.joined) {
              const st = (byId.get(uid) || {}).status || {};
              if (st.until && st.until > now) until = Math.max(until, (st.until - now) / H);
            }
            o.blocked = true;
            o.untilKnown = until > 0;
            o.doneH = until > 0 ? until : 0.5;
            o.blockers = o.joined.map((uid) => byId.get(uid))
              .filter((m) => m && m.status && m.status.state && m.status.state !== "Okay")
              .map((m) => ({ name: m.name, state: m.status.state }));
          } else {
            o.doneH = o.qe;
          }
        }
      }

      // 成员归类
      const inBig = new Set(), inSmall = new Set();
      for (const o of allOcs) for (const uid of o.joined) (isBig(o.level) ? inBig : inSmall).add(uid);
      const norm = (list) => new Set((list || []).map((x) => String(x).trim()).filter(Boolean));
      const manualAdd = norm(cfg.manualAdd), manualRemove = norm(cfg.manualRemove);
      const listed = (set, m) => set.has(String(m.id)) || set.has(m.name);

      const free = [];
      const excluded = { small: [], recruit: [], offline: [], noOc: [], manual: [], unknown: [] };
      for (const m of members) {
        if (inBig.has(m.id)) continue;
        if (inSmall.has(m.id) || m.is_in_oc) { excluded.small.push(m.name); continue; }
        if ((m.days_in_faction ?? 99) < cfg.recruitDays) { excluded.recruit.push(m.name); continue; }
        const lastAct = (m.last_action || {}).timestamp || 0;
        if (now - lastAct > cfg.offlineHours * H) { excluded.offline.push(m.name); continue; }
        if (listed(manualRemove, m)) { excluded.manual.push(m.name); continue; }
        const isPool = logAvailable ? did78.has(m.id) || listed(manualAdd, m) : listed(manualAdd, m);
        if (isPool) {
          const g = gapsOf(m.id);
          free.push({
            id: m.id, name: m.name,
            freeSinceH: lastEnd.has(m.id) ? (now - lastEnd.get(m.id)) / H : null,
            lastActionRel: (m.last_action || {}).relative || "",
            gapH: median(g), samples: g.length,
          });
        } else if (!logAvailable) {
          excluded.unknown.push(m.name);
        } else if (didAny.has(m.id)) {
          excluded.small.push(m.name);
        } else {
          excluded.noOc.push(m.name);
        }
      }
      // 拉不到日志：按手填总人数补上不知道是谁的空闲大锅饭人数
      if (!logAvailable && cfg.fallbackTotal > 0) {
        const extra = Math.max(0, cfg.fallbackTotal - inBig.size - free.length);
        for (let i = 0; i < extra; i++) {
          free.push({ id: null, name: `未知成员${i + 1}`, freeSinceH: null, lastActionRel: "", gapH: null, samples: 0 });
        }
      }

      // 大锅饭本子人数比例（日志 + 现在）
      const sizeCount = {};
      const seen = new Set();
      for (const c of [...completed, ...current]) {
        if (!isBig(c.difficulty) || seen.has(c.id)) continue;
        seen.add(c.id);
        const n = (c.slots || []).length;
        sizeCount[n] = (sizeCount[n] || 0) + 1;
      }
      let totalC = Object.values(sizeCount).reduce((a, b) => a + b, 0);
      const mix = totalC ? sizeCount : { 4: 1, 5: 2, 6: 3 };
      totalC = Object.values(mix).reduce((a, b) => a + b, 0);
      let eN = 0, eLoad = 0;
      for (const [n, c] of Object.entries(mix)) {
        const p = c / totalC, nn = Number(n);
        eN += nn * p; eLoad += (nn * (nn + 1)) / 2 * p;
      }

      return {
        cfg, now, ocs, free, excluded, inBigCount: inBig.size, nameOf, gapsOf, logAvailable,
        checks: buildChecks(now, cfg, ocs.filter((o) => o.full && o.doneH > 0).map((o) => o.doneH)),
        checksWait: buildChecks(now, cfg).waitList,
        logDays: oldestLog ? (now - oldestLog) / DAY : 0,
        sizeMix: { counts: sizeCount, eN, eLoad },
      };
    }

    // 没满员、已开始的 OC：每个空位的截止时间（小时，相对现在）
    // 已经停转的 OC：第一个空位现在就要人，后面的空位从现在起每 24 小时一个
    function deadlinesOf(o) {
      const out = [];
      if (!o.started || o.full) return out;
      const base = Math.max(o.qe, 0);
      for (let i = 0; i < o.N - o.joined.length; i++) out.push(i === 0 ? o.qe : base + 24 * i);
      return out;
    }

    // ---------- 统计面板 ----------
    function computeStats(model) {
      const cfg = model.cfg;
      const level = (lvl) => {
        const os = model.ocs.filter((o) => lvl === "all" || o.level === lvl);
        const sizes = {};
        for (const o of os) sizes[o.N] = (sizes[o.N] || 0) + 1;
        const filled = os.reduce((s, o) => s + o.joined.length, 0);
        const total = os.reduce((s, o) => s + o.N, 0);
        return {
          teams: os.length, filled, total, empty: total - filled,
          need24: os.reduce((s, o) => s + deadlinesOf(o).filter((d) => d <= 24).length, 0),
          stalled: os.filter((o) => o.started && !o.full && o.qe !== null && o.qe < 0).length,
          notStarted: os.filter((o) => !o.started).length,
          fullPlanning: os.filter((o) => o.full && !o.blocked).length,
          blocked: os.filter((o) => o.blocked).length,
          sizes,
        };
      };
      const fullOcs = model.ocs.filter((o) => o.full).sort((a, b) => a.doneH - b.doneH);
      const tNext = fullOcs.length ? fullOcs[0].doneH : null;
      const unstarted = model.ocs.filter((o) => !o.started).length;
      const allDeadlines = model.ocs.flatMap(deadlinesOf);
      // 剩余人力：到下一批人出来之前，空着的人减去现有 OC 要的人（已刷出没人进的也算要 1 人）
      const horizon = tNext !== null ? tNext : 24;
      const needStalled = model.ocs.filter((o) => o.started && !o.full && o.qe !== null && o.qe < 0).length;
      const needUpcoming = allDeadlines.filter((d) => d >= 0 && d < horizon).length;
      const needBeforeNext = needStalled + needUpcoming + unstarted;
      const windows = [24, 48, 72].map((w) => {
        const out = fullOcs.filter((o) => o.doneH <= w).reduce((s, o) => s + o.N, 0);
        const need = allDeadlines.filter((d) => d <= w).length + unstarted;
        return { w, out, need, surplus: model.free.length + out - need };
      });
      const pool = model.inBigCount + model.free.length;
      const { eN, eLoad } = model.sizeMix;
      const theoretical = eLoad > 0 ? (pool * eN) / eLoad : null;
      return {
        levels: { 7: level(7), 8: level(8), all: level("all") },
        nextList: fullOcs.slice(0, 3), tNext, unstarted,
        needBeforeNext, needStalled, needUpcoming, horizon, remaining: model.free.length - needBeforeNext,
        windows,
        capacity: {
          current: model.ocs.length, pool, theoretical,
          safe: theoretical ? Math.round(theoretical * cfg.safeRatio) : null,
        },
      };
    }

    // ---------- 逐事件模拟 ----------
    // k > 0：再开 k 个；k < 0：假设已刷出没人进的少 |k| 个（用来判断是不是已经开多了）
    // delayOf(uid)：这个人从 OC 出来后多久进下一个（小时）
    // openAt：新开的 OC 在多少小时后才开出来（0 = 现在就开）。在这之前新 OC 不存在，空着的人先补现有的位置
    // extra：{ n, at }，再追加一批 n 个，在 at 小时后开出来（用来预估"下一个"什么时候开）
    function simulate(model, k, delayOf, openAt = 0, extra = null, horizon = 400) {
      const cfg = model.cfg;
      const ocs = [];
      let removed = 0;
      for (const o of model.ocs) {
        if (!o.started && k < 0 && removed < -k) { removed++; continue; }
        ocs.push({
          src: o, name: o.name, level: o.level, N: o.N, j: o.joined.length, mem: o.joined.slice(),
          started: o.started, qe: o.full ? o.doneH : o.qe, done: false, isNew: false,
        });
      }
      for (let i = 0; i < Math.max(0, k); i++) {
        ocs.push({ src: null, name: `新${i + 1}`, level: null, N: cfg.newSize, j: 0, mem: [], started: false, qe: null, done: false, isNew: true, batch: 0, availAt: openAt });
      }
      // extra 可以是一个 { n, at }，也可以是一串；每一项可以带 batch（默认 1），batch 2 表示之前已经定下的追加
      let extraNo = 0;
      for (const ex of extra ? (Array.isArray(extra) ? extra : [extra]) : []) {
        for (let i = 0; i < (ex.n || 0); i++) {
          extraNo += 1;
          ocs.push({ src: null, name: `加开${extraNo}`, level: null, N: cfg.newSize, j: 0, mem: [], started: false, qe: null, done: false, isNew: true, batch: ex.batch || 1, availAt: ex.at });
        }
      }
      // 新 OC 开出来的时刻（大于 0 的），没位置可进的人等到下一个开出来的时刻再找一次
      const openTimes = [...new Set(ocs.filter((o) => o.isNew && o.availAt > 1e-9).map((o) => o.availAt))].sort((x, y) => x - y);
      // 人出来时没有位置可进，就在外面空等到 OC 官下一次能操作的时刻（假设那时会开）。
      // 现在这一刻已经在看面板，所以"不开"的话，下一次是 checks 里 0 之后的那个
      // 没位置的人等到的是醒着的定期检查时刻，不包括队伍结束的时刻（那些只是决策候选）
      const checks = model.checksWait && model.checksWait.length ? model.checksWait : model.checks && model.checks.length ? model.checks : [0];
      const nextCheck = (a) => {
        for (const c of checks) if (c >= a - 1e-9 && c > 1e-9) return c;
        return a;
      };
      const planH = cfg.planHorizonH || 36;

      const heap = new MinHeap((a, b) => a.t - b.t || a.seq - b.seq);
      let seq = 0;
      const R = { k, openAt: k > 0 ? openAt : 0, wait: 0, stall: 0, stalls: [], cur: [], newJoins: 0, joinsBy: [0, 0, 0], noSlot: [], joins: [] };

      const checkFull = (o) => {
        if (o.started && o.j === o.N && !o.done) {
          o.done = true;
          const from = { name: o.name, level: o.level, tag: o.src ? o.src.tag : "", isNew: o.isNew, N: o.N };
          for (let i = 0; i < o.N; i++) {
            const uid = i < o.mem.length ? o.mem[i] : null;
            heap.push({ t: o.qe + delayOf(uid), seq: seq++, kind: "fut", uid, from });
          }
        }
      };
      const join = (o, a, uid) => {
        if (!o.started) {
          o.started = true; o.j = 1; o.qe = a + 24;
        } else {
          if (a > o.qe) {
            const st = Math.max(o.qe, 0);
            const cost = o.j * (a - st);
            R.stall += cost;
            // 已经停了的时间（o.qe < 0 的部分）算过去的，不计入浪费，只在文案里注明
            if (cost > 0.3) R.stalls.push({ name: o.name, level: o.level, isNew: o.isNew, tag: o.src ? o.src.tag : "", start: st, end: a, inside: o.j, cost, before: o.qe < 0 ? -o.qe : 0 });
            o.qe = a + 24;
          } else {
            o.qe += 24;
          }
          o.j += 1;
        }
        o.mem.push(uid);
        if (o.isNew) { R.newJoins += 1; R.joinsBy[o.batch] += 1; }
        checkFull(o);
      };
      // 成员插件的顺序：停转的先补（最早截止的优先），再开招募中没人进的，再按截止时间补进行中的
      const pick = (a) => {
        let best = null;
        for (const o of ocs) {
          if (o.done) continue;
          if (o.isNew && a < o.availAt - 1e-9) continue;
          let p, d;
          if (!o.started) { p = 1; d = a; }
          else if (o.j < o.N) { d = o.qe; p = d < a ? 0 : 2; }
          else continue;
          const kd = p === 1 ? 0 : d;
          if (!best || p < best.p || (p === best.p && kd < best.kd)) best = { p, kd, o, d };
        }
        return best;
      };

      for (const o of ocs) checkFull(o);
      for (const f of model.free) {
        const since = f.freeSinceH == null ? 1e9 : f.freeSinceH;
        heap.push({ t: Math.max(0, delayOf(f.id) - since), seq: seq++, kind: "cur", uid: f.id, freeName: f.name });
      }
      while (heap.size) {
        const ev = heap.pop();
        const a = ev.t;
        if (a > horizon) break;
        // 这个人之前已经在外面空等了多久（第一次没位置、等到新 OC 开出来再来找位置的情况）
        const outside = ev.origin == null ? 0 : a - ev.origin;
        const b = pick(a);
        if (!b) {
          // 还有新 OC 没开出来：等到下一个开出来的时刻再找一次
          const nextOpen = openTimes.find((t) => t > a + 1e-9);
          if (nextOpen !== undefined) {
            heap.push({ t: nextOpen, seq: seq++, kind: ev.kind, uid: ev.uid, freeName: ev.freeName, from: ev.from, origin: ev.origin == null ? a : ev.origin });
            continue;
          }
          // 往后看的范围之外，这次决定管不着，不算空等
          const first = ev.origin == null ? a : ev.origin;
          if (first <= planH) {
            const w = outside + Math.max(0, nextCheck(a) - a);
            R.wait += w;
            R.noSlot.push({ t: first, wakeAt: a + Math.max(0, nextCheck(a) - a), kind: ev.kind, uid: ev.uid, name: ev.freeName, from: ev.from || null, waitH: w });
            if (ev.kind === "cur") R.cur.push({ name: ev.freeName, action: "wait", waitH: w });
          }
          continue;
        }
        const inW = Math.max(0, b.d - a);
        if (ev.kind === "cur") {
          const w = outside + inW;
          R.wait += w;
          R.cur.push({
            name: ev.freeName, waitH: w, at: a,
            action: !b.o.started ? (b.o.isNew ? "openNew" : "openSpawned") : b.d < 0 ? "fillStalled" : "fill",
            ocName: b.o.name, level: b.o.level, tag: b.o.src ? b.o.src.tag : "", slotNo: b.o.started ? b.o.j + 1 : 1, deadline: b.d,
          });
        } else {
          // 之后才出来的人：之前在外面空等的要算；进了位置以后在 OC 里排队的等待不算（那是之后那次决定的事）。
          // 不算进总数，是因为一算，开得越多越省，会一直建议多开
          R.wait += outside;
        }
        // 每个人最后进了哪个位置、干等了多久，用来预估"下一个 OC 什么时候开"的好处
        R.joins.push({
          uid: ev.uid, kind: ev.kind, name: ev.freeName, from: ev.from || null,
          t: ev.origin == null ? a : ev.origin, joinAt: a, wait: outside + inW, inWait: inW, d: b.d,
          ocName: b.o.name, level: b.o.level, tag: b.o.src ? b.o.src.tag : "", slotNo: b.o.started ? b.o.j + 1 : 1,
          isNew: !!b.o.isNew, batch: b.o.batch,
        });
        join(b.o, a, ev.uid);
      }
      // 模拟结束时还没补上的停转：人手用光了就不会再有人进来，停转要自己记到往后看范围的末尾，不然会漏算
      for (const o of ocs) {
        if (o.done || !o.started || o.j >= o.N || o.qe == null || o.qe >= planH) continue;
        const st = Math.max(o.qe, 0);
        const cost = o.j * (planH - st);
        R.stall += cost;
        if (cost > 0.3) R.stalls.push({ name: o.name, level: o.level, isNew: o.isNew, tag: o.src ? o.src.tag : "", start: st, end: planH, inside: o.j, cost, before: o.qe < 0 ? -o.qe : 0, unfilled: true });
      }
      R.total = R.wait + R.stall;
      return R;
    }

    // ---------- 推荐 ----------
    function profilesOf(model) {
      const cfg = model.cfg;
      const [b0, b1, b2] = cfg.buffers;
      const descOf = (b) => (b === 0 ? "人从 OC 出来后马上进下一个" : `人从 OC 出来后 ${b} 小时内进下一个`);
      const personal = (uid) => {
        if (uid == null) return b1;
        const g = model.gapsOf(uid);
        return g.length >= 2 ? median(g) : b1;
      };
      return [
        { key: "aggr", title: "激进型", buffer: b0, desc: descOf(b0), delay: () => b0 },
        { key: "mid", title: "中间型", buffer: b1, desc: descOf(b1), delay: () => b1 },
        { key: "cons", title: "保守型", buffer: b2, desc: descOf(b2), delay: () => b2 },
        {
          key: "hist", title: "按个人历史", buffer: null,
          desc: `每个人按自己历史上出来后多久进下一个大锅饭（中位数）算，记录少于 2 次的按中间型 ${b1} 小时算`,
          delay: personal,
        },
      ];
    }

    // 对每个数量 k，在 OC 官每个能操作的时刻 τ 各模拟一遍"在 τ 开 k 个"，取最省的；
    // 差不多（在容差内）时取最早的，因为停转是没人加造成的，空转才是 OC 官不开造成的
    function recommendOne(model, profile) {
      const cfg = model.cfg;
      const allChecks = model.checks && model.checks.length ? model.checks : [0];
      const checks = decisionChecks(allChecks, cfg);
      const u = model.ocs.filter((o) => !o.started).length;
      const rows = new Map();
      for (let k = -u; k <= 0; k++) rows.set(k, simulate(model, k, profile.delay, 0));
      for (let k = 1; k <= cfg.maxNew; k++) {
        const byTau = checks.map((tau) => simulate(model, k, profile.delay, tau));
        // 新开的 OC 一个人都没进（开得太晚，等于没开）的不算数，不然会和"不开"混在一起
        const valid = byTau.map((x, i) => i).filter((i) => byTau[i].newJoins > 0);
        let idx = 0;
        if (valid.length) {
          const minT = Math.min(...valid.map((i) => byTau[i].total));
          idx = valid.find((i) => byTau[i].total <= minT + Math.max(2, minT * 0.03));
        }
        const row = byTau[idx];
        // 现在就开的结果，用来在文案里对比；以及这之后 OC 官下一次能操作的时刻
        row.atNow = byTau[0];
        // 开的时刻之后，最近一次睡觉前你最晚能操作到什么时候，以及醒来的时刻
        row.lastChance = null;
        for (const w of allChecks.wake || []) {
          if (allChecks[w] > checks[idx] + 1e-9) {
            if (allChecks[w - 1] - checks[idx] <= 14) row.lastChance = { at: allChecks[w - 1], wake: allChecks[w] };
            break;
          }
        }
        rows.set(k, row);
      }
      let best = 0;
      for (let k = 1; k <= cfg.maxNew; k++) if (r0(rows.get(k).total) < r0(rows.get(best).total)) best = k;
      const tol = (t) => Math.max(3, t * 0.05);
      // 已刷出没人进的是不是偏多：少几个明显更省
      let fewer = null;
      for (let k = -1; k >= -u; k--) {
        const t = rows.get(k).total, t0 = rows.get(0).total;
        if (best === 0 && t < t0 - tol(t0) && (fewer === null || t < rows.get(fewer).total)) fewer = k;
      }
      // 两个方案差不多
      let near = null;
      for (const k of [best - 1, best + 1]) {
        if (k < 0 || k > cfg.maxNew) continue;
        const diff = rows.get(k).total - rows.get(best).total;
        if (diff <= tol(rows.get(best).total) && (near === null || diff < near.diff)) near = { k, diff };
      }
      const shortage = rows.get(0).stall > 24;
      const rec = { profile, best, at: rows.get(best).openAt, rows, fewer, near, shortage, unstarted: u };
      rec.plan = planStaged(model, profile);
      // 分批方案要开新的，就不再提示"已刷出的偏多"，两句话会打架
      if (rec.plan.total > 0) rec.fewer = null;
      return rec;
    }

    // 分批开：从"什么都不开"出发，一次加 1 个，每一步找最早的"值得开"的时刻。
    // 值得开 = 进这个新 OC 的人合计少干等的时间（包括进了 OC 以后排队等的时间），减去多出来的停转，
    // 净省 ≥ nextMinGain 人·时。
    // 同一时刻开的合并成"开几个"；后面的批次默认前一批已经有人进了才开
    function planStaged(model, profile) {
      const cfg = model.cfg;
      const step = Math.max(0.5, Number(cfg.checkEvery) || 2);
      const rawChecks = decisionChecks(model.checks && model.checks.length ? model.checks : [0], cfg);
      // 滑动窗口：从现在起 checkEvery 小时内需要开的，就现在开。下一次看面板可能已经晚了
      const mapped = [...new Set(rawChecks.map((t) => (t <= step + 1e-9 ? 0 : t)))];
      // OC 官选了"暂时不开"：现在这个窗口里不再推荐，只看更晚的时刻
      const checks = cfg.skipNow ? mapped.filter((t) => t > 1e-9) : mapped;
      const minGain = Number(cfg.nextMinGain) || 8;
      const maxOpens = Math.max(1, Number(cfg.planMaxOpens) || 6);
      const maxPerBatch = Math.max(1, Number(cfg.maxPerBatch) || 2);
      const maxEmptyOcs = Number(cfg.maxEmptyOcs) || 2;
      const unstarted = model.ocs.filter((o) => !o.started).length;
      const waitMap = (R) => {
        const m = new Map();
        for (const j of R.joins) m.set(j.uid, j.wait);
        for (const x of R.noSlot) m.set(x.uid, x.waitH);
        return m;
      };
      const steps = [];
      const prev = [];
      let cur = simulate(model, 0, profile.delay, 0, prev);
      let lastAt = -1;
      let firstBest = { gain: 0, extra: 0 };
      let used = 0;
      for (let s = 0; used < maxOpens && s < maxOpens; s++) {
        const bw = waitMap(cur);
        const bwIn = new Map();
        for (const j of cur.joins) bwIn.set(j.uid, j.inWait);
        for (const x of cur.noSlot) bwIn.set(x.uid, 0);
        let pick = null;
        for (const tau of checks) {
          if (tau < lastAt - 1e-9) continue;
          // 在 tau 这个时刻一次开 1~3 个各算一遍。只开 1 个可能不够：第 1 个单独看省得少，
          // 但开 2 个一起才能让人有地方去，所以一起比较
          const opts = [];
          // 一批最多 maxPerBatch 个；现在这一批还要把已经刷出、没人进的算上，一共不超过 maxEmptyOcs 个，
          // 不然会有一堆空 OC 等人，凑不满就停转。后面的批次默认前一批已经有人进了
          const sameTime = prev.filter((x) => Math.abs(x.at - tau) < 1e-9).reduce((s, x) => s + x.n, 0);
          // 严格：每个 OC 单独算，单独开这一个的净省就要够门槛。不再把几个凑在一起算
          const cap = Math.min(1, maxPerBatch - sameTime, maxOpens - used, tau <= 1e-9 ? maxEmptyOcs - unstarted - sameTime : maxPerBatch);
          for (let n = 1; n <= cap; n++) {
            const R = simulate(model, 0, profile.delay, 0, prev.concat([{ n, at: tau, batch: 1 }]));
            const joiners = [];
            // 好处 = 模型已经记账的空转少了多少 + 之后才出来的人在 OC 里少排了多久的队（这部分模型不记账，这里单独算）。
            // 只算 deferMaxH 小时内出来的人：更晚出来的人，到时候再点一次重新算，
            // 不然每多开一个都能让很久以后才出来的人少等，会一直建议多开
            let gain = cur.wait - R.wait;
            for (const j of R.joins) {
              if (!j.isNew || j.batch !== 1 || j.t > Number(cfg.deferMaxH || 12)) continue;
              const g = Math.max(0, (bw.has(j.uid) ? bw.get(j.uid) : j.wait) - j.wait);
              if (j.kind !== "cur") gain += Math.max(0, (bwIn.has(j.uid) ? bwIn.get(j.uid) : j.inWait) - j.inWait);
              joiners.push({ from: j.from, t: j.t, base: bw.get(j.uid), wait: j.wait, gain: g });
            }
            const extra = Math.max(0, R.stall - cur.stall);
            opts.push({ n, gain, extra, net: gain - extra, joiners });
            if (s === 0 && (firstBest.gain === 0 || gain - extra > firstBest.gain - firstBest.extra)) firstBest = { gain, extra };
          }
          // 选最少的、净省够的那个数量；再多开 1 个，只有它自己又多省 minGain/2 以上才加
          let ci = opts.findIndex((o) => o.net >= minGain);
          if (ci < 0) continue;
          while (ci + 1 < opts.length && opts[ci + 1].net - opts[ci].net >= minGain / 2) ci += 1;
          pick = { tau, n: opts[ci].n, gain: opts[ci].gain, extra: opts[ci].extra, joiners: opts[ci].joiners };
          break;
        }
        if (!pick) break;
        steps.push(pick);
        used += pick.n;
        lastAt = pick.tau;
        prev.push({ n: pick.n, at: pick.tau, batch: 2 });
        cur = simulate(model, 0, profile.delay, 0, prev);
      }
      const groups = [];
      for (const s of steps) {
        let g = groups.find((x) => Math.abs(x.tau - s.tau) < 1e-9);
        if (!g) { g = { tau: s.tau, n: 0, gain: 0, extra: 0, joiners: [] }; groups.push(g); }
        g.n += s.n;
        g.gain += s.gain;
        g.extra += Math.max(0, s.extra);
        g.joiners.push(...s.joiners);
      }
      for (const g of groups) g.joiners = g.joiners.sort((a, b) => b.gain - a.gain).slice(0, 2);
      const nowGroup = groups.find((g) => g.tau <= 1e-9);
      const nowN = nowGroup ? nowGroup.n : 0;
      const later = groups.filter((g) => g.tau > 1e-9).map((g) => ({ n: g.n, at: g.tau, batch: 2 }));
      const R = simulate(model, nowN, profile.delay, 0, later);
      return {
        groups, total: used, nowN, lastAt: groups.length ? groups[groups.length - 1].tau : 0,
        R, bestGain: firstBest.gain, bestExtra: firstBest.extra, baseTotal: simulate(model, 0, profile.delay, 0).total,
      };
    }

    // 卡片标题和副标题
    function planText(model, plan) {
      const clk = (h) => fmtClock(model.now + h * H);
      // 摸鱼规划：现在不用开的时候，下一次要开大概在什么时候，在这之前不用看 OC。
      // 要开的时刻 tau 前 checkEvery 小时这个窗口里你就该来看了，所以安心摸鱼到 tau - checkEvery
      const step = Math.max(0.5, Number(model.cfg.checkEvery) || 2);
      const cap = Number(model.cfg.deferMaxH) || 12;
      let rest = "";
      // 摸鱼到什么时候（相对现在的小时数），暂缓时用它定"暂缓到几点"
      let restUntil = null;
      if (!plan.total) {
        restUntil = cap;
        rest = `往后 ${cap} 小时（到 ${clk(cap)}）预计都不用开，可以摸鱼。之后以点"刷新"重新算为准`;
      } else if (!plan.nowN) {
        const g0 = plan.groups[0];
        restUntil = Math.max(0, g0.tau - step);
        const j = (g0.joiners || []).find((x) => x.from);
        const why = j
          ? `。原因：${clk(j.t)} ${j.from.name}${j.from.tag ? `（${j.from.tag}）` : ""} 结束放出人，${j.base != null ? `其中有人不开的话要干等约 ${fmtDur(j.base)}` : "其中有人没有合适的位置"}；比这更早开，新 OC 会先空着等人`
          : `。原因：这时候开能让大家少干等约 ${r0(g0.gain)} 人·时`;
        rest = `可以摸鱼到 ${clk(restUntil)}：${clk(g0.tau)} 之前要开 ${g0.n} 个，这之前不用看 OC${why}`;
      }
      if (!plan.total) return { head: "不要再开", sub: "", rest, restUntil };
      const gs = plan.groups;
      if (gs.length === 1) {
        return { head: gs[0].tau > 1e-9 ? `${clk(gs[0].tau)} 再开 ${gs[0].n} 个` : `现在再开 ${gs[0].n} 个`, sub: "", rest, restUntil };
      }
      return {
        head: `预估 ${clk(plan.lastAt)} 之前总共要再开 ${plan.total} 个，${plan.nowN ? `现在建议开 ${plan.nowN} 个` : "现在先别开"}`,
        sub: `分批：${gs.map((g) => `${g.tau > 1e-9 ? clk(g.tau) : "现在"} ${g.n} 个`).join(" → ")}`,
        rest,
        restUntil,
      };
    }

    function recommend(model) {
      return profilesOf(model).map((p) => recommendOne(model, p));
    }

    // ---------- 原因文案（文档 11.2） ----------
    function buildCopy(model, stats, rec) {
      const now = model.now;
      const clock = (h) => fmtClock(now + h * H);
      // 结束时间和开始在同一天时，只写时:分
      const span = (a, b) => {
        const s = clock(a), e = clock(b);
        return s.slice(0, 5) === e.slice(0, 5) ? `${s} 到 ${e.slice(6)}` : `${s} 到 ${e}`;
      };
      const lab = (name, level, isNew, ...extra) => (isNew ? name : `${name}（${[`${level} 级`, ...extra.filter(Boolean)].join("，")}）`);
      const p = rec.profile;
      const plan = rec.plan;
      const r = plan.R;
      const T = [];
      T.push(`【${p.title}】${plan.total ? planText(model, plan).head : "现在不要再开"}`);
      const cfg = model.cfg;
      const sleepTxt = Number(cfg.sleepStart) !== Number(cfg.sleepEnd)
        ? `按你的作息算：${pad(Number(cfg.sleepStart))}:00~${pad(Number(cfg.sleepEnd))}:00 睡觉，醒着大约每 ${cfg.checkEvery} 小时看一次。`
        : "按你随时都能看面板算。";
      T.push(`假设${p.desc}。${sleepTxt}`);
      const unstartedOcs = model.ocs.filter((o) => !o.started);
      if (unstartedOcs.length) {
        T.push(`已经刷出 ${unstartedOcs.length} 个还没人进的大锅饭（${unstartedOcs.map((o) => lab(o.name, o.level)).join("、")}），会先被开掉，"再开"不含它。`);
      }
      T.push("");
      if (model.free.length) {
        const freeTxt = model.free.map((f) => {
          if (f.freeSinceH == null) return `${f.name}`;
          return f.freeSinceH < 1 ? `${f.name}（刚出来）` : `${f.name}（已空 ${r0(f.freeSinceH)} 小时）`;
        });
        T.push(`现在空着 ${model.free.length} 人：${freeTxt.join("、")}`);
        for (const c of r.cur) {
          let what;
          if (c.action === "wait") what = "没有位置可进，要等你下一次开新的";
          else if (c.action === "openNew") what = `开新的（${c.ocName}）`;
          else if (c.action === "openSpawned") what = `开已刷出的 ${lab(c.ocName, c.level)}`;
          else if (c.action === "fillStalled") what = `补 ${lab(c.ocName, c.level, false, c.tag, `已停转 ${fmtDur(-c.deadline)}`)}`;
          else what = `补 ${lab(c.ocName, c.level, c.level == null, c.tag)}第 ${c.slotNo} 个位置，最晚 ${clock(c.deadline)} 要进`;
          const waitTxt = c.waitH >= 1 ? `，要干等约 ${r0(c.waitH)} 小时` : "";
          T.push(`· ${c.name} → ${what}${waitTxt}`);
        }
      } else {
        T.push("现在没有空着的大锅饭人手。");
      }
      T.push("");
      if (stats.nextList.length) {
        T.push("接下来最快出来的队");
        for (const o of stats.nextList) {
          const people = o.joined.map((uid) => model.nameOf(uid)).join("、");
          if (o.blocked) {
            const who = (o.blockers || []).map((b) => `${b.name}（${STATE_CN[b.state] || b.state}）`).join("、") || "有人没准备好";
            const est = o.untilKnown ? `按恢复时间算 ${clock(o.doneH)} 结束` : "恢复时间不知道，先按半小时后结束算";
            T.push(`· ${lab(o.name, o.level, false, o.tag)}：到点没执行，卡在 ${who}，${est}，放出 ${o.N} 人：${people}`);
          } else {
            T.push(`· ${lab(o.name, o.level, false, o.tag)}，${clock(o.doneH)} 结束（${fmtDur(o.doneH)}后），放出 ${o.N} 人：${people}`);
          }
        }
        T.push("");
      }
      if (r.stalls.length) {
        T.push(`计划内停转（共 ${r0(r.stall)} 人·时）`);
        const top = [...r.stalls].sort((a, b) => b.cost - a.cost).slice(0, 4);
        for (const s of top) {
          const beforeTxt = s.before >= 0.5 ? `（之前已停 ${fmtDur(s.before)}，不算在内）` : "";
          const whenTxt = s.unfilled ? `${clock(s.start)} 起一直没人补（算到 ${clock(s.end)}）` : span(s.start, s.end);
          T.push(`· ${lab(s.name, s.level, s.isNew, s.tag)}：${whenTxt}，停 ${fmtDur(s.end - s.start)}${beforeTxt}，里面 ${s.inside} 人，${Math.max(1, r0(s.cost))} 人·时`);
        }
        if (r.stalls.length > 4) T.push(`· 另有 ${r.stalls.length - 4} 段较短的停转`);
      } else {
        T.push("预计不会停转。");
      }
      if (rec.shortage) {
        T.push("");
        T.push("人手偏紧");
        const nextTxt = stats.tNext != null ? `，最快一批人 ${clock(stats.tNext)} 才出来` : "";
        T.push(`· 即使不再开，也会停转 ${r0(rec.rows.get(0).stall)} 人·时${nextTxt}。这种情况下主要是缺人，开几个是次要的。`);
      }
      if (rec.fewer !== null) {
        T.push("");
        T.push("已刷出的偏多");
        T.push(`· 已经刷出、还没人进的大锅饭有 ${rec.unstarted} 个。按这一套算，其中 ${-rec.fewer} 个先别让人进，等下一批人出来再开，能少浪费约 ${r0(rec.rows.get(0).total - rec.rows.get(rec.fewer).total)} 人·时。新的先别开。`);
      }
      // 怎么分批开，以及为什么
      T.push("");
      T.push("怎么分批开");
      const restTxt = planText(model, plan).rest;
      if (restTxt) T.push(`· 摸鱼规划：${restTxt}。到点前新刷出 OC 或有人退帮，结论会变，别错过点刷新。`);
      if (!plan.total) {
        T.push(`· 往后 ${cfg.planHorizonH} 小时预计不需要再开。`);
        if (rec.shortage) {
          T.push("· 原因：人手不够，不是位置不够。多开只会让更多位置没人加。");
        } else if (plan.bestExtra >= 1) {
          T.push(`· 原因：多开 1 个最多让大家少干等约 ${r0(plan.bestGain)} 人·时，但会多停转约 ${r0(plan.bestExtra)} 人·时，净省不到 ${cfg.nextMinGain} 人·时，不划算。`);
        } else {
          T.push(`· 原因：这段时间出来的人，现有 OC 里都有快到截止、能马上用上的位置，多开 1 个最多只能少干等约 ${r0(plan.bestGain)} 人·时（低于 ${cfg.nextMinGain} 人·时），不值得。`);
        }
      } else {
        T.push(`· ${planText(model, plan).head}。`);
        plan.groups.forEach((g, i) => {
          T.push(`· 第 ${i + 1} 批：${g.tau > 1e-9 ? `${clock(g.tau)} ` : "现在"}开 ${g.n} 个，合计让大家少干等约 ${r0(g.gain)} 人·时，新增停转约 ${r0(g.extra)} 人·时。`);
          const shown = g.joiners.filter((j) => j.gain >= 0.5);
          if (!shown.length) T.push("  原因：不开的话，有人没有合适的位置，要在外面空等到你下一次能操作。");
          for (const j of shown) {
            const src = j.from ? `${clock(j.t)} ${lab(j.from.name, j.from.level, j.from.isNew, j.from.tag)} 结束，放出的人里有一位` : "现在空着的人里有一位";
            const baseTxt = j.base != null ? `不开的话要干等约 ${fmtDur(j.base)}` : "不开的话进不了合适的位置";
            T.push(`  原因：${src}，${baseTxt}；开了的话约 ${fmtDur(j.wait)}后就能开始，少等约 ${fmtDur(j.gain)}。`);
          }
        });
        if (plan.groups.length > 1) T.push("· 第 2 批起，等前一批已经有人进了再开。点刷新会按最新的进人情况重算。");
        else T.push("· 这是预估：前面的位置补得比预计快或慢，会变。点刷新会按新数据重算。");
      }
      if (p.key === "hist") {
        T.push("");
        T.push("· 每个人的记录只有几次，中位数不一定稳，可以对照三套余量一起看。");
      }
      return T.join("\n");
    }

    return { DEFAULT_CFG, buildModel, buildChecks, decisionChecks, planText, computeStats, simulate, recommend, buildCopy, fmtClock, fmtDur, median };
  })();

  // Node 里只导出核心，方便测试（Tampermonkey 里有 GM_xmlhttpRequest，不会走到这里）
  if (typeof module !== "undefined" && module.exports && typeof GM_xmlhttpRequest === "undefined") {
    module.exports = OcCore;
    return;
  }

  // ==================== 页面部分 ====================
  startUI(OcCore);

  function startUI(core) {
    const KEY_STORE = "sho_api_key";
    const CFG_STORE = "sho_cfg";
    const CACHE_STORE = "sho_completed_cache";
    const PROFILE_STORE = "sho_profile";
    const SKIP_STORE = "sho_skip";
    const API = "https://api.torn.com/v2/";

    // 进页面不拉数据：activated 为 false 时只显示一条标题栏，点"加载数据"才请求 Torn API
    const state = {
      raw: null, fetchedAt: null, loading: false, error: null, warn: null,
      openReason: new Set(), showFree: false, showSettings: false,
      activated: false, collapsed: false,
      // 当前看哪一套开法（下拉选择，记在本地）
      profileKey: GM_getValue(PROFILE_STORE, "hist") || "hist",
      // OC 官选了"暂时不开"之后，到这个时间（秒）前不再推荐现在要开的，只显示下一次要关注的时间
      skipUntil: Number(GM_getValue(SKIP_STORE, 0)) || 0,
    };
    const skipActive = () => state.skipUntil > Date.now() / 1000;

    const getCfg = () => Object.assign({}, core.DEFAULT_CFG, GM_getValue(CFG_STORE, {}) || {});
    const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    const r0 = (x) => Math.round(x);

    // ---------- Torn API ----------
    const ERR = {
      2: "API key 不对", 5: "请求太频繁，过一分钟再试", 7: "没有帮派 API 权限，需要帮派给你的职位开 API 权限",
      8: "IP 被 Torn 暂时封了", 9: "Torn API 暂时关闭", 13: "key 因为长期不上线被停用",
      16: "key 的权限级别不够", 18: "key 被暂停了",
    };
    function apiGet(urlOrPath) {
      const key = GM_getValue(KEY_STORE, "");
      if (!key) return Promise.reject(new Error("还没填 API key"));
      const url = urlOrPath.startsWith("http") ? urlOrPath : API + urlOrPath;
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          method: "GET", url, timeout: 20000,
          headers: { Authorization: "ApiKey " + key, Accept: "application/json" },
          onload: (res) => {
            let data;
            try { data = JSON.parse(res.responseText); } catch (e) { reject(new Error(`返回的不是 JSON（HTTP ${res.status}）`)); return; }
            if (data && data.error) {
              const code = data.error.code;
              reject(Object.assign(new Error(ERR[code] || `Torn API 错误 ${code}：${data.error.error}`), { code }));
              return;
            }
            resolve(data);
          },
          onerror: () => reject(new Error("网络请求失败")),
          ontimeout: () => reject(new Error("请求超时")),
        });
      });
    }
    async function fetchAll(path, maxPages = 3) {
      let url = path, all = [];
      for (let i = 0; i < maxPages && url; i++) {
        const data = await apiGet(url);
        all = all.concat(data.crimes || data.members || []);
        url = data._metadata && data._metadata.links && data._metadata.links.next;
      }
      return all;
    }
    // 已完成的 OC 存在本地，慢慢攒，翻页最多 3 页
    const slim = (c) => ({
      id: c.id, name: c.name, difficulty: c.difficulty, status: c.status,
      executed_at: c.executed_at, ready_at: c.ready_at, planning_at: c.planning_at,
      slots: (c.slots || []).map((s) => ({ user: s.user ? { id: s.user.id, joined_at: s.user.joined_at } : null })),
    });
    async function fetchCompleted(cfg) {
      const nowS = Date.now() / 1000;
      const cache = GM_getValue(CACHE_STORE, {}) || {};
      let url = "faction/crimes?cat=completed";
      for (let page = 0; page < 3 && url; page++) {
        const data = await apiGet(url);
        for (const c of data.crimes || []) cache[c.id] = slim(c);
        const times = Object.values(cache).map((c) => c.executed_at).filter(Boolean);
        if (times.length && Math.min(...times) <= nowS - cfg.historyDays * 86400) break;
        url = data._metadata && data._metadata.links && data._metadata.links.next;
      }
      const keepFrom = nowS - Math.max(60, cfg.historyDays * 2) * 86400;
      for (const id of Object.keys(cache)) if ((cache[id].executed_at || 0) < keepFrom) delete cache[id];
      GM_setValue(CACHE_STORE, cache);
      return Object.values(cache);
    }

    async function refresh() {
      if (state.loading) return;
      if (!GM_getValue(KEY_STORE, "")) { render(); return; }
      state.activated = true; state.collapsed = false;
      state.loading = true; state.error = null; state.warn = null; render();
      const cfg = getCfg();
      try {
        const [recruiting, planning, members] = await Promise.all([
          fetchAll("faction/crimes?cat=recruiting"), fetchAll("faction/crimes?cat=planning"), fetchAll("faction/members", 1),
        ]);
        let completed = null;
        try { completed = await fetchCompleted(cfg); }
        catch (e) { state.warn = `拉不到已完成的 OC 记录（${e.message}），谁能做大锅饭只能靠手动名单和手填总人数。`; }
        state.raw = { recruiting, planning, completed, members };
        state.fetchedAt = Date.now();
      } catch (e) {
        state.error = e.message;
      }
      state.loading = false;
      render();
    }

    function compute(forceSkip) {
      if (!state.raw) return null;
      const cfg = getCfg();
      if (forceSkip || skipActive()) cfg.skipNow = true;
      const model = core.buildModel(Object.assign({ now: Date.now() / 1000 }, state.raw), cfg);
      const stats = core.computeStats(model);
      const recs = core.recommend(model);
      return { cfg, model, stats, recs };
    }

    // ---------- 样式 ----------
    if (!document.getElementById("sho-style")) {
      const st = document.createElement("style");
      st.id = "sho-style";
      st.textContent = `
        #sho-panel { margin: 8px 0 12px; background: #2b2b2b; color: #fff; border: 1px solid #444; border-radius: 6px; font-size: 12px; line-height: 1.6; }
        #sho-panel * { box-sizing: border-box; }
        #sho-panel .sho-head { display: flex; align-items: center; gap: 8px; padding: 6px 10px; background: #353535; border-radius: 6px 6px 0 0; flex-wrap: wrap; }
        #sho-panel .sho-title { font-weight: bold; color: #fff; font-size: 13px; }
        #sho-panel .sho-sub { color: #999; }
        #sho-panel .sho-sp { flex: 1; }
        #sho-panel button { background: #4a5568; color: #fff; border: none; border-radius: 4px; padding: 2px 10px; cursor: pointer; font-size: 12px; }
        #sho-panel button:hover { background: #5a6578; }
        #sho-panel button.sho-pri { background: #2d6a9f; }
        #sho-panel .sho-body { padding: 8px 10px; }
        #sho-panel .sho-sec { margin-bottom: 10px; }
        #sho-panel .sho-sec-t { font-weight: bold; color: #fff; margin-bottom: 4px; }
        #sho-panel { max-width: 100%; }
        #sho-panel .sho-body, #sho-panel .sho-card, #sho-panel .sho-sec { min-width: 0; }
        /* 手机上表格比屏幕宽时，在这一层里左右滑动，不会被挤到屏幕外看不到 */
        #sho-panel .sho-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; max-width: 100%; }
        #sho-panel table { border-collapse: collapse; width: 100%; }
        #sho-panel th, #sho-panel td { border: 1px solid #444; padding: 2px 6px; text-align: center; white-space: nowrap; }
        /* Torn 浅色模式会直接给表格单元格设深色字，盖过面板的白色，所以这里用 !important 固定颜色 */
        #sho-panel td { color: #fff !important; }
        #sho-panel th { background: #333; color: #ccc !important; font-weight: normal; }
        #sho-panel td.sho-l { text-align: left; }
        #sho-panel .sho-neg { color: #ff6b6b !important; font-weight: bold; }
        #sho-panel .sho-pos { color: #7bd389 !important; }
        #sho-panel .sho-muted { color: #999 !important; }
        #sho-panel .sho-err { color: #ff6b6b !important; }
        #sho-panel .sho-warn { color: #f0a020 !important; }
        #sho-panel .sho-cards { display: grid; grid-template-columns: 1fr; gap: 8px; }
        #sho-panel select { background: #1f1f1f; color: #eee; border: 1px solid #555; border-radius: 3px; padding: 1px 4px; font-size: 12px; margin-left: 6px; }
        #sho-panel .sho-card { background: #333; border: 1px solid #444; border-radius: 6px; padding: 6px 8px; }
        #sho-panel .sho-card-t { font-weight: bold; color: #fff; }
        #sho-panel .sho-big { font-size: 16px; font-weight: bold; margin: 2px 0; }
        #sho-panel .sho-badge { display: inline-block; padding: 0 6px; border-radius: 3px; margin: 2px 4px 0 0; font-size: 11px; background: #555; }
        #sho-panel .sho-badge.red { background: #8b2c2c; }
        #sho-panel .sho-badge.orange { background: #8a5a14; }
        #sho-panel .sho-reason { margin-top: 6px; }
        #sho-panel pre.sho-copy { white-space: pre-wrap; word-break: normal; overflow-wrap: anywhere; background: #222; border: 1px solid #444; border-radius: 4px; padding: 6px; margin: 4px 0; font-family: inherit; font-size: 12px; color: #fff; }
        #sho-panel input, #sho-panel textarea { background: #1f1f1f; color: #eee; border: 1px solid #555; border-radius: 3px; padding: 2px 4px; font-size: 12px; }
        #sho-panel .sho-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 3px 0; }
      `;
      document.head.appendChild(st);
    }

    // ---------- 渲染 ----------
    const panel = document.createElement("div");
    panel.id = "sho-panel";

    function render() {
      const hasKey = !!GM_getValue(KEY_STORE, "");
      const upd = state.fetchedAt ? core.fmtClock(state.fetchedAt / 1000).slice(6) : "--:--";
      let html = `<div class="sho-head">
        <span class="sho-title">OC 官面板 · 大锅饭</span> <span class="sho-muted">v0.5.4</span>
        <span class="sho-sub">${state.loading ? "加载中..." : state.activated ? `数据更新于 ${esc(upd)}` : hasKey ? '不会自动拉数据，点"加载数据"才请求 Torn API' : ""}</span>
        <span class="sho-sp"></span>
        ${hasKey ? (state.activated ? `<button data-act="refresh">刷新</button>` : `<button class="sho-pri" data-act="refresh">加载数据</button>`) : ""}
        <button data-act="settings">设置</button>
        ${state.activated ? `<button data-act="collapse">${state.collapsed ? "展开" : "收起"}</button>` : ""}
      </div>`;
      if (!state.collapsed && (state.activated || !hasKey || state.showSettings)) {
        html += `<div class="sho-body">`;
        if (!hasKey || state.showSettings) html += renderSettings(hasKey);
        if (state.error) html += `<div class="sho-sec sho-err">出错了：${esc(state.error)}</div>`;
        if (state.warn) html += `<div class="sho-sec sho-warn">${esc(state.warn)}</div>`;
        const C = compute();
        if (C) html += renderRecs(C) + renderStats(C) + renderPeople(C);
        html += `<div class="sho-muted">数据来自 Torn API，只在点"加载数据"或"刷新"时拉取，key 只保存在本地浏览器。模型和规则见 OC新开推荐方案.md。</div>`;
        html += `</div>`;
      }
      panel.innerHTML = html;
    }

    function renderSettings(hasKey) {
      const cfg = getCfg();
      return `<div class="sho-sec">
        <div class="sho-sec-t">设置</div>
        <div class="sho-row">API key（需要能读帮派数据）：
          <input type="password" id="sho-key" placeholder="${hasKey ? "已保存，留空不改" : "粘贴你的 API key"}" style="width:200px">
          <button class="sho-pri" data-act="saveKey">保存 key</button>
          ${hasKey ? `<button data-act="clearKey">删除 key</button>` : ""}
        </div>
        <div class="sho-row">安全余量（小时）：激进 <input type="number" min="0" step="0.5" id="sho-b0" value="${cfg.buffers[0]}" style="width:50px">
          中间 <input type="number" min="0" step="0.5" id="sho-b1" value="${cfg.buffers[1]}" style="width:50px">
          保守 <input type="number" min="0" step="0.5" id="sho-b2" value="${cfg.buffers[2]}" style="width:50px">
          新开按 <input type="number" min="4" max="6" id="sho-n" value="${cfg.newSize}" style="width:40px"> 人本算
        </div>
        <div class="sho-row">我的作息（用电脑本地时间，和面板上显示的时间一致）：每天
          <input type="number" min="0" max="23" id="sho-s0" value="${cfg.sleepStart}" style="width:45px"> 点到
          <input type="number" min="0" max="23" id="sho-s1" value="${cfg.sleepEnd}" style="width:45px"> 点睡觉；醒着大约每
          <input type="number" min="0.5" step="0.5" id="sho-ev" value="${cfg.checkEvery}" style="width:50px"> 小时看一次
          <span class="sho-muted">（睡觉开始和结束填一样的数，表示不睡、随时能操作）</span>
        </div>
        <div class="sho-row">算作大锅饭的人（名字或 id，逗号分隔）：<input id="sho-add" value="${esc((cfg.manualAdd || []).join(", "))}" style="flex:1;min-width:200px"></div>
        <div class="sho-row">不算大锅饭的人：<input id="sho-rm" value="${esc((cfg.manualRemove || []).join(", "))}" style="flex:1;min-width:200px"></div>
        <div class="sho-row">拉不到日志时，大锅饭总人数：<input type="number" min="0" id="sho-total" value="${cfg.fallbackTotal || ""}" style="width:60px">
          <button class="sho-pri" data-act="saveCfg">保存设置</button>
        </div>
      </div>`;
    }

    function renderStats(C) {
      const L = C.stats.levels;
      const rows = [
        ["队数", (s) => s.teams],
        ["已进人数 / 总位置", (s) => `${s.filled} / ${s.total}`],
        ["空位", (s) => s.empty],
        ["24 小时内要人的空位", (s) => s.need24],
        ["停转中", (s) => (s.stalled ? `<span class="sho-neg">${s.stalled}</span>` : 0)],
        ["已刷出、还没人进", (s) => s.notStarted],
        ["已满员、筹备中", (s) => s.fullPlanning],
        ["等玩家（满员但有人卡住）", (s) => s.blocked],
        ["4 / 5 / 6 人本", (s) => `${s.sizes[4] || 0} / ${s.sizes[5] || 0} / ${s.sizes[6] || 0}`],
      ];
      // 最快结束的 OC：多久之后、具体几点
      const soon = (lvl) => {
        const xs = C.model.ocs.filter((o) => o.full && o.doneH != null && (lvl === "all" || o.level === lvl));
        if (!xs.length) return "-";
        const m = xs.reduce((a, b) => (b.doneH < a.doneH ? b : a));
        const mins = Math.max(1, Math.round(Math.max(0, m.doneH) * 60));
        const dur = mins >= 60 ? `${Math.floor(mins / 60)} 小时 ${mins % 60} 分` : `${mins} 分钟`;
        return `${dur}后（${core.fmtClock(C.model.now + m.doneH * 3600)}）`;
      };
      return `<div class="sho-sec"><div class="sho-sec-t">大锅饭 OC</div><div class="sho-scroll"><table>
        <tr><th></th><th>7 级</th><th>8 级</th><th>合计</th></tr>
        ${rows.map(([t, f]) => `<tr><td class="sho-l">${t}</td><td>${f(L[7])}</td><td>${f(L[8])}</td><td>${f(L.all)}</td></tr>`).join("")}
        <tr><td class="sho-l">最快结束的 OC</td><td>${soon(7)}</td><td>${soon(8)}</td><td>${soon("all")}</td></tr>
      </table></div></div>`;
    }

    function renderPeople(C) {
      const { model, stats } = C;
      const ex = model.excluded;
      const exParts = [
        ["只做 1~4 级", ex.small.length], ["入帮不满 72 小时", ex.recruit.length],
        [`超过 ${C.cfg.offlineHours} 小时没上线`, ex.offline.length], [`最近 ${C.cfg.historyDays} 天没做过 OC`, ex.noOc.length],
        ["手动排除", ex.manual.length], ["无法判断", ex.unknown.length],
      ].filter(([, n]) => n > 0).map(([t, n]) => `${t} ${n} 人`);
      const tNextTxt = stats.tNext != null ? core.fmtClock(model.now + stats.tNext * 3600) : "24 小时后";
      const remCls = stats.remaining < 0 ? "sho-neg" : "sho-pos";
      let html = `<div class="sho-sec"><div class="sho-sec-t">人手</div>
        <div>大锅饭 ${stats.capacity.pool} 人：在 OC 里 ${model.inBigCount} 人，空着 ${model.free.length} 人
          ${model.free.length ? `<button data-act="toggleFree">${state.showFree ? "收起名单" : "展开名单"}</button>` : ""}</div>`;
      if (state.showFree && model.free.length) {
        html += `<div class="sho-scroll"><table style="margin:4px 0"><tr><th>名字</th><th>已空多久</th><th>最近上线</th><th>平时出来后多久进（次数）</th></tr>
          ${model.free.map((f) => `<tr><td class="sho-l">${esc(f.name)}</td>
            <td>${f.freeSinceH == null ? "?" : f.freeSinceH < 1 ? "刚出来" : r0(f.freeSinceH) + " 小时"}</td>
            <td>${esc(f.lastActionRel || "?")}</td>
            <td>${f.gapH == null ? "无记录" : core.fmtDur(f.gapH) + `（${f.samples}）`}</td></tr>`).join("")}</table></div>`;
      }
      if (exParts.length) html += `<div class="sho-muted">不算人力：${exParts.join("，")}</div>`;
      html += `<div>剩余人力：空着 ${model.free.length} 人 − 下一批人出来前（${esc(tNextTxt)}）现有 OC 要 ${stats.needBeforeNext} 人 = <span class="${remCls}">${stats.remaining} 人</span>
        <span class="sho-muted">（停转的 ${stats.needStalled}、快到截止的 ${stats.needUpcoming}、已刷出没人进的 ${stats.unstarted}）</span></div>`;
      html += `<div class="sho-scroll"><table style="margin-top:4px"><tr><th></th>${stats.windows.map((w) => `<th>未来 ${w.w} 小时</th>`).join("")}</tr>
        <tr><td class="sho-l">从 OC 出来的人</td>${stats.windows.map((w) => `<td>${w.out}</td>`).join("")}</tr>
        <tr><td class="sho-l">要进人的空位</td>${stats.windows.map((w) => `<td>${w.need}</td>`).join("")}</tr>
        <tr><td class="sho-l">富余（含现在空着的）</td>${stats.windows.map((w) => `<td class="${w.surplus < 0 ? "sho-neg" : ""}">${w.surplus}</td>`).join("")}</tr></table></div>`;
      const cap = stats.capacity;
      html += `<div style="margin-top:4px">容量：现在 ${cap.current} 队 | 稳妥上限约 ${cap.safe ?? "?"} 队 | 理论上限约 ${cap.theoretical ? r0(cap.theoretical) : "?"} 队
        <span class="sho-muted">（按 ${cap.pool} 人和日志里的本子人数比例算）</span></div></div>`;
      return html;
    }

    function renderRecs(C) {
      const keys = C.recs.map((x) => x.profile.key);
      if (!keys.includes(state.profileKey)) state.profileKey = keys.includes("hist") ? "hist" : keys[0];
      const options = C.recs.map((x) => `<option value="${x.profile.key}"${x.profile.key === state.profileKey ? " selected" : ""}>${esc(x.profile.title)}</option>`).join("");
      const cards = C.recs.filter((x) => x.profile.key === state.profileKey).map((rec) => {
        const p = rec.profile, plan = rec.plan, r = plan.R;
        const pt = core.planText(C.model, plan);
        const head = pt.head;
        const badges = [];
        if (plan.total > 0 && plan.nowN === 0) badges.push(`<span class="sho-badge">现在先别开</span>`);
        if (rec.shortage) badges.push(`<span class="sho-badge red">人手偏紧</span>`);
        if (rec.fewer !== null) badges.push(`<span class="sho-badge orange">已刷出的偏多</span>`);
        const open = state.openReason.has(p.key);
        let reason = "";
        if (open) {
          const text = core.buildCopy(C.model, C.stats, rec);
          const ks = [...rec.rows.keys()].filter((k) => k >= 0).sort((a, b) => a - b);
          reason = `<div class="sho-reason"><pre class="sho-copy" data-copy="${p.key}">${esc(text)}</pre>
            <button data-act="copy" data-key="${p.key}">复制</button>
            <div class="sho-muted" style="margin-top:4px">参考：一次性开齐的比较（上面的分批方案不是从这里选的）</div>
            <div class="sho-scroll"><table><tr><th>再开</th><th>什么时候开</th><th>空转</th><th>停转</th><th>合计（人·时）</th></tr>
            ${ks.map((k) => { const x = rec.rows.get(k); const when = k === 0 ? "-" : x.openAt > 1e-9 ? core.fmtClock(C.model.now + x.openAt * 3600) : "现在"; return `<tr><td>${k}</td><td>${when}</td><td>${r0(x.wait)}</td><td>${r0(x.stall)}</td><td>${r0(x.total)}</td></tr>`; }).join("")}
            </table></div></div>`;
        }
        const sub = p.buffer == null ? "每人按自己历史" : `出来后 ${p.buffer} 小时内进`;
        const nextLine = esc(pt.sub);
        return `<div class="sho-card">
          <div class="sho-card-t">${p.title} <span class="sho-muted">${esc(sub)}</span></div>
          <div class="sho-big">${head}</div>
          <div>预测停转 ${r0(r.stall)} 人·时，空转 ${r0(r.wait)} 人·时</div>
          ${nextLine ? `<div>${nextLine}</div>` : ""}
          ${pt.rest ? `<div class="sho-pos">摸鱼规划：${esc(pt.rest)}</div>` : ""}
          <div>${badges.join("")}</div>
          ${skipActive()
    ? `<div class="sho-warn">你选了暂时不开，下面按"现在不开"重新算，到 ${esc(core.fmtClock(state.skipUntil))} 自动恢复。<button data-act="unsnooze">取消暂缓</button></div>`
    : plan.nowN > 0 ? `<div><button data-act="snooze">暂时不开了，看下一次什么时候关注</button> <span class="sho-muted">觉得现在够了：不再推荐现在要开的，只显示下一次什么时候关注 OC</span></div>` : ""}
          <button data-act="reason" data-key="${p.key}" style="margin-top:4px">${open ? "原因 ▲" : "原因 ▼"}</button>
          ${reason}
        </div>`;
      }).join("");
      return `<div class="sho-sec"><div class="sho-sec-t">现在开几个 <select id="sho-prof">${options}</select>
        <span class="sho-muted">（已刷出没人进的不算在"再开"里）</span></div><div class="sho-cards">${cards}</div></div>`;
    }

    // ---------- 交互 ----------
    panel.addEventListener("change", (e) => {
      if (e.target && e.target.id === "sho-prof") {
        state.profileKey = e.target.value;
        GM_setValue(PROFILE_STORE, state.profileKey);
        render();
      }
    });
    panel.addEventListener("click", (e) => {
      const t = e.target.closest("[data-act]");
      if (!t || !panel.contains(t)) return;
      const act = t.dataset.act;
      if (act === "refresh") refresh();
      else if (act === "settings") { state.showSettings = !state.showSettings; render(); }
      else if (act === "collapse") { state.collapsed = !state.collapsed; render(); }
      else if (act === "toggleFree") { state.showFree = !state.showFree; render(); }
      else if (act === "snooze") {
        // 先按"现在不开"算一遍，看下一次要关注 OC 是什么时候，暂缓到那个时候
        const C0 = compute(true);
        if (!C0) return;
        const rec = C0.recs.find((x) => x.profile.key === state.profileKey) || C0.recs[0];
        const pt = core.planText(C0.model, rec.plan);
        const step = Math.max(0.5, Number(C0.cfg.checkEvery) || 2);
        const h = pt.restUntil != null && pt.restUntil > 0.05 ? pt.restUntil : step;
        state.skipUntil = C0.model.now + h * 3600;
        GM_setValue(SKIP_STORE, state.skipUntil);
        render();
      } else if (act === "unsnooze") {
        state.skipUntil = 0;
        GM_setValue(SKIP_STORE, 0);
        render();
      }
      else if (act === "reason") {
        const k = t.dataset.key;
        state.openReason.has(k) ? state.openReason.delete(k) : state.openReason.add(k);
        render();
      } else if (act === "copy") {
        const pre = panel.querySelector(`pre[data-copy="${t.dataset.key}"]`);
        if (!pre) return;
        const text = pre.textContent;
        if (typeof GM_setClipboard === "function") GM_setClipboard(text, "text");
        else if (navigator.clipboard) navigator.clipboard.writeText(text);
        t.textContent = "已复制";
        setTimeout(() => { t.textContent = "复制"; }, 1500);
      } else if (act === "saveKey") {
        const v = (panel.querySelector("#sho-key").value || "").trim();
        if (v) {
          if (!/^[A-Za-z0-9]{16}$/.test(v)) { state.error = "key 应该是 16 位字母或数字"; render(); return; }
          GM_setValue(KEY_STORE, v);
          state.error = null; state.showSettings = false;
          refresh();
        }
      } else if (act === "clearKey") {
        GM_setValue(KEY_STORE, "");
        state.raw = null; state.fetchedAt = null; render();
      } else if (act === "saveCfg") {
        const num = (id, d) => { const v = parseFloat(panel.querySelector(id).value); return isFinite(v) && v >= 0 ? v : d; };
        const list = (id) => (panel.querySelector(id).value || "").split(/[,，\n]/).map((s) => s.trim()).filter(Boolean);
        const old = getCfg();
        const cfg = Object.assign({}, GM_getValue(CFG_STORE, {}) || {}, {
          buffers: [num("#sho-b0", old.buffers[0]), num("#sho-b1", old.buffers[1]), num("#sho-b2", old.buffers[2])],
          newSize: Math.min(6, Math.max(4, Math.round(num("#sho-n", old.newSize)))),
          manualAdd: list("#sho-add"), manualRemove: list("#sho-rm"),
          fallbackTotal: Math.round(num("#sho-total", 0)),
          sleepStart: Math.min(23, Math.round(num("#sho-s0", old.sleepStart))),
          sleepEnd: Math.min(23, Math.round(num("#sho-s1", old.sleepEnd))),
          checkEvery: Math.max(0.5, num("#sho-ev", old.checkEvery)),
        });
        GM_setValue(CFG_STORE, cfg);
        state.showSettings = false;
        render();
      }
    });

    // ---------- 放到页面上 ----------
    function mount() {
      if (document.body.contains(panel)) return;
      const h = document.querySelector("#skip-to-content");
      const anchor = (h && h.closest(".content-title")) || document.querySelector(".content-title");
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(panel, anchor.nextSibling);
      else {
        const wrap = document.querySelector(".content-wrapper") || document.body;
        wrap.insertBefore(panel, wrap.firstChild);
      }
    }
    render();
    mount();
    setInterval(mount, 2000);
    // 每分钟按新的"现在"重算一次（只用已经拉到的数据，不发请求）；正在输入时不刷新界面
    setInterval(() => {
      const a = document.activeElement;
      if (state.raw && !state.collapsed && !(a && panel.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName))) render();
    }, 60000);
  }
})();
