/* Relic talents (the "Great Sage's Talents" each relic unlocks).
 *
 * Every relic has 3 talents. On a first playthrough (NG) you can pick 1 per relic,
 * NG+1 lets you have 2, and from NG+2 on you can have all 3 (18 in total).
 * A build stores the ones it uses as  "relicOptions": { "Envious Tongue": ["Spread the Word"] }.
 *
 * Names and effects from https://maxroll.gg/black-myth-wukong/guides/black-myth-wukong-relic-and-perk-guide
 */
window.WUKONG_RELIC_TALENTS = (() => {
  const freedMind = [
    { name: "Elegance in Simplicity", effect: "Moderately increases Light Attack damage." },
    { name: "Unified Minds", effect: "When the Destined One performs certain powerful moves, the duplicates follow suit." },
    { name: "Unbegotten, Undying", effect: "For a short time after the Life-Saving Strand activates, escape death and gain significant damage reduction." },
  ];
  return {
    "Craving Eyes": [
      { name: "Opportune Watcher", effect: "Greatly increases Focus gained from consecutive successful Light Attack hits." },
      { name: "Eagle Eye", effect: "A successful Unveiling Strike hit massively reduces Cloud Step's cooldown." },
      { name: "Keen Insight", effect: "Considerably increases Critical Hit Damage." },
    ],
    "Envious Tongue": [
      { name: "Refreshing Taste", effect: "After taking medicine, the next attack gets more Critical Hit Chance." },
      { name: "Spread the Word", effect: "Immobilize also affects all enemies around the target." },
      { name: "Tongue of A Connoisseur", effect: "Each equipped Soak slightly increases the health your Drink restores." },
    ],
    "Fuming Ears": [
      { name: "All Ears", effect: "Slightly extends the invincibility of the first move of all Varied Combos." },
      { name: "Sound as A Bell", effect: "Narrows Rock Solid's deflect window, but a successful deflect refunds half its Mana cost." },
      { name: "Whistling Wind", effect: "Temporarily increases Attack after a Perfect Dodge." },
    ],
    "Grieved Body": [
      { name: "Nimble Body", effect: "Massively reduces the Stamina cost of all Charged Heavy Attacks." },
      { name: "Everlasting Vitality", effect: "Considerably increases Max Health." },
      { name: "Divine Safeguard", effect: "Considerably increases Four Banes resistance." },
    ],
    "Hubris Nose": [
      { name: "Lingering Aroma", effect: "Moderate damage bonus for a short time after casting a spell." },
      { name: "In One Breath", effect: "Focus can charge up to 4 points while standing in the Ring of Fire." },
      { name: "Hold Breath", effect: "Moderately extends dodge invincibility." },
    ],
    // The catalog lists this relic under both spellings.
    "Freed Mind": freedMind,
    "Free Mind": freedMind,
  };
})();
