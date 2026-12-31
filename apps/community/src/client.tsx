import {hydrate} from '@solidjs/web'
import '@primer/primitives/dist/css/primitives.css'
import '@primer/primitives/dist/css/functional/themes/light.css'
import '@primer/primitives/dist/css/functional/themes/dark.css'
import 'github-markdown-css/github-markdown.css'
import './style.css'
import {App, type Boot} from './App'

// Some CSS module references are folded to class strings at compile time.
import.meta.glob(['./*.module.css', './controls/*.module.css'], {eager: true})

const node = document.getElementById('community')!
const boot = JSON.parse(node.textContent!) as Boot
node.remove()
if (boot.page.view === 'article') {
  boot.page.props.data.body.html = document.querySelector('article .markdown-body')!.innerHTML
}
hydrate(() => <App boot={boot} url={location.href} />, document.getElementById('app')!)
