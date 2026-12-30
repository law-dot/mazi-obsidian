/** English edition of the sample character / setting / event / scene / item / manuscript cards. */
export const CHARACTERS_EN = [
  { name: 'Shen Yan', gender: 'Male', age: '24', role: 'Protagonist', tags: ['Protagonist', 'Lamp maker', 'Qinglan Town'],
    color: '#5B8FF9', summary: 'A young lamp maker tending the Old Lamp Shop, drawn into a twenty-year-old case by a bronze lamp returned on a rainy night.',
    aliases: ['Yan', 'Master Shen'], want: 'Find out why his father was struck from the Lamp Registry', need: 'Learn to share the burden with others',
    relations: [{ target: 'Lin Wanzhao', type: 'Old acquaintance', note: 'Holds the other half of the Ferry Pact' }, { target: 'Ajin', type: 'Master and apprentice' }],
    bio: 'Born and raised in the lamp shop. He was seven when his father disappeared; all he remembers is the man wiping the bronze lamp beneath the eaves before he left. Afterward he learned lamp making from the town\'s old craftsmen and took over the shop at sixteen. A man of few words with steady hands.' },
  { name: 'Lin Wanzhao', gender: 'Female', age: '26', role: 'Major Character', tags: ['Night watcher', 'Ferry'],
    color: '#5AD8A6', summary: 'Qinglan Town\'s night watcher, keeper of an old token that opens the door of the Gu Family Old House.',
    aliases: ['Watcher Lin'], want: 'Learn who the Ferry Pact truly bound', need: 'Stop hiding half the answer on everyone else\'s behalf',
    relations: [{ target: 'Shen Yan', type: 'Old acquaintance', note: 'Saw his father\'s lamp in the treasury as a child' }, { target: 'Gu Changfeng', type: 'Elder' }],
    bio: 'Grew up by the ferry. She patrols the streets at night with a lantern and knows the footfalls of every alley in town. Her father was one of the lamp keepers; the old token he left never leaves her side, though she rarely speaks of its use.' },
  { name: 'Gu Changfeng', gender: 'Male', age: '58', role: 'Supporting Character', tags: ['Retired constable', 'Case file'],
    color: '#F6BD16', summary: 'A retired constable who kept a copied page of the twenty-year-old treasury fire case file.',
    aliases: ['Old Gu'], want: 'Say at last what went unsaid back then', need: 'Admit that silence was also a form of shelter',
    relations: [{ target: 'Shen Yan', type: 'Friend\'s son' }, { target: 'Lin Wanzhao', type: 'Elder' }],
    bio: 'Served thirty years at the prefectural yamen; his last case was the treasury fire. He resigned the year it was closed and moved into the old house alone, his pipe perpetually unlit. The town calls him addled; only he knows where that page of paper is hidden.' },
  { name: 'Ajin', gender: 'Female', age: '15', role: 'Supporting Character', tags: ['Apprentice', 'Lamp shop'],
    color: '#945FB9', summary: 'An apprentice at the lamp shop whose father\'s name also appeared on the Lamp Registry.',
    aliases: ['Little Jin'], want: 'Recover her father\'s page from the register herself', need: 'Understand that she need not take every risk alone',
    relations: [{ target: 'Shen Yan', type: 'Master and apprentice' }],
    bio: 'Sent to learn the craft three years ago; diligent with her hands and sparing with words. On the first and fifteenth of each lunar month she vanishes for an entire night and returns with river mud on her cuffs. Shen Yan never asks, and she never explains.' },
  { name: 'Xie Wujiu', gender: 'Male', age: '33', role: 'Antagonist', tags: ['Silk merchant', 'Green silk'],
    color: '#E8684A', summary: 'An outsider silk merchant who knows far too much about the Ferry Pact and the Lamp Registry.',
    aliases: ['Merchant Xie'], want: 'Take control of every old lamp in town', need: 'Acknowledge that he too is being used as a lamp',
    relations: [{ target: 'Shen Yan', type: 'Adversary' }],
    bio: 'Opened a silk shop on East Street half a year ago, lavish with cash and never extending credit. He always leaves half a sentence unsaid and loves to talk about "the rules". No one in town has seen his family, nor seen him put out his lamp at night.' }
]

