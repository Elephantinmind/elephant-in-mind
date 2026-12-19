// Elephant in Mind: one Worker serving the static site and the assessment APIs.
// Each assessment gets its own folder under src/ and its own /api/<name>/ prefix.
import { handleDisc, json } from './disc/api.js';
import { handleEidi } from './eidi/api.js';
import { handlePcni } from './pcni/api.js';
import { handleCami } from './cami/api.js';
import { handleCtpsi } from './ctpsi/api.js';
import { handlePtmi } from './ptmi/api.js';
import { handleScpi } from './scpi/api.js';
import { handleTrials } from './trials/api.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/disc/')) return await handleDisc(request, env, url);
      if (url.pathname.startsWith('/api/eidi/')) return await handleEidi(request, env, url);
      if (url.pathname.startsWith('/api/pcni/')) return await handlePcni(request, env, url);
      if (url.pathname.startsWith('/api/cami/')) return await handleCami(request, env, url);
      if (url.pathname.startsWith('/api/ctpsi/')) return await handleCtpsi(request, env, url);
      if (url.pathname.startsWith('/api/ptmi/')) return await handlePtmi(request, env, url);
      if (url.pathname.startsWith('/api/scpi/')) return await handleScpi(request, env, url);
      if (url.pathname.startsWith('/api/trials/')) return await handleTrials(request, env, url);
      if (url.pathname.startsWith('/api/')) return json({ error: 'not_found', message: 'No such endpoint.' }, 404);
      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error('unhandled error', err && err.stack);
      return json({ error: 'server_error', message: 'Something went wrong. Please try again.' }, 500);
    }
  },
};
