/** English edition of the sample system-data content and miscellaneous generated copy. */

export const OUTLINE_NOTES_EN: { name: string; lines: string[] }[] = [
  {
    name: 'Qinglan Chronicles - Volume 1 Thread',
    lines: [
      '- Qinglan Chronicles, Volume 1: Qinglan Awakens ^o-a1000001',
      '  - The Rainy Night Visitor → [[001-Chapter 1-The Rainy Night Visitor]] ^o-a1000002',
      '    - A stranger returns the Bronze Lamp; a shadow appears on the wall ^o-a1000003',
      '    - Gu Changfeng explains the Night-Illuminating Lamp ^o-a1000004',
      '  - The Old Lamp and the Letter → [[002-Chapter 2-The Old Lamp and the Letter]] ^o-a1000005',
      '    - Half the character "Shen" on the lamp base ^o-a1000006',
      '    - The scroll matches the handwriting in the old ledger ^o-a1000007',
      '  - The Pact at the Ferry → [[003-Chapter 3-The Pact at the Ferry]] ^o-a1000008',
      '    - Lin Wanzhao recognizes her father\'s lamp ^o-a1000009',
      '    - You trace the lamp, I\'ll trace the people ^o-a100000a'
    ]
  },
  {
    name: 'Qinglan Chronicles - Foreshadowing Draft',
    lines: [
      '- Qinglan Chronicles: Foreshadowing Draft ^o-b1000001',
      '  - Why was the Bronze Lamp returned after twenty years ^o-b1000002',
      '  - The truth of the Shen family slaughter ^o-b1000003',
      '    - How much of Gu Changfeng\'s account can be trusted ^o-b1000004',
      '  - The supernatural power of the Night-Illuminating Lamp ^o-b1000005'
    ]
  }
]

export const SNOWFLAKE_HEADER_EN = '# Snowflake Writing\n\n> Node structure is maintained by the plugin; manuscript prose lives in the Markdown notes in the same folder.\n\n'
export const TIMELINE_HEADER_EN = '# Timeline\n\n> Data is maintained in the Timeline view; this sample is from the fictional work Qinglan Chronicles.\n\n'
export const FORESHADOW_HEADER_EN = '# Foreshadowing\n\n> Data is maintained in the Foreshadowing view; status pending = unresolved, resolved = paid off.\n\n'
export const CHAR_STATE_HEADER_EN = '# Character State Timeline\n\n> Data is maintained in the Character State Timeline view.\n\n'
export const TODO_HEADER_EN = '# Today\'s Todo\n\n'
export const INSPIRATION_HEADER_EN = '# Quick Inspiration\n\n'
export const BEAT_HEADER_EN = '# Story Beats\n\n> Based on Blake Snyder\'s Beat Sheet; each beat is linked to a specific chapter.\n\n'
export const SNIPPET_CONTENT_EN =
  '# Snippet Completions\n\nSelect text in the prose and right-click → "Add to snippets" to collect phrases here.\nType the first two characters while writing and matching snippets appear as suggestions.\n\n## Phrases\n\n'
export const STATS_HEADER_EN =
  '# Writing Statistics\n\n> Cumulative daily word counts recorded automatically when chapters are saved; sample data for demonstrating the heatmap and today overview.\n\n'

export const TIMELINE_EN = [
  { id: 'tl-main', title: 'Main plot · The Old Qinglan Case', nodes: [
    { id: 'tl-m1', title: 'Treasury fire', desc: 'Twenty years ago, one page of the Lamp Registry was blotted out with ink and the case was hastily closed.' },
    { id: 'tl-m2', title: 'Lamp returned on a rainy night', desc: 'A Bronze Lamp is returned to the Old Lamp Shop, half the character "Shen" carved into its base.' },
    { id: 'tl-m3', title: 'The torn letter surfaces', desc: 'A half sheet from the lamp\'s hidden compartment, in the same hand as the case annotations.' },
    { id: 'tl-m4', title: 'The Gu Family Old House', desc: 'Gu Changfeng admits the letter writer was surnamed Shen and hands over his copied page.' }
  ] },
  { id: 'tl-side', title: 'Subplot · Life at the lamp shop', nodes: [
    { id: 'tl-s1', title: 'Ajin joins the shop', desc: 'Sent to learn the craft three years ago; never speaks of her family.' },
    { id: 'tl-s2', title: 'Collapse of the West Bridge', desc: 'The ferry shifts downstream; Ajin does not return all night.' },
    { id: 'tl-s3', title: 'The returning boat', desc: 'Ajin brings back a torn page of the Lamp Registry and says her father was listed too.' }
  ] }
]

