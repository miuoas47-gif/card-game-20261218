// Lanternfall controller: owns the live match, turns engine steps into
// animated beats (Keeper commits card by card, you answer, lanes clash),
// wires mouse, touch and keyboard to the same actions, and stages the
// deterministic states the screenshots are taken from (?shot=...).

import { KEEPERS, cardById } from "./cards.js";
import {
  DIFFICULTIES, burnCard, canPlay, createMatch, endPlayerTurn, greedyPlayerMove,
  planKeeperTurn, playCard, playFullRound, resolveClash, takeKeeperTurn,
} from "./engine.js";
import {
  cardElement, emberOrbs, healthBar, keeperHandElement, lanesElement,
  playerHandElement, spawnFloater, spawnSparks,
} from "./render.js";
import { isMuted, setMuted, sounds } from "./audio.js";

const stage = document.getElementById("stage");
const overlaySlot = document.getElementById("overlay-slot");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ui = {
  match: null,
  difficulty: "duel",
  keeperIndex: 0,
  campaignScore: 0,
  selectedIndex: -1,
  busy: false,
  clashLane: -1,
  displayHp: null, // {player, keeper} while the clash animation steps
  status: "",
};

function fitStage() {
  const scale = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
  stage.style.transform = `scale(${scale})`;
}
window.addEventListener("resize", fitStage);
fitStage();

// --- rendering ---------------------------------------------------------------

function render() {
  const match = ui.match;
  if (!match) return;
  const keeperHp = ui.displayHp ? ui.displayHp.keeper : match.keeperSide.hp;
  const playerHp = ui.displayHp ? ui.displayHp.player : match.player.hp;

  const keeperPlate = document.getElementById("keeper-plate");
  keeperPlate.replaceChildren();
  const nameLine = document.createElement("div");
  nameLine.innerHTML = `<span class="keeper-name">${match.keeper.name}</span> <span class="keeper-title">· ${match.keeper.title}</span>`;
  keeperPlate.append(nameLine, healthBar("Keeper lantern", keeperHp, match.keeperSide.maxHp, match.keeper.hue));

  document.getElementById("match-plate").innerHTML =
    `<div class="round-label">ROUND ${match.round}</div>` +
    `<div class="score-label">Score ${ui.campaignScore + match.score} · ${DIFFICULTIES[match.difficulty].label}</div>`;

  document.getElementById("keeper-deck").innerHTML =
    `Keeper deck <b>${match.keeperSide.deck.length}</b><br>Discard <b>${match.keeperSide.discard.length}</b> · hand <b>${match.keeperSide.hand.length}</b><br>` +
    `Ember <b>${match.keeperSide.ember}</b>` +
    (match.keeperSide.banked ? ` · banked <b>+${match.keeperSide.banked}</b>` : "");

  document.getElementById("keeper-hand-slot").replaceChildren(keeperHandElement(match));

  const playerPlate = document.getElementById("player-plate");
  playerPlate.replaceChildren();
  const lanterns = document.createElement("div");
  lanterns.className = "lantern-track";
  lanterns.title = "Keepers defeated in this run";
  lanterns.innerHTML = KEEPERS.map((_, i) =>
    `<span class="${i < ui.keeperIndex ? "lit" : "dark"}">✦</span>`).join("") +
    `<span class="plate-sub"> ${ui.keeperIndex}/${KEEPERS.length} Keepers</span>`;
  const playerTitle = document.createElement("div");
  playerTitle.innerHTML = `<div class="plate-title">You, the Tidecaller</div><div class="plate-sub">Relight the nine lanterns, one Keeper at a time.</div>`;
  const piles = document.createElement("div");
  piles.className = "plate-sub";
  piles.innerHTML = `Deck <b>${match.player.deck.length}</b> · discard <b>${match.player.discard.length}</b><br>` +
    `Lanes won <b>${match.stats.lanesWon}</b> · lost <b>${match.stats.lanesLost}</b>`;
  playerPlate.append(playerTitle, healthBar("Your lantern", playerHp, match.player.maxHp, "#7ed957"),
    emberOrbs(match.player.ember, match.player.banked), lanterns, piles);

  const targetable = match.phase === "player" && !ui.busy && ui.selectedIndex >= 0;
  document.getElementById("lanes-slot").replaceChildren(
    lanesElement(match, { targetable, clashLane: ui.clashLane, onLane: onLaneClicked }));

  const phaseBanner = document.getElementById("phase-banner");
  const phaseText = match.winner
    ? (match.winner === "player" ? "✦ Lantern relit!" : "The lantern goes dark…")
    : match.phase === "keeper" ? `${match.keeper.name} commits…`
    : match.phase === "clash" ? "The lanes clash!"
    : "Your move — answer the Keeper";
  phaseBanner.textContent = phaseText;
  phaseBanner.classList.toggle("waiting", match.phase !== "player" && !match.winner);

  const myTurn = match.phase === "player" && !ui.busy && !match.winner;
  document.getElementById("btn-end").disabled = !myTurn;
  const selected = match.player.hand[ui.selectedIndex];
  document.getElementById("btn-burn").disabled = !(myTurn && selected && !match.player.burnedThisRound);
  document.getElementById("btn-burn").firstChild.textContent =
    match.player.burnedThisRound ? "🔥 Already burned" : selected ? `🔥 Burn ${cardById(selected.id).name}` : "🔥 Burn selected";

  document.getElementById("hand-slot").replaceChildren(
    playerHandElement(match, { selectedIndex: ui.selectedIndex, interactive: myTurn, onCard: onCardClicked }));

  const log = document.getElementById("log");
  log.replaceChildren(...match.log.slice(-6).map((line) => {
    const row = document.createElement("div");
    row.textContent = line;
    return row;
  }));

  document.getElementById("status-text").textContent = ui.status || defaultStatus(match);
}

