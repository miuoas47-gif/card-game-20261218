// Lanternfall card pool: four elements, twenty original cards, and the
// Keeper ladder. Pure data plus small deck builders; no DOM, no randomness
// of its own (the engine passes in a seeded shuffler).

export const ELEMENTS = {
  ember: { name: "Ember", beats: "grove", color: "#ff7a3c", deep: "#8f2d12", glyph: "▲" },
  grove: { name: "Grove", beats: "tide", color: "#7ed957", deep: "#1e5c2e", glyph: "◆" },
  tide: { name: "Tide", beats: "ember", color: "#3ec6e0", deep: "#114e6e", glyph: "≈" },
  star: { name: "Star", beats: null, color: "#ffd166", deep: "#7a5410", glyph: "✦" },
};

// ability kinds the engine understands:
//   burn   deal N damage to the opposing duelist when played
//   heal   restore N of your own health when played
//   draw   draw N cards when played
//   ember  gain N ember (this turn's energy) when played
//   surge  +N power while it is alone in its lane
//   bond   +N power for each other friendly card in its lane
//   guard  +N power while its lane is behind on raw power
//   pierce its lane deals +N extra damage when it wins
//   thorn  if its lane loses, the winner takes N damage too
//   drain  if its lane wins, heal N
export const CARD_POOL = [
  { id: "cinder-imp", name: "Cinder Imp", el: "ember", cost: 1, power: 2, rarity: "common",
    text: "A quick spark with sharp elbows.", ability: null },
  { id: "ash-runner", name: "Ash Runner", el: "ember", cost: 1, power: 1, rarity: "common",
    text: "Burn 1 when played.", ability: { kind: "burn", amount: 1 } },
  { id: "flame-dancer", name: "Flame Dancer", el: "ember", cost: 2, power: 3, rarity: "common",
    text: "Surge +2 while alone in its lane.", ability: { kind: "surge", amount: 2 } },
  { id: "kiln-warden", name: "Kiln Warden", el: "ember", cost: 3, power: 4, rarity: "rare",
    text: "Guard +3 while its lane is behind.", ability: { kind: "guard", amount: 3 } },
  { id: "pyre-leviathan", name: "Pyre Leviathan", el: "ember", cost: 4, power: 7, rarity: "epic",
    text: "Pierce +2: its lane hits harder when it wins.", ability: { kind: "pierce", amount: 2 } },

  { id: "moss-sprite", name: "Moss Sprite", el: "grove", cost: 1, power: 2, rarity: "common",
    text: "Soft feet, stubborn roots.", ability: null },
  { id: "briar-hound", name: "Briar Hound", el: "grove", cost: 2, power: 2, rarity: "common",
    text: "Thorn 2: if its lane loses, the winner bleeds too.", ability: { kind: "thorn", amount: 2 } },
  { id: "lantern-oak", name: "Lantern Oak", el: "grove", cost: 2, power: 3, rarity: "common",
    text: "Bond +1 for each other ally in its lane.", ability: { kind: "bond", amount: 1 } },
  { id: "verdant-sage", name: "Verdant Sage", el: "grove", cost: 3, power: 3, rarity: "rare",
    text: "Heal 3 when played.", ability: { kind: "heal", amount: 3 } },
  { id: "worldroot", name: "Worldroot", el: "grove", cost: 4, power: 6, rarity: "epic",
    text: "Drain 3: heal when its lane wins.", ability: { kind: "drain", amount: 3 } },

  { id: "foam-skitter", name: "Foam Skitter", el: "tide", cost: 1, power: 2, rarity: "common",
    text: "Gone before the splash lands.", ability: null },
  { id: "tide-reader", name: "Tide Reader", el: "tide", cost: 2, power: 2, rarity: "common",
    text: "Draw 1 when played.", ability: { kind: "draw", amount: 1 } },
  { id: "current-lancer", name: "Current Lancer", el: "tide", cost: 2, power: 4, rarity: "common",
    text: "Surge +1 while alone in its lane.", ability: { kind: "surge", amount: 1 } },
  { id: "mirror-eel", name: "Mirror Eel", el: "tide", cost: 3, power: 4, rarity: "rare",
    text: "Guard +2 while its lane is behind.", ability: { kind: "guard", amount: 2 } },
  { id: "abyss-choir", name: "Abyss Choir", el: "tide", cost: 4, power: 6, rarity: "epic",
    text: "Draw 1 and burn 1 when played.", ability: { kind: "draw", amount: 1, extra: { kind: "burn", amount: 1 } } },

  { id: "wisp-broker", name: "Wisp Broker", el: "star", cost: 1, power: 1, rarity: "common",
    text: "Gain 1 ember when played.", ability: { kind: "ember", amount: 1 } },
  { id: "comet-fox", name: "Comet Fox", el: "star", cost: 2, power: 3, rarity: "common",
    text: "Starlight: +1 power against any element.", ability: { kind: "starlight", amount: 1 } },
  { id: "orbit-knight", name: "Orbit Knight", el: "star", cost: 3, power: 5, rarity: "rare",
    text: "Starlight: +1 power against any element.", ability: { kind: "starlight", amount: 1 } },
  { id: "eclipse-moth", name: "Eclipse Moth", el: "star", cost: 3, power: 3, rarity: "rare",
    text: "Heal 2 and draw 1 when played.", ability: { kind: "heal", amount: 2, extra: { kind: "draw", amount: 1 } } },
  { id: "nova-herald", name: "Nova Herald", el: "star", cost: 5, power: 8, rarity: "epic",
    text: "Burn 2 when played. The sky applauds.", ability: { kind: "burn", amount: 2 } },
];

const BY_ID = new Map(CARD_POOL.map((card) => [card.id, card]));
export function cardById(id) {
  return BY_ID.get(id);
}

// How many copies of each card a duelist's deck carries. Cheap cards are
// plentiful so early rounds always offer a real choice; epics are singletons
// you plan a round around.
const DECK_COPIES = { common: 3, rare: 2, epic: 1 };

export function buildDeckIds(keeperTier = 0) {
  const ids = [];
  for (const card of CARD_POOL) {
    let copies = DECK_COPIES[card.rarity];
    // Higher Keepers trade a few commons for extra rares: same deck size,
    // sharper draws.
    if (keeperTier >= 2 && card.rarity === "rare") copies += 1;
    if (keeperTier >= 2 && card.rarity === "common" && card.cost === 1) copies -= 1;
    for (let i = 0; i < copies; i++) ids.push(card.id);
  }
  return ids;
}

// The campaign: five Keepers guarding the nine lanterns. Each is tougher and
// plays a cleaner game; beating one unlocks the next duel in the same run.
export const KEEPERS = [
  { name: "Pell the Lamplighter", title: "Keeper of the First Lantern", hp: 22, skill: 0.45, hue: "#ffb35c" },
  { name: "Sister Brume", title: "Keeper of the Mist Lanterns", hp: 25, skill: 0.62, hue: "#7fd4e8" },
  { name: "Old Man Thicket", title: "Keeper of the Root Lanterns", hp: 28, skill: 0.78, hue: "#9be15d" },
  { name: "The Ashen Twins", title: "Keepers of the Ember Lanterns", hp: 31, skill: 0.9, hue: "#ff8a5c" },
  { name: "Vesper, Ninth Keeper", title: "Keeper of the Last Lantern", hp: 35, skill: 1.0, hue: "#ffd166" },
];

export const LANE_NAMES = ["West Shoal", "Lantern Bridge", "East Shoal"];