export const DICT_EN = [
  { name: 'Qinglan Town', category: 'Location', tags: ['Water town', 'Lamps'], parent: '', relatedCharacters: ['Shen Yan', 'Lin Wanzhao'], aliases: ['Lan Town'],
    desc: 'An old town built along the Qinglan River, famous for lamp making and the Spring Lantern Festival. Every household hangs a lamp before its door — a custom said to descend from the old Ferry Pact.' },
  { name: 'Old Lamp Shop', category: 'Scene', tags: ['Lamp shop', 'Protagonist'], parent: 'Qinglan Town', relatedCharacters: ['Shen Yan', 'Ajin'], aliases: ['Shen Family Lamp Shop'],
    desc: 'A shop passed down three generations of the Shen family, with two bronze lamps always hanging beneath the eaves. An unpainted old workbench stands in the back room; no one knows what year it was added.' },
  { name: 'Lamp Registry', category: 'Term', tags: ['Old case', 'Register'], parent: '', relatedCharacters: ['Gu Changfeng'], aliases: ['Keeper\'s Register'],
    desc: 'The old ledger recording every lamp in town and every lamp keeper. After the prefectural treasury fire twenty years ago, one page was blotted out with ink, and the register itself vanished.' },
  { name: 'Ferry Pact', category: 'History', tags: ['Old custom', 'Pact'], parent: 'Qinglan Town', relatedCharacters: ['Lin Wanzhao', 'Shen Yan'], aliases: ['Shared-Lamp Pact'],
    desc: 'An old agreement by which two families kept watch over one lamp together: if one family\'s lamp went dark, the other had to find the people behind it. The text was split in half, each family holding one half; few in town now recall the whole.' },
  { name: 'Night-Lamp Craft', category: 'Technique', tags: ['Craft', 'Lamp'], parent: 'Old Lamp Shop', relatedCharacters: ['Shen Yan'], aliases: ['Night-Illuminating Method'],
    desc: 'The Shen family\'s traditional way of making lamps: a hollow base and a twin-strand wick. Outsiders take the hollow base for an oil-saving trick, but it was originally made to hold something.' }
]

export const EVENTS_EN = [
  { name: 'Letter on a Rainy Night', date: 'Jinghe Year 12 · Third Month, Day 7', order: 1, status: '已发生', location: 'Old Lamp Shop', involved: ['Shen Yan', 'Ajin'], tags: ['Opening', 'Bronze Lamp'],
    detail: 'An unnamed visitor returns a bronze lamp on a rainy night, half the character "Shen" carved into its base — the spark that sets the whole story in motion.' },
  { name: 'Treasury Fire', date: 'Winter, twenty years before Jinghe Year 12', order: 2, status: '已发生', location: 'Prefectural Treasury', involved: ['Gu Changfeng'], tags: ['Old case', 'Lamp Registry'],
    detail: 'The old case from twenty years ago. The file was hastily closed, one page of the Lamp Registry blotted out with ink, and Gu Changfeng privately kept a copied sheet.' },
  { name: 'Collapse of the West Bridge', date: 'Jinghe Year 12 · Fourth Month, Day 2', order: 3, status: '已发生', location: 'Qinglan Ferry', involved: ['Shen Yan', 'Xie Wujiu'], tags: ['Turning point'],
    detail: 'The West Bridge collapses at the third watch and the ferry shifts downstream. The break is too clean for floodwater; Xie Wujiu appears by the stage soon after.' },
  { name: 'Spring Lantern Festival', date: 'Jinghe Year 13 · First Month, Day 15', order: 4, status: '未开始', location: 'City God Stage', involved: ['Shen Yan', 'Lin Wanzhao', 'Xie Wujiu'], tags: ['Finale', 'Foreshadowing payoff'],
    detail: 'One unlit lamp is left at the center of the stage; on this night every party will finally say what went unsaid twenty years ago.' }
]

