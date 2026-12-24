// Tide Cards: the rules, as one pure object. No DOM, no clock, no Math.random, no network.
// Everybody secretly picks one card from their own hand; all are revealed together. The LOWEST card that
// nobody else played wins the prize. If no card is unique the prize carries over to the next round.
// Hidden from a seat: the other hands, the other seats' pick until the reveal, the prizes still to come.
(function (root) {
  'use strict';
  var ROUNDS = 6, HAND = 6, TOP = 12;

  function sortNum(a) { return a.slice().sort(function (x, y) { return x - y; }); }
  function err(code) { var e = new Error(code); e.code = code; return e; }

  var Rules = {
    create: function (o) {
      var n = o.seats.length, rng = o.rng, prizes = [];
      for (var i = 1; i <= 5; i++) prizes.push(i, i);                 // ten prizes worth 1..5, six are played
      rng('prizes').shuffle(prizes);
      var hands = o.seats.map(function (s) {                          // each seat draws its own hand with its own stream
        var cards = []; for (var c = 1; c <= TOP; c++) cards.push(c);
        return sortNum(rng('hand' + s.seat).shuffle(cards).slice(0, HAND));
      });
      return { n: n, names: o.seats.map(function (s) { return s.name; }), round: 1, prizes: prizes.slice(0, ROUNDS), hands: hands, picks: o.seats.map(function () { return null; }),
               scores: o.seats.map(function () { return 0; }), carry: 0, last: null };
    },
    waiting: function (st) {
      if (Rules.isOver(st)) return [];
      var w = []; st.picks.forEach(function (p, i) { if (p === null) w.push(i); }); return w;
    },
    apply: function (st, seat, p) {
      if (Rules.isOver(st)) throw err('game_over');
      if (st.picks[seat] !== null) throw err('already_chosen');
      if (!p || st.hands[seat].indexOf(p.card) < 0) throw err('not_in_hand');
      st.picks[seat] = p.card;
      if (st.picks.some(function (x) { return x === null; })) return;
      // everybody has chosen: reveal together
      var counts = {}; st.picks.forEach(function (c) { counts[c] = (counts[c] || 0) + 1; });
      var best = null;
      st.picks.forEach(function (c, i) { if (counts[c] === 1 && (best === null || c < st.picks[best])) best = i; });
      var prize = st.prizes[st.round - 1] + st.carry;
      st.last = { round: st.round, prize: prize, cards: st.picks.slice(), winner: best };
      if (best === null) st.carry = prize; else { st.scores[best] += prize; st.carry = 0; }
      st.picks.forEach(function (c, i) { st.hands[i].splice(st.hands[i].indexOf(c), 1); });
      st.picks = st.picks.map(function () { return null; });
      st.round++;
    },
    view: function (st, seat) {
      var over = Rules.isOver(st);
      return { seat: seat, round: Math.min(st.round, ROUNDS), rounds: ROUNDS, over: over,
               prize: over ? 0 : st.prizes[st.round - 1], carry: st.carry,
               hand: st.hands[seat].slice(), myPick: st.picks[seat],
               chosen: st.picks.map(function (p) { return p !== null; }),         // who has chosen, never what
               handSizes: st.hands.map(function (h) { return h.length; }),
               scores: st.scores.slice(), last: st.last };
    },
    legal: function (st, seat) {
      if (st.picks[seat] !== null || Rules.isOver(st)) return [];
      return st.hands[seat].map(function (c) { return { card: c }; });
    },
    // A simple computer opponent: the bigger the prize, the lower the card it risks.
    bot: function (st, seat) {
      var h = st.hands[seat], prize = st.prizes[st.round - 1] + st.carry;
      var idx = Math.round((1 - Math.min(prize, 6) / 6) * (h.length - 1)) + (seat % 2);
      return { card: h[Math.max(0, Math.min(h.length - 1, idx))] };
    },
    defaultChoice: function (st, seat) { var h = st.hands[seat]; return { card: h[Math.floor(h.length / 2)] }; },
    timeLimit: function () { return 20000; },
    isOver: function (st) { return st.round > ROUNDS; },
    result: function (st) {
      var top = Math.max.apply(null, st.scores), won = [];
      st.scores.forEach(function (s, i) { if (s === top) won.push(i); });
      var order = st.scores.map(function (s, i) { return i; }).sort(function (a, b) { return st.scores[b] - st.scores[a]; });
      return { placements: order, summary: { zh: '最高分 ' + top + ' 分', en: 'Top score ' + top } };   // no names here: each page shows its own seat names from the placements
    },
    // For the checker: the same game as far as `seat` can see, with everything it cannot see replaced.
    scramble: function (st, seat) {
      var c = JSON.parse(JSON.stringify(st));
      function shift(x) { return (x % TOP) + 1; }                       // 1..12 -> 2..12,1: a different valid card
      c.hands = c.hands.map(function (h, i) { return i === seat ? h : sortNum(h.map(shift)); });
      c.picks = c.picks.map(function (p, i) { return (i === seat || p === null) ? p : shift(p); });
      c.prizes = c.prizes.map(function (p, i) { return i < st.round ? p : 6 - p; });   // prizes not turned over yet
      return c;
    }
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Rules;
  root.TideRules = Rules;
})(typeof window !== 'undefined' ? window : globalThis);
