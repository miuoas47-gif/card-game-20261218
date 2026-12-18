// DOM rendering for Lanternfall: card faces drawn entirely in code (CSS
// gradients plus one inline SVG emblem per element), the three lanes with
// live power forecasts, hands, health bars and ember orbs. The controller
// in main.js owns state; everything here is a pure function of it.

import { ELEMENTS, LANE_NAMES, cardById } from "./cards.js";
import { LANE_CAPACITY, effectivePower } from "./engine.js";

// One emblem per element, drawn as paths so suits read by shape as well as
// colour at thumbnail size: flame, leaf, wave, star.
const EMBLEMS = {
  ember: '<path d="M32 4 C38 18 50 24 50 40 a18 18 0 1 1 -36 0 C14 28 24 22 27 12 C30 18 33 20 35 21 C33 15 32 9 32 4 Z"/>',
  grove: '<path d="M52 8 C30 10 14 24 12 48 C14 54 18 56 24 55 C44 50 54 32 52 8 Z M16 52 C24 38 36 26 48 16 C38 30 28 42 16 52 Z"/>',
  tide: '<path d="M4 24 C14 12 24 12 32 24 C40 36 50 36 60 24 L60 34 C50 46 40 46 32 34 C24 22 14 22 4 34 Z M4 44 C14 32 24 32 32 44 C40 56 50 56 60 44 L60 54 C50 64 40 64 32 54 C24 44 14 44 4 54 Z"/>',
  star: '<path d="M32 2 L39 24 L62 24 L43 38 L50 61 L32 47 L14 61 L21 38 L2 24 L25 24 Z"/>',
};

export function emblemSvg(element) {
  return `<svg class="emblem" viewBox="0 0 64 64" aria-hidden="true"><g fill="currentColor">${EMBLEMS[element]}</g></svg>`;
}

function el(tag, className, html) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (html !== undefined) node.innerHTML = html;
  return node;
}

// A card face. `size` is "hand" (full text), "lane" (compact) or "mini"
// (the scouted Keeper card). Cost orb top-left, power badge bottom-left:
// the two numbers a player compares never move.
export function cardElement(instance, { size = "hand", selected = false, affordable = true, justPlayed = false } = {}) {
  const card = cardById(instance.id ?? instance);
  const element = ELEMENTS[card.el];
  const node = el("div", `card card-${size} rarity-${card.rarity}${selected ? " selected" : ""}${affordable ? "" : " unaffordable"}${justPlayed ? " just-played" : ""}`);
  node.style.setProperty("--el", element.color);
  node.style.setProperty("--el-deep", element.deep);
  node.dataset.uid = instance.uid ?? "";
  node.title = `${card.name} — ${card.cost} ember, ${card.power} power. ${card.text}`;
  node.innerHTML = `
    <div class="card-top">
      <span class="cost-orb" title="Ember cost">${card.cost}</span>
      <span class="card-name">${card.name}</span>
    </div>
    <div class="card-art">${emblemSvg(card.el)}<span class="art-glyph">${element.glyph}</span></div>
    <div class="card-meta"><span class="element-tag">${element.glyph} ${element.name}</span><span class="rarity-tag">${card.rarity}</span></div>
    <p class="card-text">${card.text}</p>
    <span class="power-badge" title="Power">${card.power}</span>`;
  return node;
}

export function cardBackElement(small = false) {
  const node = el("div", `card-back${small ? " card-back-small" : ""}`);
  node.innerHTML = `<span class="back-lantern">✦</span><span class="back-ring"></span>`;
  return node;
}

export function healthBar(label, hp, maxHp, hue) {
  const shown = Math.max(0, hp);
  const pct = Math.max(0, Math.min(100, (shown / maxHp) * 100));
  const wrap = el("div", "health");
  wrap.innerHTML = `
    <div class="health-label"><span>${label}</span><strong>${shown} / ${maxHp} ♥</strong></div>
    <div class="health-track"><div class="health-fill${pct <= 30 ? " low" : ""}" style="width:${pct}%;--hue:${hue}"></div></div>`;
  return wrap;
}

export function emberOrbs(ember, banked) {
  const wrap = el("div", "ember-row");
  const total = Math.max(ember, 0);
  let html = '<span class="ember-label">Ember</span>';
  for (let i = 0; i < total; i++) html += '<span class="ember-orb lit">●</span>';
  if (total === 0) html += '<span class="ember-none">spent</span>';
  if (banked > 0) html += `<span class="banked-tag">+${banked} banked</span>`;
  wrap.innerHTML = html;
  return wrap;
}