export const SCENES_EN = [
  { name: 'Qinglan Ferry', category: 'Natural landscape', timeOfDay: 'Night', environment: 'Stone steps, river mist, moored boats', atmosphere: 'Damp, quiet', relatedCharacters: ['Lin Wanzhao', 'Shen Yan'], relatedChapters: ['003-Chapter 3-The Pact at the Ferry', '001-Chapter 1-The Returning Boat'], map: '',
    desc: 'The old ferry at the east end of town, where the night mist lies thicker than elsewhere. A patrol lantern at the top of the stone steps never goes out.' },
  { name: 'Old Lamp Shop', category: 'Interior', timeOfDay: 'Dusk', environment: 'Bamboo-ribbed shades, old workbench, bronze lamps under the eaves', atmosphere: 'Warm and worn', relatedCharacters: ['Shen Yan', 'Ajin'], relatedChapters: ['001-Chapter 1-The Rainy Night Visitor', '002-Chapter 2-The Old Lamp and the Letter', '003-Chapter 3-Questioning the Blade by Lamplight'], map: '',
    desc: 'A shop passed down three generations of the Shen family. Of the two bronze lamps beneath the eaves, one is the original and one was returned on a rainy night.' },
  { name: 'City God Stage', category: 'Interior / Stage', timeOfDay: 'Night', environment: 'Stage, red lanterns, an empty lamp position', atmosphere: 'Festive, with a hollow at its heart', relatedCharacters: ['Xie Wujiu', 'Lin Wanzhao'], relatedChapters: ['001-Chapter 1-The Broken Bridge', '008-Chapter 8-Next Spring'], map: '',
    desc: 'The heart of the Spring Lantern Festival. One lamp at the center is deliberately left unlit, with a single character "Leave" written on red paper.' },
  { name: 'Gu Family Old House', category: 'Interior', timeOfDay: 'Afternoon', environment: 'Courtyard, rattan chair, stone table', atmosphere: 'Dusty, restrained', relatedCharacters: ['Gu Changfeng', 'Lin Wanzhao'], relatedChapters: ['002-Chapter 2-An Old Friend Named Shen'], map: '',
    desc: 'Uninhabited for years, yet its door hinges are regularly oiled. The old token opens this door.' }
]

export const ITEMS_EN = [
  { name: 'Bronze Lamp', category: 'Keepsake', owner: 'Shen Yan', appearance: 'Body darkened, base polished bright', ability: 'Hollow base with a hidden compartment', relatedCharacters: ['Shen Yan', 'Lin Wanzhao'],
    desc: 'The most important object in the story. The one returned on the rainy night has half the character "Shen" carved into its base.' },
  { name: 'Half Torn Letter', category: 'Keepsake', owner: 'Shen Yan', appearance: 'Only the latter half remains, signature washed away', ability: 'Bears the words "No need to light the lamp; the one who comes will come of themselves"', relatedCharacters: ['Shen Yan', 'Gu Changfeng'],
    desc: 'A half sheet that slipped out of the Bronze Lamp\'s hidden compartment, in the same hand as the annotations on the old case file.' },
  { name: 'Celadon Wick', category: 'Other', owner: 'Ajin', appearance: 'Twin-strand, greenish glaze', ability: 'An old-style wick used in Night-Lamp Craft', relatedCharacters: ['Ajin'],
    desc: 'A short length of wick Ajin carries with her; she says it "burns without dazzling the eyes".' }
]

export const MANUSCRIPTS_EN = [
  { name: '01-One-line premise', text: 'A bronze lamp returned to an old lamp shop leads a young lamp maker to a name struck from the register twenty years ago.' },
  { name: '02-One-paragraph synopsis', text: 'Shen Yan, lamp keeper of Qinglan Town, receives an old bronze lamp on a rainy night, half the character "Shen" carved into its base. Following the half torn letter hidden in its base, he discovers his father did not disappear but was erased from the Lamp Registry. Night watcher Lin Wanzhao holds the other half of the Ferry Pact, retired constable Gu Changfeng has kept a copied page of the old case file, and silk merchant Xie Wujiu means to take over all the old lamps before the Spring Lantern Festival. Beneath the unlit lamp at the center of the stage, they at last finish the sentence left unsaid twenty years ago.' },
  { name: '03-Character sketches', text: 'Shen Yan: a man of few words and steady hands, afraid that the lamp may burn while no one remembers why.\n\nLin Wanzhao: knows the footfalls of every alley in town, and likes to hide half the answer first.\n\nGu Changfeng: keeps his pipe unlit year after year, and has held one sheet of paper for twenty years.\n\nAjin: vanishes for a whole night on the first and fifteenth, returning with river mud on her cuffs.\n\nXie Wujiu: always leaves half a sentence unsaid, and loves to talk about "the rules".' }
]

/** English file names for the 6 built-in sample images (Chinese name -> English name). */
export const IMAGE_NAMES_EN: Record<string, string> = {
  沈砚: 'Shen Yan',
  林晚照: 'Lin Wanzhao',
  谢无咎: 'Xie Wujiu',
  铜灯: 'Bronze Lamp',
  旧灯铺: 'Old Lamp Shop',
  青岚渡口: 'Qinglan Ferry'
}
