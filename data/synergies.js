/* Known synergies, used by the Editor's "Synergies" panel to suggest items for a build.
 *
 * Each entry lists items (slot type + exact name from data/catalog.js) that work together.
 *  - kind "set":    matching armor pieces. The set bonus text isn't stored here; the panel links the wiki.
 *  - kind "combo":  items that work together. "source" says where the claim comes from:
 *                   "game" = the item's own in-game description (data/stats.js),
 *                   "builds" = the notes of the builds in data/loadouts.json.
 *  - "core": true   marks a combo that is a good starting point for a new build ("Start from a core").
 *
 * Add your own: copy an entry, give it a new id, and list the items. Names that don't match
 * data/catalog.js still work, they just show initials instead of a picture.
 */
window.WUKONG_SYNERGIES = (() => {
  const set = (id, name, pieces, extra = {}) => ({
    id, name, kind: "set",
    items: [["headgear", pieces[0]], ["chest", pieces[1]], ["arms", pieces[2]], ["legs", pieces[3]]]
      .filter(([, n]) => n).map(([cat, n]) => ({ cat, name: n })),
    why: "Matching armor set: wearing more pieces of it unlocks its set bonus.",
    ...extra,
  });
  const it = (cat, name) => ({ cat, name });

  return [
    // ---------- armor sets ----------
    set("set-bull-king", "Bull King set", ["Bull King's Mask", "Bull King's Shan Wen Armor", "Bull King's Bracers", "Bull King's Greaves"],
      { why: "Matching armor set. In your Spellbinder Tank it's the max-attack set: tenacity and Focus on hit.", tags: ["tank", "defense"] }),
    set("set-golden", "Golden set", ["Golden Mask of Fury", "Golden Embroidered Shirt", "Golden Armguard", "Golden Greaves"],
      { why: "Matching armor set. Your Stunlock builds run the full set (not the Great Sage set).", tags: ["stun", "freeze"] }),
    set("set-yaksha", "Yaksha King set", ["Yaksha Mask of Outrage", "Embroidered Shirt of Outrage", "Yaksha Bracers of Outrage", "Yaksha Greaves of Outrage"],
      { why: "Matching armor set (from the Chapter 5 final boss). Your Glass Cannon and 15 Sun Wukong One-Shot builds use the full set.", tags: ["glass-cannon", "burst"] }),
    set("set-centipede", "Centipede set", ["Centipede Hat of Transcendence", "Centipede Qiang-Jin Armor", "Centipede Spiked Armguard", "Centipede Gaiters of Transcendence"],
      { why: "Matching armor set. Spellbinder Poison pairs it with Venomous Armguard and the Leeching Centipede Staff.", tags: ["poison"] }),
    set("set-great-sage", "Great Sage set", ["Golden Feng-Tail Crown", "Gold Suozi Armor", "Dian-Cui Loong-Soaring Bracers", "Lotus Silk Cloudtreaders"]),
    set("set-old-heaven", "Old Heaven set", ["Golden Feng-Tail Crown (Original)", "Gold Suozi Armor (Original)", "Dian-Cui Loong-Soaring Bracers (Original)", "Lotus Silk Cloudtreaders (Original)"],
      { why: "Matching armor set (Common versions of the Great Sage pieces). Its 4-piece bonus raises Defense for every relic talent you've awakened.", tags: ["defense"] }),
    set("set-pilgrim", "Pilgrim set", ["Pilgrim's Headband", "Pilgrim's Garb", "Pilgrim's Wristwraps", "Pilgrim's Legwraps"],
      { why: "Matching armor set. Your Speed (Zoomies) build runs the full set.", tags: ["speed"] }),
    set("set-opulence", "Opulence set", ["Lion Head of Opulence", "Red Silk Robe of Opulence", "Armguard of Opulence", "Buskins of Opulence"]),
    set("set-folk-opera", "Folk Opera set", ["Folk Opera Mask", "Folk Opera Almsgiving Armor", "Folk Opera Leather Bracers", "Folk Opera Buskins"]),
    set("set-galeguard", "Galeguard set", ["Galeguard Beast Mask", "Galeguard Beastmaw Armor", "Galeguard Bracers", "Galeguard Greaves"]),
    set("set-bronze", "Bronze set", ["Bronze Monkey Mask", "Bronze Brocade Battlerobe", "Bronze Armguard", "Bronze Buskins"]),
    set("set-non-pure", "Non-Pure set", ["Non-Pure Broken Mask", "Non-Pure Armor of Coiling Loong", "Non-Pure Gauntlets", "Non-Pure Greaves"]),
    set("set-ebongold", "Ebongold set", [null, "Ebongold Silk Robe", "Ebongold Armguard", "Ebongold Gaiters"]),
    set("set-loongscale", "Loongscale set", [null, "Loongscale Battlerobe", "Loongscale Armguard", "Loongscale Greaves"]),
    set("set-serpentscale", "Serpentscale set", [null, "Serpentscale Battlerobe", "Serpentscale Bracers", "Serpentscale Gaiters"]),
    set("set-iron-tough", "Iron-Tough set", [null, "Iron-Tough Armor", "Iron-Tough Gauntlets", "Iron-Tough Greaves"]),
    set("set-ochre", "Ochre set", [null, "Ochre Battlerobe", "Ochre Armguard", "Ochre Greaves"]),

    // ---------- from the items' own descriptions ----------
    { id: "sun-crow-moon-rabbit", name: "Sun Crow + Moon Rabbit", kind: "combo", source: "game",
      items: [it("curio", "Gold Sun Crow"), it("curio", "Jade Moon Rabbit")],
      why: "Each one's bonus is enhanced when the other is equipped (damage bonus + damage reduction)." },
    { id: "three-hill-spear", name: "Three-Hill Crown + Tri-Point Spear", kind: "combo", source: "game",
      items: [it("headgear", "Three-Hill Crown"), it("weapon", "Tri-Point Double-Edged Spear")],
      why: "Three-Hill Crown enhances the Light Attack combo when equipped with the Tri-Point Double-Edged Spear." },
    { id: "cloud-step-unveiling", name: "Cloud Step Unveiling Strike", kind: "combo", source: "game",
      items: [it("spell", "Cloud Step"), it("legs", "Ebongold Gaiters"), it("weapon", "Wind Bear Staff")],
      why: "Ebongold Gaiters raise Unveiling Strike damage and Wind Bear Staff raises its crit chance, both after Cloud Step." },
    { id: "cloud-step-lantern", name: "Cloud Step + Auspicious Lantern", kind: "combo", source: "game",
      items: [it("spell", "Cloud Step"), it("curio", "Auspicious Lantern")],
      why: "In Cloud Step the lantern raises Attack (at a big cost to Maximum Health)." },
    { id: "rock-solid-gauntlets", name: "Rock Solid + Iron-Tough Gauntlets", kind: "combo", source: "game",
      items: [it("spell", "Rock Solid"), it("arms", "Iron-Tough Gauntlets")],
      why: "A successful Rock Solid deflection boosts the damage of your next attack." },
    { id: "ring-of-fire-lantern", name: "Ring of Fire + Palace Lantern", kind: "combo", source: "game",
      items: [it("spell", "Ring of Fire"), it("curio", "Ever-Burning Palace Lantern")],
      why: "Inside Ring of Fire, Light Attacks inflict Scorch damage." },

    // ---------- from your builds ----------
    { id: "preservation-orb-glitch", name: "Spell Binder glitch setup", kind: "combo", source: "builds", core: true,
      items: [it("curio", "Preservation Orb"), it("keyitem", "Incense Trail Talisman"), it("curio", "Back Scratcher"), it("spell", "Spell Binder")],
      why: "The Incense Trail Talisman triggers the Preservation Orb glitch; swap the orb for a Back Scratcher, then cast Spell Binder.",
      tags: ["cheese", "glitch", "spellbind"] },
    { id: "dark-iron-defense", name: "Dark Iron Staff + heavy armor", kind: "combo", source: "builds",
      items: [it("weapon", "Dark Iron Staff"), it("headgear", "Bull King's Mask"), it("chest", "Bull King's Shan Wen Armor"), it("curio", "Gold Spikeplate")],
      why: "Dark Iron Staff turns your defense into attack, so stack defense (Full Defense build).", tags: ["tank", "defense"] },
    { id: "damage-reduction-pair", name: "Passive damage reduction", kind: "combo", source: "builds",
      items: [it("vessel", "Wind Tamer"), it("spirit", "Earth Rakshasa (Spirit)")],
      why: "Both give passive damage reduction (Safer Glass Cannon, Spellbinder Tank).", tags: ["defense"] },
    { id: "self-poison-crit", name: "Self-poison crit drink", kind: "combo", source: "builds", core: true,
      items: [it("drink", "Loong Balm"), it("soak", "Deathstinger"), it("soak", "Tiger Relic")],
      why: "Deathstinger and Tiger Relic in Loong Balm poison you on purpose for crit chance (Spellbinder Poison).", tags: ["poison", "crit"] },
    { id: "centipede-poison", name: "Centipede poison kit", kind: "combo", source: "builds",
      items: [it("weapon", "Leeching Centipede Staff"), it("arms", "Venomous Armguard"), it("spirit", "Elder Amourworm (Spirit)")],
      why: "The staff heals you from varied combos; Elder Amourworm is the best spirit for crit here.", tags: ["poison", "crit"] },
    { id: "zoomies-drink", name: "Zoomies drink", kind: "combo", source: "builds", core: true,
      items: [it("drink", "Bluebridge Romance"), it("soak", "Deathstinger"), it("soak", "Double-Combed Rooster Blood")],
      why: "Rooster Blood instantly cleanses the poison and gives the movement boost.", tags: ["speed", "movement"] },
    { id: "freeze-stunlock", name: "Freeze stunlock", kind: "combo", source: "builds", core: true,
      items: [it("vessel", "Plantain Fan"), it("spirit", "Apramana Bat (Spirit)"), it("spell", "Immobilize"), it("drink", "Sunset of the Nine Skies")],
      why: "Plantain Fan, freeze with Apramana Bat, 4-focus heavy slam, repeat. Switch to Immobilize when a boss builds resistance.", tags: ["stun", "freeze"] },
    { id: "crit-curios", name: "Crit curios", kind: "combo", source: "builds",
      items: [it("curio", "Cat Eye Beads"), it("curio", "Beast Buddha")],
      why: "Both raise crit chance; your builds fill spare curio slots with them.", tags: ["crit"] },
    { id: "glass-cannon-core", name: "Glass cannon damage", kind: "combo", source: "builds", core: true,
      items: [it("gourd", "Immortal Blessing Gourd"), it("soak", "Tiger Relic"), it("curio", "Tiger Tendon Belt"), it("curio", "Stone Tiger Tally"), it("spirit", "Snake Sheriff (Spirit)"), it("vessel", "Weaver's Needle")],
      why: "Everything on damage: one hit kills you, but bosses melt even at high NG+.", tags: ["glass-cannon", "crit"] },
    { id: "safe-heals", name: "Real heals", kind: "combo", source: "builds",
      items: [it("gourd", "Supreme Gourd"), it("drink", "Loong Balm"), it("relic", "Envious Tongue")],
      why: "Supreme Gourd with Loong Balm heals properly; Envious Tongue's Tongue of A Connoisseur stretches it per soak.", tags: ["defense"] },
    { id: "pluck-one-shot", name: "15 Sun Wukong one-shot", kind: "combo", source: "builds", core: true,
      items: [it("spell", "A Pluck of Many"), it("relic", "Freed Mind"), it("consumable", "Septenary Heartfire Pill"), it("spell", "Cloud Step"), it("weapon", "Fanged Cyan Staff")],
      why: "Freed Mind's Unified Minds makes the clones copy your moves; the Heartfire Pill resets A Pluck of Many for 14 clones.", tags: ["one-shot", "burst"] },
  ];
})();
