export interface ExampleChapter {
  file: string
  title: string
  pov: string
  characters: string[]
  scenes: string[]
  items: string[]
  status: string
  summary: string
  plot: string[]
  foreshadow: string[]
  paras: string[]
}

export interface ExampleVolume {
  name: string
  chapters: ExampleChapter[]
}