// The three lanes. Each banner shows both effective powers and who is
// ahead, so the clash result is never a surprise — only a decision.
export function lanesElement(match, { targetable = false, clashLane = -1, onLane = null } = {}) {
  const wrap = el("div", "lanes");
  for (let lane = 0; lane < 3; lane++) {
    const playerPower = effectivePower(match, lane, "player");
    const keeperPower = effectivePower(match, lane, "keeper");
    const column = el("div", `lane${targetable ? " targetable" : ""}${clashLane === lane ? " clashing" : ""}`);
    column.dataset.lane = String(lane);

    const keeperSlots = el("div", "lane-slots lane-slots-keeper");
    for (const instance of match.lanes[lane].keeper) keeperSlots.append(cardElement(instance, { size: "lane" }));
    for (let i = match.lanes[lane].keeper.length; i < LANE_CAPACITY; i++) keeperSlots.append(el("div", "slot-empty"));

    const margin = playerPower - keeperPower;
    const verdict = margin > 0 ? `You +${margin}` : margin < 0 ? `Keeper +${-margin}` : playerPower > 0 ? "Standoff" : "Unclaimed";
    const verdictClass = margin > 0 ? "ahead" : margin < 0 ? "behind" : "even";
    const banner = el("div", "lane-banner", `
      <span class="lane-name">${LANE_NAMES[lane]}</span>
      <span class="lane-powers"><b class="pow-keeper">${keeperPower}</b><span class="vs">vs</span><b class="pow-player">${playerPower}</b></span>
      <span class="lane-verdict ${verdictClass}">${verdict}</span>`);

    const playerSlots = el("div", "lane-slots lane-slots-player");
    for (const instance of match.lanes[lane].player) playerSlots.append(cardElement(instance, { size: "lane" }));
    for (let i = match.lanes[lane].player.length; i < LANE_CAPACITY; i++) playerSlots.append(el("div", "slot-empty"));

    column.append(keeperSlots, banner, playerSlots);
    if (onLane) column.addEventListener("click", () => onLane(lane));
    wrap.append(column);
  }
  return wrap;
}

// Keeper's hand: backs for the hidden cards, and the scouted card face-up
// with a label, because reading it is a core decision of the game.
export function keeperHandElement(match) {
  const wrap = el("div", "keeper-hand");
  const scouted = match.keeperSide.hand.find((c) => c.uid === match.scoutedUid);
  const backs = el("div", "keeper-backs");
  const hidden = match.keeperSide.hand.length - (scouted ? 1 : 0);
  for (let i = 0; i < hidden; i++) {
    const back = cardBackElement(true);
    back.style.transform = `rotate(${(i - (hidden - 1) / 2) * 4}deg) translateY(${Math.abs(i - (hidden - 1) / 2) * 3}px)`;
    backs.append(back);
  }
  if (hidden === 0 && !scouted) backs.append(el("span", "hand-empty", "Keeper's hand is empty"));
  wrap.append(backs);
  if (scouted) {
    const scoutWrap = el("div", "scouted");
    scoutWrap.append(el("span", "scouted-label", "👁 Scouted"));
    scoutWrap.append(cardElement(scouted, { size: "mini" }));
    wrap.append(scoutWrap);
  }
  return wrap;
}

export function playerHandElement(match, { selectedIndex = -1, interactive = false, onCard = null } = {}) {
  const wrap = el("div", "player-hand");
  match.player.hand.forEach((instance, index) => {
    const card = cardById(instance.id);
    const node = cardElement(instance, {
      size: "hand",
      selected: index === selectedIndex,
      affordable: card.cost <= match.player.ember,
    });
    node.style.setProperty("--fan", `${(index - (match.player.hand.length - 1) / 2) * 2.2}deg`);
    node.style.zIndex = String(index + 1);
    if (interactive && onCard) {
      node.classList.add("playable");
      node.addEventListener("click", (event) => {
        event.stopPropagation();
        onCard(index);
      });
    }
    const keyHint = el("span", "key-hint", String(index + 1));
    node.append(keyHint);
    wrap.append(node);
  });
  if (match.player.hand.length === 0) wrap.append(el("span", "hand-empty", "Your hand is empty — end the round to draw."));
  return wrap;
}

// Floating combat text ("-5 ♥", "+3 ♥") that rises and fades over a target.
export function spawnFloater(stage, text, className, xPct, yPct) {
  const node = el("div", `floater ${className}`, text);
  node.style.left = `${xPct}%`;
  node.style.top = `${yPct}%`;
  stage.append(node);
  setTimeout(() => node.remove(), 1500);
}

// Victory confetti: lantern sparks in the four element colours.
export function spawnSparks(stage, count = 90) {
  const colors = Object.values(ELEMENTS).map((e) => e.color);
  for (let i = 0; i < count; i++) {
    const spark = el("span", "spark");
    spark.style.left = `${Math.random() * 100}%`;
    spark.style.background = colors[i % colors.length];
    spark.style.animationDelay = `${Math.random() * 0.7}s`;
    spark.style.animationDuration = `${1.8 + Math.random() * 1.6}s`;
    stage.append(spark);
    setTimeout(() => spark.remove(), 4200);
  }
}