function defaultStatus(match) {
  if (match.winner) return match.endReason;
  if (match.phase === "keeper") return "The Keeper commits first — watch where its power lands.";
  if (match.phase === "clash") return "Higher lane power deals the difference. Element advantage adds +2.";
  if (ui.selectedIndex >= 0) {
    const card = cardById(match.player.hand[ui.selectedIndex].id);
    return `${card.name}: ${card.text} Click a glowing lane (Q/W/E), or B to burn it for ember.`;
  }
  return "Select a card, then a lane. Unspent ember banks up to +2 for next round.";
}

// --- turn flow -----------------------------------------------------------------

async function runKeeperTurn() {
  const match = ui.match;
  ui.busy = true;
  ui.selectedIndex = -1;
  render();
  await wait(620);
  for (const move of planKeeperTurn(match)) {
    const index = match.keeperSide.hand.findIndex((c) => c.uid === move.uid);
    if (index < 0 || match.winner) break;
    const events = playCard(match, "keeper", index, move.lane);
    sounds.keeperPlay();
    reportEvents(events);
    render();
    markJustPlayed(match.lanes[move.lane].keeper.at(-1));
    await wait(640);
  }
  if (!match.winner) {
    match.phase = "player";
    sounds.roundStart();
    ui.status = "";
  }
  ui.busy = false;
  render();
  if (match.winner) showEndOverlay();
}

function markJustPlayed(instance) {
  if (!instance) return;
  const node = stage.querySelector(`.lane .card[data-uid="${instance.uid}"]`);
  if (node) node.classList.add("just-played");
}

// On-play burn/heal floaters over the right health bar.
function reportEvents(events) {
  for (const event of events) {
    if (event.type === "burn") {
      spawnFloater(stage, `-${event.amount} ♥`, "hurt", event.side === "player" ? 14 : 50, event.side === "player" ? 62 : 9);
      sounds.burn();
    } else if (event.type === "heal" && event.amount > 0) {
      spawnFloater(stage, `+${event.amount} ♥`, "healed", event.side === "player" ? 14 : 50, event.side === "player" ? 62 : 9);
      sounds.heal();
    } else if (event.type === "ember") {
      spawnFloater(stage, `+${event.amount} ember`, "info", 14, 70);
    }
  }
}

