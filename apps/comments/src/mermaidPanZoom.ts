const SVG_NS = 'http://www.w3.org/2000/svg'

const MIN_SCALE = 0.5
const MAX_SCALE = 5
const ZOOM_FACTOR = 4 / 3
const PAN_STEP = 60

interface ControlSpec {
  action: 'pan-up' | 'zoom-in' | 'pan-left' | 'reset' | 'pan-right' | 'pan-down' | 'zoom-out'
  label: string
  paths: readonly string[]
}

// Ordered to match GitHub's 3x3 floating control layout:
//   [   ] [ ^ ] [ 🔍+ ]
//   [ < ] [ ↻ ] [  >  ]
//   [   ] [ v ] [ 🔍- ]
const CONTROLS: readonly ControlSpec[] = [
  {
    action: 'pan-up',
    label: 'Pan up',
    paths: [
      'M3.22 10.53a.749.749 0 0 1 0-1.06l4.25-4.25a.749.749 0 0 1 1.06 0l4.25 4.25a.749.749 0 1 1-1.06 1.06L8 6.811 4.28 10.53a.749.749 0 0 1-1.06 0Z',
    ],
  },
  {
    action: 'zoom-in',
    label: 'Zoom in',
    paths: [
      'M3.75 7.5a.75.75 0 0 1 .75-.75h2.25V4.5a.75.75 0 0 1 1.5 0v2.25h2.25a.75.75 0 0 1 0 1.5H8.25v2.25a.75.75 0 0 1-1.5 0V8.25H4.5a.75.75 0 0 1-.75-.75Z',
      'M7.5 0a7.5 7.5 0 0 1 5.807 12.247l2.473 2.473a.749.749 0 1 1-1.06 1.06l-2.473-2.473A7.5 7.5 0 1 1 7.5 0Zm-6 7.5a6 6 0 1 0 12 0 6 6 0 0 0-12 0Z',
    ],
  },
  {
    action: 'pan-left',
    label: 'Pan left',
    paths: [
      'M9.78 12.78a.75.75 0 0 1-1.06 0L4.47 8.53a.75.75 0 0 1 0-1.06l4.25-4.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042L6.06 8l3.72 3.72a.75.75 0 0 1 0 1.06Z',
    ],
  },
  {
    action: 'reset',
    label: 'Reset zoom',
    paths: [
      'M1.705 8.005a.75.75 0 0 1 .834.656 5.5 5.5 0 0 0 9.592 2.97l-1.204-1.204a.25.25 0 0 1 .177-.427h3.646a.25.25 0 0 1 .25.25v3.646a.25.25 0 0 1-.427.177l-1.38-1.38A7.002 7.002 0 0 1 1.05 8.84a.75.75 0 0 1 .656-.834ZM8 2.5a5.487 5.487 0 0 0-4.131 1.869l1.204 1.204A.25.25 0 0 1 4.896 6H1.25A.25.25 0 0 1 1 5.75V2.104a.25.25 0 0 1 .427-.177l1.38 1.38A7.002 7.002 0 0 1 14.95 7.16a.75.75 0 0 1-1.49.178A5.5 5.5 0 0 0 8 2.5Z',
    ],
  },
  {
    action: 'pan-right',
    label: 'Pan right',
    paths: [
      'M6.22 3.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L9.94 8 6.22 4.28a.75.75 0 0 1 0-1.06Z',
    ],
  },
  {
    action: 'pan-down',
    label: 'Pan down',
    paths: [
      'M12.78 5.22a.749.749 0 0 1 0 1.06l-4.25 4.25a.749.749 0 0 1-1.06 0L3.22 6.28a.749.749 0 1 1 1.06-1.06L8 8.939l3.72-3.719a.749.749 0 0 1 1.06 0Z',
    ],
  },
  {
    action: 'zoom-out',
    label: 'Zoom out',
    paths: [
      'M4.5 6.75h6a.75.75 0 0 1 0 1.5h-6a.75.75 0 0 1 0-1.5Z',
      'M0 7.5a7.5 7.5 0 1 1 13.307 4.747l2.473 2.473a.749.749 0 1 1-1.06 1.06l-2.473-2.473A7.5 7.5 0 0 1 0 7.5Zm7.5-6a6 6 0 1 0 0 12 6 6 0 0 0 0-12Z',
    ],
  },
]

function createControlButton(spec: ControlSpec): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'mermaid-diagram-btn'
  button.setAttribute('data-mermaid-action', spec.action)
  button.setAttribute('aria-label', spec.label)

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('width', '16')
  svg.setAttribute('height', '16')
  svg.setAttribute('fill', 'currentColor')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of spec.paths) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  button.append(svg)
  return button
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

