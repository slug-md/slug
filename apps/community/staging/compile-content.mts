// Run from the workspace root with pnpm exec tsx apps/community/staging/compile-content.mts.
// Use Slug's real Markdown pipeline offline, outside the Worker and timed imports.
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {format, resolveConfig} from 'prettier'
import {compileMarkdownDocument} from '../../blog/src/build/markdown'
import {LazyMermaidRenderer} from '../../blog/src/build/mermaid'
import {createMarkdownVFile} from '../../blog/src/build/vfile'

const short = `
I found the same bridge in four folders on my phone. One copy had a street name, another had the date, and the one with the best light was called \`final-2.jpg\`. On the next walk I took a notebook along and wrote down what I wanted to remember before taking a picture.

## Start with a question

The towpath bends away from the river just before the crossing. In winter the gap between two buildings frames the far bank. In summer a chestnut tree fills almost the entire frame. Would I recognize the spot from a single photograph taken six months earlier?

I chose three stops along the water and gave each one a short name. A *stop* means somewhere I could stand again without having to guess which side of a fence I had been on. The first few pages of the notebook follow a simple pattern.

- Pick a landmark that stays visible when the leaves come out.
- Record the direction of the light and the time of day.
- Leave room for one sentence about the route back.

> A small detail can carry a surprising amount of information. The sound of a delivery van on loose paving told me exactly where I had stopped.

## Read the page on the way home

At the station I opened the [walking map](https://www.openstreetmap.org/) and tried to trace the route from memory. The names I had written in the margin made more sense than the coordinates in the camera roll. I added a cross street to the second stop and drew a box around the turn I had missed.

By the end of the ride I had a rough sketch of the walk and a list of pictures worth keeping. The last entry was a question about the red marks painted on the stone below the handrail. That gave me a reason to take the same route again.`

const medium = `
## Turn a notebook into a small index

Back at my desk I copied the useful parts of each entry into a text file. The date comes first so a directory listing puts the walks in order. A short line under the title describes the weather. I can find a particular visit by searching for a word like **fog** or **frost** even when I have forgotten the month.

The first version included a field for every camera setting. I gave that up after two outings. The camera already kept the exposure data, and copying it made the entries take too long to finish. I kept a much smaller table so I could fill it in over breakfast.

| Stop | Minutes on foot | Feature to find |
| --- | ---: | --- |
| Weir | 12 | Rail beside the steps |
| Bridge | 9 | Red line on the wall |
| Basin | 17 | Last mooring on the bend |

The column in the middle is the time from the previous stop. I use it to decide how much of the walk will fit before the next train. There is usually enough time for two stops, though a long conversation at the market can change the arithmetic.

### A small helper for planning

I already had a little script for making a contact sheet. I added a function to show which stops fall inside a given window. The order matters because the path follows the water. Skipping the first stop saves the time spent there, but I still have to cover the distance to the second.

~~~ts
function reachable(legs: number[], minutes: number) {
  let elapsed = 0
  return legs.map(duration => {
    elapsed += duration
    return elapsed <= minutes
  })
}
~~~

A forty minute window covers the whole route if I keep walking. A thirty minute window ends at the bridge. To make space for photographs I subtract ten minutes from the time available before running the calculation. On a busy morning that margin sometimes goes entirely to waiting for a crossing.

The useful part of the script turned out to be the little summary it printed next to the contact sheet. I could see the order of the photographs without opening each file. A blank row reminded me to look for a note explaining why I had skipped a view.

I printed the first sheet on ordinary paper and marked two frames with a pencil. They showed almost the same composition in different weather. The shadows made it possible to trace the edge of an old repair in the stone. In the notebook that repair appeared only once, as a line about a change in the colour of the wall.

That evening I went back to the folder with the four versions of the bridge. I could now put each one in its proper place in the sequence. The extra copies stayed in the archive, and the index pointed to the frame that best answered the question I had written down at the start.`