async function runClash() {
  const match = ui.match;
  ui.busy = true;
  ui.selectedIndex = -1;
  ui.displayHp = { player: match.player.hp, keeper: match.keeperSide.hp };
  const events = resolveClash(match);
  render();
  await wait(420);
  for (const event of events) {
    if (event.playerPower === 0 && event.keeperPower === 0) continue;
    ui.clashLane = event.lane;
    const x = 33 + event.lane * 22;
    if (event.winner === "player") {
      ui.displayHp.keeper -= event.damage;
      ui.displayHp.player -= event.thorn;
      spawnFloater(stage, `-${event.damage} ♥`, "hurt", x, 30);
      if (event.thorn) spawnFloater(stage, `thorn -${event.thorn} ♥`, "hurt", x, 58);
      sounds.clash(event.damage >= 5);
    } else if (event.winner === "keeper") {
      ui.displayHp.player -= event.damage;
      ui.displayHp.keeper -= event.thorn;
      spawnFloater(stage, `-${event.damage} ♥`, "hurt", x, 58);
      if (event.thorn) spawnFloater(stage, `thorn -${event.thorn} ♥`, "hurt", x, 30);
      sounds.clash(event.damage >= 5);
    } else {
      spawnFloater(stage, "standoff", "info", x, 44);
      sounds.standoff();
    }
    if (event.healed > 0) {
      if (event.winner === "player") ui.displayHp.player += event.healed;
      else ui.displayHp.keeper += event.healed;
    }
    render();
    await wait(780);
  }
  ui.clashLane = -1;
  ui.displayHp = null;
  ui.busy = false;
  ui.status = "";
  render();
  if (match.winner) {
    await wait(650);
    showEndOverlay();
  } else {
    sounds.deal();
    await runKeeperTurn();
  }
}

// --- player actions --------------------------------------------------------------

function onCardClicked(index) {
  const match = ui.match;
  if (!match || ui.busy || match.phase !== "player" || match.winner) return;
  if (ui.selectedIndex === index) {
    ui.selectedIndex = -1;
  } else {
    ui.selectedIndex = index;
    sounds.select();
  }
  ui.status = "";
  render();
}

function onLaneClicked(lane) {
  const match = ui.match;
  if (!match || ui.busy || match.phase !== "player" || match.winner) return;
  if (ui.selectedIndex < 0) {
    ui.status = "Select a card from your hand first, then choose its lane.";
    render();
    return;
  }
  if (!canPlay(match, "player", ui.selectedIndex, lane)) {
    const card = cardById(match.player.hand[ui.selectedIndex].id);
    ui.status = match.lanes[lane].player.length >= 2
      ? "That lane already holds two of your cards."
      : `Not enough ember: ${card.name} costs ${card.cost}, you have ${match.player.ember}. Burn a card (B) or bank for next round.`;
    sounds.click();
    render();
    return;
  }
  const events = playCard(match, "player", ui.selectedIndex, lane);
  ui.selectedIndex = -1;
  ui.status = "";
  sounds.play();
  reportEvents(events);
  render();
  markJustPlayed(match.lanes[lane].player.at(-1));
  if (match.winner) {
    ui.busy = true;
    setTimeout(showEndOverlay, 700);
  }
}

function onBurn() {
  const match = ui.match;
  if (!match || ui.busy || match.phase !== "player" || ui.selectedIndex < 0) return;
  const burned = burnCard(match, "player", ui.selectedIndex);
  if (burned) {
    ui.selectedIndex = -1;
    ui.status = `Burned ${cardById(burned.id).name} for +1 ember.`;
    sounds.burn();
    spawnFloater(stage, "+1 ember", "info", 14, 70);
  }
  render();
}

function onEndRound() {
  const match = ui.match;
  if (!match || ui.busy || match.phase !== "player" || match.winner) return;
  endPlayerTurn(match);
  sounds.click();
  runClash();
}

// --- overlays ----------------------------------------------------------------------

function showOverlay(html) {
  overlaySlot.innerHTML = `<div class="overlay">${html}</div>`;
}
function hideOverlay() {
  overlaySlot.innerHTML = "";
}

