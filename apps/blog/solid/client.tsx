import {hydrate} from '@solidjs/web'
import '../app/globals.css'
import {App} from './App'
import {markdown, type Boot} from './data'

// CSS module class names can be inlined by the Solid compiler. Keep the
// styles in one render-blocking stylesheet across every navigation.
import.meta.glob(['./*.module.css', '../src/components/*.module.css'], {eager: true})

const data = document.getElementById('publication')!
const boot = JSON.parse(data.textContent!) as Boot
data.remove()
const body = markdown(boot.initial.content)
if (body) body.html = document.querySelector('#main-content .markdown-body')?.innerHTML ?? ''
hydrate(() => <App {...boot} />, document.getElementById('app')!)