const long = `
## Compare a whole season of walks

For the next few months I carried the same notebook on Saturday mornings. Some weeks the light was flat enough to make the photographs look almost identical. Other weeks the river came up over the lowest step and left a dark band on the stone. A pair of orange barriers appeared at the bend in February and stayed until the first weekend in April.

The dates on the contact sheets gave me a way to follow those changes. I laid the prints out on the floor, lined up the photographs of the weir, and moved the bright ones to one side. The duller frames were easier to compare. With the glare off the water I could count the visible steps and see which sections of the bank were under repair.

### Keep the original observation

My first instinct was to correct the old entries as soon as I worked out what a mark meant. That made the notebook confusing. A sentence in January suddenly depended on something I had learned in March. I started putting later observations underneath the original text, each with its own date and a link to the next visit.

The red marks at the bridge were a good test. In the first photograph they looked like a single line. In the second I could see a narrow square at one end. By the third visit someone had drawn a second shape next to the first. I still had no explanation, but I could now describe the sequence without guessing.

A neighbour who had worked on the towpath suggested taking a wider picture to include the nearest drain. I tried it the following week. The wider view also caught a length of new paving and a strip of chalk along the kerb. Those details mattered much more to the story than the sharp close view I had taken on the first day.

### Build a sequence someone else can follow

When a friend asked for a copy of the walk, I tried giving her the table and the three photographs. She found the first stop easily. At the bridge she came up on the opposite bank and spent several minutes looking for a wall that was directly below her feet. I had left out the path down from street level.

We went back together and wrote a short set of directions. Each instruction begins at a place you can see from the previous one. On the way home we checked the directions in reverse and found another missing turn beside the market.

1. Leave the station by the clock and cross toward the covered stalls.
2. Follow the painted rail down to the water and turn toward the weir.
3. Stay on the lower path under the bridge until the steps come into view.
4. Take the second set of steps if you want to finish at the basin.

I added a sketch of the two sets of steps to the page. The drawing took less than a minute and solved a problem that several paragraphs had failed to explain. That was the point when I began keeping a pencil tucked into the spine of the notebook.

## What survives the trip home

At the end of the season I went through the folder again. I kept the original files in a dated archive and exported a smaller set for the web. A caption under each picture names the stop and records the direction of view. On a narrow screen the caption stays close enough to the picture that the reader can see both at once.

I also wrote a plain text copy of the directions. A friend printed it and folded it into the back of a paperback. Another saved the page on a phone before leaving home. They both came back with photographs of a blue door I had walked past a dozen times without noticing. It now has a page of its own.

### Notes for the next visit

The first page of the new notebook holds a list of questions. How far along the bank can I see the clock from the station? Where does the towpath disappear behind the market buildings? Which views change when the river is high? I left a wide margin beside each question for a date and a page number.

I took the first contact sheet out again last Sunday. A corner was bent and one of the pencil marks had almost worn away. I could still trace the route from the photographs. More surprisingly, I could remember which way the wind had been blowing and why I had crossed the bridge twice.

That is what I hope to keep from these walks. A folder of pictures tells me where I stood. A few sentences written on the train bring back the decisions I made along the way. Together they give me a useful starting point when I open the notebook again on a wet morning and try to decide how far to walk.`

const templates = [
  ['A notebook for the towpath', short],
  ['Planning a photo walk from a handful of notes', short + '\n' + medium],
  ['A season on the river in photographs', short + '\n' + medium + '\n' + long],
]
const mermaidRenderer = new LazyMermaidRenderer()
const articles = []
for (const [name, source] of templates) {
  const file = createMarkdownVFile('walk.md', '# ' + name + ' · Walk 00000\n' + source)
  let words = 0
  const {title, description, readingTime, html, toc, diagnostics} = await compileMarkdownDocument(file, {
    stem: 'walk',
    contentDirReal: import.meta.dirname,
    encodedBasePath: '',
    mermaidRenderer,
    insertMissingH1: false,
    captureText: text => {
      words = text.trim().split(/\s+/).length
    },
  })
  assert.deepEqual(diagnostics, [])
  console.log(title, words, readingTime, Buffer.byteLength(html))
  articles.push({title, description, readingTime, words, toc, html})
}
// The three essays share the same first sections. Store each prefix once.
const sections = articles.map(a => a.html.slice(a.html.indexOf('</h1>') + 5))
const parts = sections.map((section, i) => {
  const head = sections[i - 1] ?? ''
  assert(section.startsWith(head))
  return section.slice(head.length)
})
const icon = /<svg .*?<\/svg>/.exec(articles[0].html)![0]
const templatesJs = articles.map(article => {
  const heading = article.html.slice(0, article.html.indexOf('</h1>') + 5)
  return {...article, html: heading.replaceAll(icon, '@@icon@@')}
})
const code = `// Generated offline by compile-content.mts. Only rendered HTML reaches the Worker.
import type {CommunityBody} from '@slug/contract'

const icon = ${JSON.stringify(icon)}
const sections = ${JSON.stringify(parts.map(part => part.replaceAll(icon, '@@icon@@')))}
const templates: {title:string,description:string,readingTime:number,words:number,toc:CommunityBody['toc'],html:string}[] = ${JSON.stringify(templatesJs)}
for(const [i,template] of templates.entries()) {
  template.html = (template.html + sections.slice(0,i+1).join('')).replaceAll('@@icon@@',icon)
}

// Two short notes, two medium posts and a long essay in each group of five.
export function content(i:number) {
  const item = templates[[0,1,2,0,1][i%5]]
  const number=String(i+1).padStart(5,'0')
  return {...item,title:item.title.replace('00000',number),html:item.html.replaceAll('00000',number)}
}
`
const filepath = fileURLToPath(new URL('./content.ts', import.meta.url))
writeFileSync(filepath, await format(code, {...(await resolveConfig(filepath)), filepath}))