export function attachMermaidPanZoom(figure: HTMLElement, signal?: AbortSignal): void {
  if (figure.dataset.mermaidInteractive === 'true') return
  figure.dataset.mermaidInteractive = 'true'

  const stage = document.createElement('div')
  stage.className = 'mermaid-diagram-stage'
  stage.dataset.dragging = 'false'
  while (figure.firstChild) {
    stage.append(figure.firstChild)
  }

  const viewport = document.createElement('div')
  viewport.className = 'mermaid-diagram-viewport'
  viewport.append(stage)

  const controls = document.createElement('div')
  controls.className = 'mermaid-diagram-controls'
  controls.setAttribute('role', 'group')
  controls.setAttribute('aria-label', 'Diagram controls')

  const buttons = new Map<ControlSpec['action'], HTMLButtonElement>()
  for (const spec of CONTROLS) {
    const btn = createControlButton(spec)
    buttons.set(spec.action, btn)
    controls.append(btn)
  }

  figure.append(viewport, controls)

  let scale = 1
  let tx = 0
  let ty = 0
  let activePointerId: number | null = null
  let dragStartX = 0
  let dragStartY = 0
  let originX = 0
  let originY = 0

  const apply = (animate: boolean) => {
    const isDefault = Math.abs(scale - 1) < 0.001 && Math.abs(tx) < 0.5 && Math.abs(ty) < 0.5
    stage.dataset.dragging = animate ? 'false' : 'true'
    stage.style.transform = isDefault ? '' : `translate(${tx}px, ${ty}px) scale(${scale})`
    figure.dataset.mermaidZoom = String(Number(scale.toFixed(2)))
    figure.dataset.mermaidPan = `${Math.round(tx)},${Math.round(ty)}`
    viewport.dataset.zoomed = scale > 1 ? 'true' : 'false'

    const resetBtn = buttons.get('reset')
    if (resetBtn) resetBtn.disabled = isDefault
    const zoomInBtn = buttons.get('zoom-in')
    if (zoomInBtn) zoomInBtn.disabled = scale >= MAX_SCALE - 0.001
    const zoomOutBtn = buttons.get('zoom-out')
    if (zoomOutBtn) zoomOutBtn.disabled = scale <= MIN_SCALE + 0.001
  }

  apply(false)

  const listenerOpts = signal ? {signal} : undefined

  buttons.get('zoom-in')?.addEventListener(
    'click',
    () => {
      scale = clamp(scale * ZOOM_FACTOR, MIN_SCALE, MAX_SCALE)
      apply(true)
    },
    listenerOpts,
  )
  buttons.get('zoom-out')?.addEventListener(
    'click',
    () => {
      scale = clamp(scale / ZOOM_FACTOR, MIN_SCALE, MAX_SCALE)
      apply(true)
    },
    listenerOpts,
  )
  buttons.get('reset')?.addEventListener(
    'click',
    () => {
      scale = 1
      tx = 0
      ty = 0
      apply(true)
    },
    listenerOpts,
  )
  buttons.get('pan-up')?.addEventListener(
    'click',
    () => {
      ty += PAN_STEP
      apply(true)
    },
    listenerOpts,
  )
  buttons.get('pan-down')?.addEventListener(
    'click',
    () => {
      ty -= PAN_STEP
      apply(true)
    },
    listenerOpts,
  )
  buttons.get('pan-left')?.addEventListener(
    'click',
    () => {
      tx += PAN_STEP
      apply(true)
    },
    listenerOpts,
  )
  buttons.get('pan-right')?.addEventListener(
    'click',
    () => {
      tx -= PAN_STEP
      apply(true)
    },
    listenerOpts,
  )

  viewport.addEventListener(
    'pointerdown',
    event => {
      if (event.pointerType === 'mouse' && event.button !== 0) return
      if (event.pointerType !== 'mouse' && scale <= 1) return
      activePointerId = event.pointerId
      dragStartX = event.clientX
      dragStartY = event.clientY
      originX = tx
      originY = ty
      viewport.dataset.grabbing = 'true'
      try {
        viewport.setPointerCapture(event.pointerId)
      } catch {
        // Ignore capture failure on synthetic events
      }
    },
    listenerOpts,
  )

  viewport.addEventListener(
    'pointermove',
    event => {
      if (activePointerId !== event.pointerId) return
      tx = originX + (event.clientX - dragStartX)
      ty = originY + (event.clientY - dragStartY)
      apply(false)
    },
    listenerOpts,
  )

  const endDrag = (event: PointerEvent) => {
    if (activePointerId !== event.pointerId) return
    activePointerId = null
    viewport.dataset.grabbing = 'false'
    try {
      if (viewport.hasPointerCapture(event.pointerId)) {
        viewport.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Ignore release failure
    }
  }

  viewport.addEventListener('pointerup', endDrag, listenerOpts)
  viewport.addEventListener('pointercancel', endDrag, listenerOpts)

  viewport.addEventListener(
    'wheel',
    event => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15
      scale = clamp(scale * factor, MIN_SCALE, MAX_SCALE)
      apply(false)
    },
    {passive: false, ...(signal ? {signal} : {})},
  )

  viewport.addEventListener(
    'dblclick',
    () => {
      const isDefault = Math.abs(scale - 1) < 0.001 && Math.abs(tx) < 0.5 && Math.abs(ty) < 0.5
      if (isDefault) {
        scale = clamp(scale * ZOOM_FACTOR, MIN_SCALE, MAX_SCALE)
      } else {
        scale = 1
        tx = 0
        ty = 0
      }
      apply(true)
    },
    listenerOpts,
  )

  if (signal) {
    signal.addEventListener(
      'abort',
      () => {
        if (!figure.isConnected) return
        while (stage.firstChild) {
          figure.append(stage.firstChild)
        }
        controls.remove()
        viewport.remove()
        delete figure.dataset.mermaidInteractive
        delete figure.dataset.mermaidZoom
        delete figure.dataset.mermaidPan
      },
      {once: true},
    )
  }
}