export const FORESHADOW_EN = [
  { content: 'Half a character carved upside down on the lamp base', note: 'Matches the name of Shen Yan\'s father' },
  { content: 'The signature at the end blurred into a pale smear of ink', note: 'Gu Changfeng identifies the hand in Chapter 5' },
  { content: 'A corner of green silk', note: 'Xie Wujiu brings matching green silk to the stage' },
  { content: 'The apprentice\'s apron folded neatly, yet she never came home', note: 'The returning boat explains where she went' },
  { content: 'An empty lamp position at the center of the stage, marked "Leave" on red paper', note: 'Paid off at the Spring Lantern Festival finale' }
]

export const CHAR_STATE_EN = [
  { id: 'cs-1', character: 'Shen Yan', chapter: 'Volume 1 · Chapter 1', chapterOrder: 1, type: '心理', value: 'Keeping to the shop, unwilling to ask too much', note: 'Begins to waver after the rainy night', createdAt: 0 },
  { id: 'cs-2', character: 'Shen Yan', chapter: 'Volume 1 · Chapter 3', chapterOrder: 2, type: '关系', value: 'Agrees on a division of labor with Lin Wanzhao', note: 'You trace the lamp, I\'ll trace the people', createdAt: 0 },
  { id: 'cs-3', character: 'Lin Wanzhao', chapter: 'Volume 1 · Chapter 3', chapterOrder: 1, type: '物品', value: 'The old token she carries', note: 'Opens the door of the Gu Family Old House', createdAt: 0 },
  { id: 'cs-4', character: 'Gu Changfeng', chapter: 'Volume 2 · Chapter 5', chapterOrder: 1, type: '心理', value: 'At last surrenders the copied page', note: 'Held it for twenty years', createdAt: 0 },
  { id: 'cs-5', character: 'Ajin', chapter: 'Volume 3 · Chapter 7', chapterOrder: 1, type: '位置', value: 'Downstream paper mill → returning boat', note: 'Brings back a torn page of the Lamp Registry', createdAt: 0 },
  { id: 'cs-6', character: 'Xie Wujiu', chapter: 'Volume 2 · Chapter 6', chapterOrder: 1, type: '关系', value: 'Confronts Shen Yan directly', note: 'Leaves the words "See you at the festival"', createdAt: 0 }
]

export const TODOS_EN = [
  { id: 'todo-demo-1', text: 'Finish "An Old Friend Named Shen", around 900 words', done: false, hoursAgo: 1 },
  { id: 'todo-demo-2', text: 'Check the description of the tear between Gu Changfeng\'s copied page and the torn corner', done: true, hoursAgo: 2, doneHoursAgo: 0.5 },
  { id: 'todo-demo-3', text: 'Add a resolution plan for "the unlit lamp at the Spring Lantern Festival"', done: false, hoursAgo: 0.5 },
  { id: 'todo-demo-4', text: 'Export Volume 1 and check chapter headings and first-line indentation', done: false, hoursAgo: 0.1 }
]

export const INSPIRATIONS_EN = [
  { id: 'ins-demo-1', content: 'The hollow lamp base isn\'t about saving oil — it was made to hold something. This can run through the entire book.', tags: ['Setting'], daysAgo: 12, pinned: true },
  { id: 'ins-demo-2', content: 'Have the antagonist repeat "No need to light the lamp; the one who comes will come of themselves" — stronger than only letting the protagonist read it.', tags: ['Dialogue'], daysAgo: 8, pinned: false },
  { id: 'ins-demo-3', content: 'Ajin vanishes on the first and fifteenth with river mud on her cuffs: matches the paper mill\'s monthly soaking days.', tags: ['Foreshadowing'], daysAgo: 5, pinned: false },
  { id: 'ins-demo-4', content: 'Whoever finally lights the unlit lamp at the center of the festival stage is the answer to the whole book.', tags: ['Finale'], daysAgo: 2, pinned: true }
]