function showTitle() {
  const fanIds = ["pyre-leviathan", "worldroot", "abyss-choir", "nova-herald", "orbit-knight"];
  const fan = fanIds.map((id, i) => {
    const node = cardElement({ id }, { size: "hand" });
    node.style.transform = `rotate(${(i - 2) * 9}deg) translateY(${Math.abs(i - 2) * 13}px)`;
    return node.outerHTML;
  }).join("");
  const ladder = KEEPERS.map((keeper, i) =>
    `${i + 1}. <b>${keeper.name}</b> (${keeper.hp} ♥)`).join(" &nbsp;·&nbsp; ");
  showOverlay(`
    <div class="panel">
      <div class="game-title">LANTERNFALL</div>
      <div class="game-subtitle">A duel of the nine tides</div>
      <p class="title-blurb">The harbour lanterns have gone dark, and five Keepers hold the
      matches. Each round the Keeper commits its cards to three lanes first — read the
      scouted card, answer with element advantage, burn a dead draw for ember, or bank
      your strength for a bigger round. Higher lane power deals the difference.</p>
      <div class="title-fan">${fan}</div>
      <div class="difficulty-row">
        ${Object.entries(DIFFICULTIES).map(([key, diff]) => `
          <button class="difficulty-btn${key === "duel" ? " hero" : ""}" data-difficulty="${key}">
            ${diff.label}<small>${diff.blurb}<br>You ${diff.playerHp} ♥ · Keeper ${diff.keeperHpBonus >= 0 ? "+" : ""}${diff.keeperHpBonus} ♥</small>
          </button>`).join("")}
      </div>
      <div class="keeper-ladder">The ladder: ${ladder}</div>
    </div>`);
  overlaySlot.querySelectorAll("[data-difficulty]").forEach((button) => {
    button.addEventListener("click", () => {
      sounds.click();
      startCampaign(button.dataset.difficulty);
    });
  });
}

function showRules() {
  showOverlay(`
    <div class="panel">
      <h2>HOW TO PLAY</h2>
      <div class="rules-grid">
        <div class="rule-cell"><h3>⚔ The duel</h3>Three lanes, two cards a side in each. The Keeper
        commits first every round; then you play cards from hand, paying ember (the orange orb).
        When you end the round, lanes clash: higher total power deals the difference to the loser.</div>
        <div class="rule-cell"><h3>▲◆≈ Elements</h3>Ember beats Grove, Grove beats Tide, Tide beats
        Ember: each card facing a beaten element adds +2 power. Star cards never win or lose the
        triangle — they carry +1 starlight instead. Lane banners always show the true forecast.</div>
        <div class="rule-cell"><h3>👁 The scouted card</h3>The Keeper's most expensive hand card is
        always face-up. If it is a 4-cost epic, expect it next round and keep an answer — or take
        the lane it cannot reach.</div>
        <div class="rule-cell"><h3>🔥 Burn &amp; bank</h3>Once a round you may burn a hand card for
        +1 ember. Unspent ember banks up to +2 into next round, on top of the rising ember curve
        (3, 4, 5 … 7). Passing early is a real strategy.</div>
        <div class="rule-cell"><h3>✦ Abilities</h3>Surge rewards standing alone, Bond rewards company,
        Guard stiffens a losing lane, Thorn punishes the winner, Pierce and Drain swing the
        damage. Burn, Heal, Draw and Ember trigger the moment a card lands.</div>
        <div class="rule-cell"><h3>♥ Winning</h3>Drop the Keeper's lantern to 0 before yours falls.
        Beat all five Keepers in a run to relight the harbour. After 14 rounds the healthier
        lantern wins. Keys: 1–7 select, Q/W/E lane, B burn, Enter end.</div>
      </div>
      <div class="panel-actions"><button class="primary-btn" id="rules-close">Back to the duel</button></div>
    </div>`);
  document.getElementById("rules-close").addEventListener("click", () => {
    sounds.click();
    hideOverlay();
    if (!ui.match) showTitle();
  });
}

function statsGrid(match) {
  const cells = [
    [match.round, "Rounds"],
    [`${match.stats.damageDealt} ♥`, "Damage dealt"],
    [`${match.stats.lanesWon}–${match.stats.lanesLost}`, "Lanes won–lost"],
    [ui.campaignScore + match.score, "Score"],
  ];
  return `<div class="stats-grid">${cells.map(([value, label]) =>
    `<div class="stat-cell"><div class="stat-value">${value}</div><div class="stat-label">${label}</div></div>`).join("")}</div>`;
}

