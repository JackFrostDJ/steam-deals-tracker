// GET   /api/settings                          → shared settings
// PATCH /api/settings {controllerAvailable}    → change them (affects both of you)
import { route, send, readBody } from './_lib/http.js';
import { getSettings, updateSettings } from './_lib/settings.js';

export default route(async (req, res) => {
  if (req.method === 'GET') return send(res, 200, { settings: await getSettings() });
  if (req.method === 'PATCH') {
    const { controllerAvailable } = await readBody(req);
    if (typeof controllerAvailable !== 'boolean') return send(res, 400, { error: 'Send controllerAvailable: true/false' });
    return send(res, 200, { settings: await updateSettings({ controllerAvailable }) });
  }
  send(res, 405, { error: 'Method not allowed' });
});
