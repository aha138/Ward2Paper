import { writeFile, mkdir } from 'node:fs/promises'
import { demoCard } from '../src/example.js'
import { html, markdown } from '../src/card.js'
const card = demoCard()
await mkdir('examples', {recursive:true})
await Promise.all([
  writeFile('examples/Ward2Paper.html', html(card)),
  writeFile('examples/rounds.md', markdown(card))
])
