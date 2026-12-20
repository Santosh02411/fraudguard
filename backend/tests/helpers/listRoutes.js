/** Enumerates every route registered on the Express app (walks nested routers) as { method, path }. */
function listRoutes(app) {
  const out = [];
  const walk = (stack, prefix) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const m of Object.keys(layer.route.methods)) out.push({ method: m.toUpperCase(), path: prefix + layer.route.path });
      } else if (layer.name === 'router' && layer.handle.stack) {
        const mount = layer.regexp.source
          .replace('^\\', '').replace('\\/?(?=\\/|$)', '').replace(/\\\//g, '/').replace(/\(\?:\(\[\^\/\]\+\?\)\)/g, ':param');
        walk(layer.handle.stack, prefix + (mount === '(?:/(?=$))?' ? '' : mount));
      }
    }
  };
  walk(app._router.stack, '');
  return out;
}
module.exports = { listRoutes };
