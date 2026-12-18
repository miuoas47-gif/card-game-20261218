// Lanternfall duel engine: pure, deterministic, DOM-free game logic.
// The renderer drives it one visible step at a time (player plays, Keeper
// answers card by card, lanes clash), and the headless test drives whole
// matches through the same functions, so what is tested is what ships.

import { ELEMENTS, KEEPERS, buildDeckIds, cardById } from "./cards.js";

export const LANES = 3;
export const LANE_CAPACITY = 2; // cards per side in one lane
export const HAND_LIMIT = 7;
export const MAX_ROUNDS = 14;

export const DIFFICULTIES = {
  story: { label: "Story", playerHp: 28, keeperHpBonus: -4, skillScale: 0.55, blurb: "A gentle first lighting." },
  duel: { label: "Duel", playerHp: 24, keeperHpBonus: 0, skillScale: 1.0, blurb: "The intended duel." },
  master: { label: "Master", playerHp: 21, keeperHpBonus: 3, skillScale: 1.15, blurb: "The Keepers hold nothing back." },
};

// --- seeded randomness (mulberry32); state lives in the match so a seed
// fully reproduces a duel, which the screenshot staging relies on.
export function nextRandom(match) {
  match.rngState = (match.rngState + 0x6d2b79f5) >>> 0;
  let t = match.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffled(match, ids) {
  const deck = ids.slice();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(nextRandom(match) * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

let uidCounter = 1;
function makeCardInstance(id) {
  return { uid: uidCounter++, id };
}

function makeDuelist(match, hp, tier) {
  return {
    hp,
    maxHp: hp,
    deck: shuffled(match, buildDeckIds(tier)).map(makeCardInstance),
    hand: [],
    discard: [],
    ember: 0,
    banked: 0,
    burnedThisRound: false,
  };
}

export function createMatch({ seed = 1, difficulty = "duel", keeperIndex = 0 } = {}) {
  const diff = DIFFICULTIES[difficulty] ?? DIFFICULTIES.duel;
  const keeper = KEEPERS[Math.min(keeperIndex, KEEPERS.length - 1)];
  const match = {
    seed,
    rngState: (seed * 2654435761) >>> 0 || 1,
    difficulty,
    keeperIndex,
    keeper,
    round: 0,
    phase: "player", // player -> keeper -> clash -> over
    lanes: Array.from({ length: LANES }, () => ({ player: [], keeper: [] })),
    score: 0,
    stats: { damageDealt: 0, damageTaken: 0, lanesWon: 0, lanesLost: 0, cardsPlayed: 0, burns: 0 },
    log: [],
    winner: null,
    endReason: "",
    scoutedUid: null,
  };
  match.player = makeDuelist(match, diff.playerHp, 0);
  match.keeperSide = makeDuelist(match, Math.max(10, keeper.hp + diff.keeperHpBonus), keeperIndex);
  drawCards(match, "player", 5);
  drawCards(match, "keeper", 5);
  startRound(match);
  return match;
}

export function sideOf(match, side) {
  return side === "player" ? match.player : match.keeperSide;
}
export function foeOf(side) {
  return side === "player" ? "keeper" : "player";
}

export function drawCards(match, side, count) {
  const duelist = sideOf(match, side);
  const drawn = [];
  for (let i = 0; i < count; i++) {
    if (duelist.hand.length >= HAND_LIMIT) break;
    if (duelist.deck.length === 0) {
      if (duelist.discard.length === 0) break;
      duelist.deck = shuffled(match, duelist.discard.map((c) => c.id)).map(makeCardInstance);
      duelist.discard = [];
    }
    const card = duelist.deck.pop();
    duelist.hand.push(card);
    drawn.push(card);
  }
  return drawn;
}

// Ember curve: 3 on round one, +1 a round to a cap of 7, plus up to 2 banked
// from last round's unspent ember. Banking is the quiet decision of the game:
// pass early and next round opens with a real combo.
export function emberForRound(round) {
  return Math.min(3 + (round - 1), 7);
}

export function startRound(match) {
  match.round += 1;
  // The Keeper commits first every round and you answer with full sight of
  // its lanes. Playing second with perfect information is the fun seat:
  // every card you place is a counter, a concession, or a trap.
  match.phase = "keeper";
  for (const side of ["player", "keeper"]) {
    const duelist = sideOf(match, side);
    duelist.ember = emberForRound(match.round) + duelist.banked;
    duelist.banked = 0;
    duelist.burnedThisRound = false;
  }
  updateScout(match);
  pushLog(match, `Round ${match.round} — ${emberForRound(match.round)} ember each.`);
}

// One Keeper card is always scouted face-up: the most expensive card in its
// hand. You can read the threat and counter it, which keeps the duel a
// conversation instead of a coin flip.
export function updateScout(match) {
  let best = null;
  for (const card of match.keeperSide.hand) {
    if (!best || cardById(card.id).cost > cardById(best.id).cost) best = card;
  }
  match.scoutedUid = best ? best.uid : null;
}

export function pushLog(match, text) {
  match.log.push(text);
  if (match.log.length > 40) match.log.shift();
}

// --- power maths -----------------------------------------------------------

// Raw power ignores element advantage; guard compares raw totals so a guard
// card never talks itself out of its own bonus.
export function rawPower(match, laneIndex, side) {
  const lane = match.lanes[laneIndex];
  const cards = lane[side];
  let total = 0;
  for (const instance of cards) {
    const card = cardById(instance.id);
    total += card.power;
    const ability = card.ability;
    if (!ability) continue;
    if (ability.kind === "surge" && cards.length === 1) total += ability.amount;
    if (ability.kind === "bond") total += ability.amount * (cards.length - 1);
    if (ability.kind === "starlight") total += ability.amount;
  }
  return total;
}

// Effective power adds guard bonuses and the element triangle: each card
// whose element beats an element across the lane adds +2. Star never beats
// and is never beaten; its cards carry starlight instead.
export function effectivePower(match, laneIndex, side) {
  const lane = match.lanes[laneIndex];
  const foe = foeOf(side);
  let total = rawPower(match, laneIndex, side);
  const myRaw = rawPower(match, laneIndex, side);
  const foeRaw = rawPower(match, laneIndex, foe);
  for (const instance of lane[side]) {
    const card = cardById(instance.id);
    if (card.ability?.kind === "guard" && myRaw < foeRaw) total += card.ability.amount;
    const beats = ELEMENTS[card.el].beats;
    if (beats && lane[foe].some((other) => cardById(other.id).el === beats)) total += 2;
  }
  return total;
}

export function laneForecast(match, laneIndex) {
  const player = effectivePower(match, laneIndex, "player");
  const keeper = effectivePower(match, laneIndex, "keeper");
  return { player, keeper, margin: player - keeper };
}

// --- playing cards ---------------------------------------------------------

export function canPlay(match, side, handIndex, laneIndex) {
  const duelist = sideOf(match, side);
  const instance = duelist.hand[handIndex];
  if (!instance || match.winner) return false;
  if (match.lanes[laneIndex][side].length >= LANE_CAPACITY) return false;
  return cardById(instance.id).cost <= duelist.ember;
}

// Applies a play and returns the events it caused (for sound/floaters/log).
export function playCard(match, side, handIndex, laneIndex) {
  const duelist = sideOf(match, side);
  const foe = sideOf(match, foeOf(side));
  const [instance] = duelist.hand.splice(handIndex, 1);
  const card = cardById(instance.id);
  duelist.ember -= card.cost;
  match.lanes[laneIndex][side].push(instance);
  if (side === "player") match.stats.cardsPlayed += 1;
  const events = [{ type: "play", side, cardId: card.id, lane: laneIndex }];
  const applyAbility = (ability) => {
    if (!ability) return;
    if (ability.kind === "burn") {
      foe.hp -= ability.amount;
      events.push({ type: "burn", side: foeOf(side), amount: ability.amount });
      if (side === "player") { match.stats.damageDealt += ability.amount; match.score += ability.amount * 10; }
      else match.stats.damageTaken += ability.amount;
    } else if (ability.kind === "heal") {
      const healed = Math.min(ability.amount, duelist.maxHp - duelist.hp);
      duelist.hp += healed;
      events.push({ type: "heal", side, amount: healed });
    } else if (ability.kind === "draw") {
      drawCards(match, side, ability.amount);
      events.push({ type: "draw", side, amount: ability.amount });
    } else if (ability.kind === "ember") {
      duelist.ember += ability.amount;
      events.push({ type: "ember", side, amount: ability.amount });
    }
    if (ability.extra) applyAbility(ability.extra);
  };
  applyAbility(card.ability);
  pushLog(match, `${side === "player" ? "You play" : match.keeper.name + " plays"} ${card.name} (${card.power} ${ELEMENTS[card.el].name}).`);
  if (side === "keeper") updateScout(match);
  checkWinner(match);
  return events;
}

// Burn a card from hand for +1 ember, once a round: turns a dead draw into
// the exact ember a combo needed, at the price of the card itself.
export function burnCard(match, side, handIndex) {
  const duelist = sideOf(match, side);
  if (duelist.burnedThisRound || !duelist.hand[handIndex] || match.winner) return null;
  const [instance] = duelist.hand.splice(handIndex, 1);
  duelist.discard.push(instance);
  duelist.ember += 1;
  duelist.burnedThisRound = true;
  if (side === "player") match.stats.burns += 1;
  pushLog(match, `${side === "player" ? "You burn" : match.keeper.name + " burns"} ${cardById(instance.id).name} for ember.`);
  if (side === "keeper") updateScout(match);
  return instance;
}

export function endPlayerTurn(match) {
  if (match.winner) return;
  match.player.banked = Math.min(2, match.player.ember);
  match.player.ember = 0;
  match.phase = "clash";
}

// Applies the Keeper's planned turn in one go (tests, staging). The live
// renderer instead replays planKeeperTurn's moves one at a time so each
// card lands visibly, then flips the phase the same way.
export function takeKeeperTurn(match) {
  const events = [];
  for (const move of planKeeperTurn(match)) {
    const index = match.keeperSide.hand.findIndex((c) => c.uid === move.uid);
    if (index >= 0) events.push(...playCard(match, "keeper", index, move.lane));
    if (match.winner) break;
  }
  if (!match.winner) match.phase = "player";
  return events;
}

// --- the Keeper's brain ----------------------------------------------------

// What a lane outcome is worth to the Keeper if the round ended now:
// damage it deals minus damage it takes, with pierce/thorn/drain folded in.
function laneValueForKeeper(match, laneIndex) {
  const mine = effectivePower(match, laneIndex, "keeper");
  const theirs = effectivePower(match, laneIndex, "player");
  if (mine === theirs) return 0;
  if (mine > theirs) {
    let damage = mine - theirs;
    for (const instance of match.lanes[laneIndex].keeper) {
      const ability = cardById(instance.id).ability;
      if (ability?.kind === "pierce") damage += ability.amount;
      if (ability?.kind === "drain") damage += ability.amount * 0.6;
    }
    for (const instance of match.lanes[laneIndex].player) {
      const ability = cardById(instance.id).ability;
      if (ability?.kind === "thorn") damage -= ability.amount;
    }
    return damage;
  }
  let damage = theirs - mine;
  for (const instance of match.lanes[laneIndex].player) {
    const ability = cardById(instance.id).ability;
    if (ability?.kind === "pierce") damage += ability.amount;
  }
  for (const instance of match.lanes[laneIndex].keeper) {
    const ability = cardById(instance.id).ability;
    if (ability?.kind === "thorn") damage -= ability.amount;
  }
  return -damage;
}

function boardValueForKeeper(match) {
  return [0, 1, 2].reduce((sum, lane) => sum + laneValueForKeeper(match, lane), 0);
}

// Plans the Keeper's whole turn up front (so the renderer can animate it
// card by card) but evaluates each placement against the live board,
// including on-play burn/heal value and a holding value for cheap cards
// when skill is low. Skill scales how much noise clouds the choice: the
// first Keeper misreads lanes, Vesper does not.
export function planKeeperTurn(match) {
  const skill = Math.min(1.15, match.keeper.skill * (DIFFICULTIES[match.difficulty]?.skillScale ?? 1));
  const moves = [];
  // Simulate on a scratch copy of the lanes/ember so planning never mutates
  // the real match; the renderer then replays moves through playCard.
  const scratch = structuredClone(match);
  const keeper = scratch.keeperSide;
  let guard = 0;
  while (guard++ < 8) {
    const baseValue = boardValueForKeeper(scratch);
    let best = null;
    for (let handIndex = 0; handIndex < keeper.hand.length; handIndex++) {
      const card = cardById(keeper.hand[handIndex].id);
      if (card.cost > keeper.ember) continue;
      for (let lane = 0; lane < LANES; lane++) {
        if (scratch.lanes[lane].keeper.length >= LANE_CAPACITY) continue;
        const trial = structuredClone(scratch);
        playCard(trial, "keeper", handIndex, lane);
        let gain = boardValueForKeeper(trial) - baseValue;
        // On-play effects are real value the lane maths cannot see.
        const ability = card.ability;
        if (ability?.kind === "burn") gain += ability.amount;
        if (ability?.kind === "heal") gain += Math.min(ability.amount, keeper.maxHp - keeper.hp) * 0.8;
        if (ability?.kind === "draw") gain += 0.7;
        // Spending ember has an opportunity cost; overcommitting to a lane
        // already won is waste the better Keepers refuse.
        gain -= card.cost * 0.22;
        const margin = effectivePower(trial, lane, "keeper") - effectivePower(trial, lane, "player");
        if (margin > 4) gain -= (margin - 4) * 0.35;
        // Noise: weaker Keepers sometimes pick the second-best line.
        gain += (nextRandom(match) - 0.5) * 2 * (1.15 - skill) * 3;
        if (!best || gain > best.gain) best = { gain, handIndex, lane, uid: keeper.hand[handIndex].uid };
      }
    }
    if (!best || best.gain <= 0.15) break;
    moves.push({ uid: best.uid, lane: best.lane });
    const index = keeper.hand.findIndex((c) => c.uid === best.uid);
    playCard(scratch, "keeper", index, best.lane);
    if (scratch.winner) break;
  }
  return moves;
}

// --- clash -----------------------------------------------------------------

// Resolves all three lanes, returning one event per lane for animation.
// Lane winner deals the power margin (plus pierce) to the loser; ties deal
// nothing but still clear the lane, so a standoff is a spent round.
export function resolveClash(match) {
  const events = [];
  for (let lane = 0; lane < LANES; lane++) {
    const playerPower = effectivePower(match, lane, "player");
    const keeperPower = effectivePower(match, lane, "keeper");
    const event = { lane, playerPower, keeperPower, winner: null, damage: 0, thorn: 0, healed: 0 };
    if (playerPower !== keeperPower) {
      const winnerSide = playerPower > keeperPower ? "player" : "keeper";
      const loserSide = foeOf(winnerSide);
      let damage = Math.abs(playerPower - keeperPower);
      for (const instance of match.lanes[lane][winnerSide]) {
        const ability = cardById(instance.id).ability;
        if (ability?.kind === "pierce") damage += ability.amount;
        if (ability?.kind === "drain") {
          const duelist = sideOf(match, winnerSide);
          const healed = Math.min(ability.amount, duelist.maxHp - duelist.hp);
          duelist.hp += healed;
          event.healed += healed;
        }
      }
      let thorn = 0;
      for (const instance of match.lanes[lane][loserSide]) {
        const ability = cardById(instance.id).ability;
        if (ability?.kind === "thorn") thorn += ability.amount;
      }
      sideOf(match, loserSide).hp -= damage;
      sideOf(match, winnerSide).hp -= thorn;
      event.winner = winnerSide;
      event.damage = damage;
      event.thorn = thorn;
      if (winnerSide === "player") {
        match.stats.lanesWon += 1;
        match.stats.damageDealt += damage;
        match.stats.damageTaken += thorn;
        match.score += damage * 10 + 25;
      } else {
        match.stats.lanesLost += 1;
        match.stats.damageTaken += damage;
        match.stats.damageDealt += thorn;
        match.score += thorn * 10;
      }
      pushLog(match, `${["West Shoal", "Lantern Bridge", "East Shoal"][lane]}: ${playerPower}–${keeperPower}, ${damage} damage to ${loserSide === "player" ? "you" : match.keeper.name}.`);
    } else if (playerPower > 0) {
      pushLog(match, `${["West Shoal", "Lantern Bridge", "East Shoal"][lane]}: ${playerPower}–${keeperPower}, a standoff.`);
    }
    events.push(event);
  }
  for (let lane = 0; lane < LANES; lane++) {
    match.player.discard.push(...match.lanes[lane].player);
    match.keeperSide.discard.push(...match.lanes[lane].keeper);
    match.lanes[lane] = { player: [], keeper: [] };
  }
  match.keeperSide.banked = Math.min(2, match.keeperSide.ember);
  match.keeperSide.ember = 0;
  checkWinner(match);
  if (!match.winner) {
    if (match.round >= MAX_ROUNDS) {
      match.winner = match.player.hp === match.keeperSide.hp ? "keeper" : match.player.hp > match.keeperSide.hp ? "player" : "keeper";
      match.endReason = `After ${MAX_ROUNDS} rounds the healthier lantern wins.`;
      match.phase = "over";
    } else {
      drawCards(match, "player", 2);
      drawCards(match, "keeper", 2);
      startRound(match);
    }
  }
  return events;
}

export function checkWinner(match) {
  if (match.winner) return match.winner;
  const playerDown = match.player.hp <= 0;
  const keeperDown = match.keeperSide.hp <= 0;
  if (!playerDown && !keeperDown) return null;
  // Simultaneous falls go to whoever is less far below zero; an exact tie
  // is the Keeper's, because the lanterns were theirs to defend.
  if (playerDown && keeperDown) match.winner = match.player.hp > match.keeperSide.hp ? "player" : "keeper";
  else match.winner = keeperDown ? "player" : "keeper";
  match.endReason = match.winner === "player"
    ? `${match.keeper.name}'s lantern goes dark.`
    : "Your lantern gutters out.";
  match.phase = "over";
  if (match.winner === "player") match.score += 200 + Math.max(0, match.player.hp) * 10;
  return match.winner;
}

// One-call whole-round driver for tests and screenshot staging: the player
// side is played by a simple greedy policy unless moves are supplied.
export function greedyPlayerMove(match) {
  const player = match.player;
  const baseValue = -boardValueForKeeper(match);
  let best = null;
  for (let handIndex = 0; handIndex < player.hand.length; handIndex++) {
    const card = cardById(player.hand[handIndex].id);
    if (card.cost > player.ember) continue;
    for (let lane = 0; lane < LANES; lane++) {
      if (match.lanes[lane].player.length >= LANE_CAPACITY) continue;
      const trial = structuredClone(match);
      playCard(trial, "player", handIndex, lane);
      let gain = -boardValueForKeeper(trial) - baseValue - card.cost * 0.22;
      const ability = card.ability;
      if (ability?.kind === "burn") gain += ability.amount;
      if (ability?.kind === "heal") gain += Math.min(ability.amount, player.maxHp - player.hp) * 0.8;
      if (ability?.kind === "draw") gain += 0.7;
      const margin = effectivePower(trial, lane, "player") - effectivePower(trial, lane, "keeper");
      if (margin > 4) gain -= (margin - 4) * 0.35;
      if (!best || gain > best.gain) best = { gain, handIndex, lane };
    }
  }
  return best && best.gain > 0.15 ? best : null;
}

export function playFullRound(match) {
  takeKeeperTurn(match);
  if (match.winner) return [];
  let guard = 0;
  while (guard++ < 8) {
    const move = greedyPlayerMove(match);
    if (!move) break;
    playCard(match, "player", move.handIndex, move.lane);
    if (match.winner) return [];
  }
  endPlayerTurn(match);
  return resolveClash(match);
}