function showEndOverlay() {
  const match = ui.match;
  if (!match || !match.winner) return;
  const won = match.winner === "player";
  const lastKeeper = ui.keeperIndex >= KEEPERS.length - 1;
  if (won) {
    sounds.victory();
    if (!document.body.classList.contains("still")) spawnSparks(stage, 90);
  } else {
    sounds.defeat();
  }
  const headline = won ? (lastKeeper ? "✦ HARBOUR RELIT ✦" : "VICTORY") : "DEFEAT";
  const line = won
    ? (lastKeeper
      ? "Vesper bows, and all nine lanterns bloom over the harbour. The tide is yours."
      : `${match.endReason} ${KEEPERS[ui.keeperIndex + 1].name} is already watching from the next pier.`)
    : `${match.endReason} ${match.keeper.name} keeps the matches — for now.`;
  const nextLabel = won ? (lastKeeper ? "Play again" : `Face ${KEEPERS[ui.keeperIndex + 1].name} →`) : "Retry this Keeper";
  showOverlay(`
    <div class="panel">
      <div class="big-verdict ${won ? "win" : "lose"}">${headline}</div>
      <p class="verdict-line">${line}</p>
      <p class="verdict-line">Your lantern: <b>${Math.max(0, match.player.hp)} ♥</b> · ${match.keeper.name}: <b>${Math.max(0, match.keeperSide.hp)} ♥</b> · ${DIFFICULTIES[match.difficulty].label} · Keeper ${ui.keeperIndex + 1} of ${KEEPERS.length}</p>
      ${statsGrid(match)}
      <div class="panel-actions">
        <button class="primary-btn" id="end-next">${nextLabel}</button>
        <button class="ghost-btn" id="end-title">Title screen</button>
      </div>
    </div>`);
  document.getElementById("end-next").addEventListener("click", () => {
    sounds.click();
    if (won && !lastKeeper) {
      ui.campaignScore += match.score;
      ui.keeperIndex += 1;
      startMatch();
    } else if (won) {
      startCampaign(ui.difficulty);
    } else {
      startMatch();
    }
  });
  document.getElementById("end-title").addEventListener("click", () => {
    sounds.click();
    showTitle();
  });
}

// --- campaign wiring ------------------------------------------------------------------

function startCampaign(difficulty) {
  ui.difficulty = difficulty;
  ui.keeperIndex = 0;
  ui.campaignScore = 0;
  startMatch();
}

function startMatch(seed = Math.floor(Math.random() * 1e9)) {
  hideOverlay();
  ui.match = createMatch({ seed, difficulty: ui.difficulty, keeperIndex: ui.keeperIndex });
  ui.selectedIndex = -1;
  ui.busy = false;
  ui.clashLane = -1;
  ui.displayHp = null;
  ui.status = "";
  render();
  runKeeperTurn();
}

document.getElementById("btn-end").addEventListener("click", onEndRound);
document.getElementById("btn-burn").addEventListener("click", onBurn);
document.getElementById("btn-help").addEventListener("click", () => { sounds.click(); showRules(); });
document.getElementById("btn-sound").addEventListener("click", (event) => {
  setMuted(!isMuted());
  event.currentTarget.classList.toggle("off", isMuted());
  event.currentTarget.textContent = isMuted() ? "♪ Muted" : "♪ Sound";
  if (!isMuted()) sounds.click();
});
document.getElementById("btn-restart").addEventListener("click", () => {
  if (ui.match && !ui.busy) { sounds.click(); startMatch(); }
});
document.getElementById("btn-menu").addEventListener("click", () => { sounds.click(); showTitle(); });
stage.addEventListener("click", (event) => {
  if (event.target === stage || event.target.id === "hand-row" || event.target.id === "board") {
    ui.selectedIndex = -1;
    render();
  }
});

window.addEventListener("keydown", (event) => {
  const key = event.key.toLowerCase();
  if (key === "h") { showRules(); return; }
  if (key === "m") { document.getElementById("btn-sound").click(); return; }
  if (overlaySlot.innerHTML) {
    if (key === "escape") { hideOverlay(); if (!ui.match) showTitle(); }
    return;
  }
  if (!ui.match || ui.busy) return;
  if (key >= "1" && key <= "7") {
    const index = Number(key) - 1;
    if (index < ui.match.player.hand.length) onCardClicked(index);
  } else if (key === "q") onLaneClicked(0);
  else if (key === "w") onLaneClicked(1);
  else if (key === "e") onLaneClicked(2);
  else if (key === "b") onBurn();
  else if (key === "enter" || key === " ") { event.preventDefault(); onEndRound(); }
  else if (key === "r") startMatch();
  else if (key === "escape") { ui.selectedIndex = -1; render(); }
});

