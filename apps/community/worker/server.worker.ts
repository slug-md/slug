import type {PageContext} from './render'

// tsconfig.worker.json resolves ./server here so checking HTTP dispatch
// doesn't pull the DOM into the Worker. The app checks server.tsx against
// this same signature together with the Solid components it renders.
export declare function renderPage(ctx: PageContext, nonce: string, request: Request): Promise<Response>