export const BEATS_EN: [string, string, string, number][] = [
  ['opening', 'Opening Image', 'Dusk at the Old Lamp Shop: two bronze lamps and a quiet young lamp maker.', 0],
  ['theme', 'Theme Stated', 'Gu Changfeng: "Whether the lamp burns is not the point; the pity is that no one remembers why it should."', 4],
  ['setup', 'Set-up', 'A quiet shop, a silent apprentice, and a Ferry Pact that survives only as half a sentence in an old man\'s mouth.', 1],
  ['catalyst', 'Catalyst', 'A rainy-night visitor returns the Bronze Lamp, half the character "Shen" carved into its base.', 0],
  ['debate', 'Debate', 'To investigate or not: Shen Yan fears losing the shop as well.', 1],
  ['break-into-2', 'Break into Two', 'The Pact at the Ferry: "You trace the lamp, and I\'ll trace the people."', 2],
  ['b-story', 'B Story', 'The old connection between Lin Wanzhao and Gu Changfeng mirrors the theme of finishing another person\'s sentence.', 4],
  ['fun-games', 'Fun and Games', 'Taking the lamp apart, testing paper, matching torn edges — the two begin to work side by side.', 1],
  ['midpoint', 'Midpoint', 'The Gu Family Old House: the letter writer was surnamed Shen; the father was erased, not missing.', 4],
  ['bad-guys', 'Bad Guys Close In', 'The West Bridge collapses, Xie Wujiu calls at night, and whatever lay in the hidden compartment is already gone.', 3],
  ['all-is-lost', 'All Is Lost', 'The lamp is demanded, Ajin vanishes, and the copied page is the only evidence left.', 5],
  ['dark-night', 'Dark Night of the Soul', 'Shen Yan keeps watch alone over the unlit wick and admits he never dared to ask.', 6],
  ['break-into-3', 'Break into Three', 'The Returning Boat: Ajin brings the torn page and everyone pools the clues.', 6],
  ['finale', 'Finale', 'The Spring Lantern Festival: someone at last comes to light the unlit lamp at the center of the stage.', 7]
]

export const SNIPPETS_EN = [
  'The rain began at dusk',
  'The wick burned until daybreak',
  'As though someone were knocking from far away',
  'The fog pressed the voices low',
  'Always leaving half a sentence unsaid',
  'The lamp won\'t run away',
  'The wind came off the river',
  'Finish what you started saying'
]

export const MAP_TEXT_EN = {
  name: 'Qinglan Town',
  title: 'Qinglan Town',
  lampLabel: 'Old Lamp Shop',
  dockLabel: 'Qinglan Ferry',
  anchors: 'Qinglan Town ^mazi-town-title\n\nOld Lamp Shop ^mazi-lamp-label\n\nQinglan Ferry ^mazi-dock-label\n\n'
}

export const EXPORT_CHAPTER_LABEL_EN = 'Chapter '
export const TRASH_CHAPTER_NAME_EN = '009-Chapter 9-The Deleted Opening'
export const TRASH_CHAPTER_BODY_EN =
  '# The Deleted Opening\n\n　　The earliest version opened at the Spring Lantern Festival before being rewritten to begin on a rainy night. This draft is kept in the recycle bin to demonstrate the "Open chapter recycle bin" restore feature.\n'
export const SNAPSHOT_EARLY_EN = '# The Rainy Night Visitor\n\n　　The rain began at dusk. Shen Yan hung the last lamp, and someone outside furled an umbrella.\n'
export const SNAPSHOT_LATER_EN = '　　The visitor set the cloth bundle on the counter and said: "This lamp should be returned."\n'