// --- screenshot staging -------------------------------------------------------------------
// ?shot=title|table|victory|defeat&seed=N renders a genuine, deterministic
// game state reached by playing the real engine, for the entry screenshots.

function stageTable(seed) {
  ui.difficulty = "duel";
  ui.keeperIndex = 2;
  ui.campaignScore = 640;
  // Play real duels from nearby seeds and keep the fullest mid-decision
  // board: cards in most lanes, both lanterns dented, ember left to spend
  // and a selected card the player can actually afford.
  let best = null;
  for (let attempt = 0; attempt < 90; attempt++) {
    const match = createMatch({ seed: seed + attempt, difficulty: "duel", keeperIndex: 2 });
    playFullRound(match);
    playFullRound(match);
    if (match.winner) continue;
    takeKeeperTurn(match);
    for (let i = 0; i < 2; i++) {
      const move = greedyPlayerMove(match);
      if (!move) break;
      if (i > 0 && match.player.ember - cardById(match.player.hand[move.handIndex].id).cost < 1) break;
      playCard(match, "player", move.handIndex, move.lane);
    }
    if (match.winner) continue;
    const occupied = match.lanes.reduce((sum, lane) =>
      sum + (lane.player.length ? 1 : 0) + (lane.keeper.length ? 1 : 0), 0);
    const onBoard = match.lanes.reduce((sum, lane) => sum + lane.player.length + lane.keeper.length, 0);
    const affordable = match.player.hand.findIndex((c) => cardById(c.id).cost <= match.player.ember);
    const elementsShown = new Set([
      ...match.player.hand.map((c) => cardById(c.id).el),
      ...match.lanes.flatMap((lane) => [...lane.player, ...lane.keeper].map((c) => cardById(c.id).el)),
    ]).size;
    const quality = occupied * 10 + onBoard * 3 + match.player.hand.length * 2 + elementsShown * 3
      + (match.player.hp < match.player.maxHp ? 9 : 0)
      + (match.keeperSide.hp < match.keeperSide.maxHp ? 9 : 0)
      + (affordable >= 0 ? 6 : 0) + Math.min(3, match.player.ember);
    if (!best || quality > best.quality) best = { match, quality, affordable };
  }
  ui.match = best.match;
  ui.selectedIndex = best.affordable >= 0 ? best.affordable : -1;
  ui.status = "";
  render();
}

function stageEnd(seed, wantWin) {
  for (let attempt = 0; attempt < 60; attempt++) {
    ui.difficulty = wantWin ? "duel" : "master";
    ui.keeperIndex = wantWin ? 1 : 4;
    ui.campaignScore = wantWin ? 480 : 1250;
    const match = createMatch({
      seed: seed + attempt,
      difficulty: ui.difficulty,
      keeperIndex: ui.keeperIndex,
    });
    ui.match = match;
    let guard = 0;
    while (!match.winner && guard++ < 20) {
      if (wantWin) {
        playFullRound(match);
      } else {
        // A weak line: dump the first affordable card into the west lane.
        takeKeeperTurn(match);
        let played = true;
        while (played && !match.winner) {
          played = false;
          for (let i = 0; i < match.player.hand.length; i++) {
            if (canPlay(match, "player", i, 0)) {
              playCard(match, "player", i, 0);
              played = true;
              break;
            }
          }
        }
        if (!match.winner) {
          endPlayerTurn(match);
          resolveClash(match);
        }
      }
    }
    if ((match.winner === "player") === wantWin) {
      ui.selectedIndex = -1;
      render();
      showEndOverlay();
      return;
    }
  }
  render();
}

function boot() {
  const params = new URLSearchParams(window.location.search);
  const shot = params.get("shot");
  const seed = Number(params.get("seed") ?? 7) || 7;
  if (shot) document.body.classList.add("still");
  if (shot === "table") { stageTable(seed); return; }
  if (shot === "victory") { stageEnd(seed, true); return; }
  if (shot === "defeat") { stageEnd(seed, false); return; }
  // Behind the title, a real duel is already on the table.
  ui.match = createMatch({ seed, difficulty: "duel", keeperIndex: 0 });
  takeKeeperTurn(ui.match);
  render();
  showTitle();
}

boot();
