const express = require('express');

const app = express();
const PORT = process.env.PORT || 8080;

const API_BASE = 'https://nsrplay.space/api/v1';
const API_KEY = process.env.NSR_API_KEY;

function valid(v) {
  try {
    const u = new URL(v);
    return ['http:', 'https:'].includes(u.protocol);
  } catch {
    return false;
  }
}

async function apiGet(path, params = {}) {
  if (!API_KEY) throw new Error('Falta NSR_API_KEY');

  const url = new URL(API_BASE + path);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      url.searchParams.set(key, value);
    }
  }

  const response = await fetch(url, {
    headers: { 'X-API-Key': API_KEY }
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Respuesta inválida de NSR: ${text.slice(0, 300)}`);
  }

  if (!response.ok || data.success === false) {
    throw new Error(data.error || `NSR HTTP ${response.status}`);
  }

  return data;
}

app.get('/', (_, res) => {
  res.json({ ok: true, service: 'roku-resolver', mode: 'nsrplay-api' });
});

app.get('/health', (_, res) => {
  res.json({ ok: true, apiConfigured: Boolean(API_KEY) });
});

/* Roku -> Railway -> NSR search */
app.get('/search', async (req, res) => {
  const q = req.query.q || req.query.s;
  if (!q) return res.status(400).json({ success: false, error: 'Falta q' });

  try {
    const data = await apiGet('/content/search', { s: q });
    res.json(data);
  } catch (err) {
    console.error('SEARCH:', err.message);
    res.status(502).json({ success: false, error: err.message });
  }
});

/* Roku -> Railway -> NSR catalog */
app.get('/catalog', async (req, res) => {
  try {
    const data = await apiGet('/content/catalog', {
      type: req.query.type || 'movie',
      genre: req.query.genre,
      page: req.query.page || 1
    });
    res.json(data);
  } catch (err) {
    console.error('CATALOG:', err.message);
    res.status(502).json({ success: false, error: err.message });
  }
});

/* Roku -> Railway -> NSR genres */
app.get('/genres', async (_, res) => {
  try {
    res.json(await apiGet('/content/genres'));
  } catch (err) {
    console.error('GENRES:', err.message);
    res.status(502).json({ success: false, error: err.message });
  }
});

/* Content info, useful for posters/title/year and server metadata */
app.get('/info/:slug(*)', async (req, res) => {
  try {
    const data = await apiGet(`/content/info/${encodeURIComponent(req.params.slug)}`, {
      type: req.query.type || 'movie',
      provider: req.query.provider
    });
    res.json(data);
  } catch (err) {
    console.error('INFO:', err.message);
    res.status(502).json({ success: false, error: err.message });
  }
});

/* Return the available servers without resolving them. */
app.get('/servers', async (req, res) => {
  const slug = req.query.slug;
  if (!slug) return res.status(400).json({ success: false, error: 'Falta slug' });

  try {
    const data = await apiGet('/content/info/' + encodeURIComponent(slug), {
      type: req.query.type || 'movie',
      provider: req.query.provider
    });

    const info = data.data || {};
    const servers = Array.isArray(info.servers) ? info.servers : [];

    res.json({
      success: true,
      title: info.title,
      slug,
      servers: servers.map((s, i) => ({
        index: i,
        name: s.name || s.server || `Servidor ${i + 1}`,
        server: s.server || s.name || `server-${i + 1}`,
        embedUrl: s.embedUrl || null
      }))
    });
  } catch (err) {
    console.error('SERVERS:', err.message);
    res.status(502).json({ success: false, error: err.message });
  }
});

/*
  Resolve one server by index. If server is omitted, try all servers
  and use the first one that returns a playUrl.
*/
app.get('/resolve-slug', async (req, res) => {
  const slug = req.query.slug;
  const type = req.query.type || 'movie';
  const provider = req.query.provider;
  const requestedIndex =
    req.query.server === undefined ? null : Number(req.query.server);

  if (!slug) {
    return res.status(400).json({ success: false, error: 'Falta slug' });
  }

  try {
    const infoResponse = await apiGet(
      `/content/info/${encodeURIComponent(slug)}`,
      { type, provider }
    );

    const data = infoResponse.data;
    if (!data) {
      return res.status(404).json({
        success: false,
        error: 'No se encontró información del contenido'
      });
    }

    let servers = Array.isArray(data.servers) ? data.servers : [];

    if (requestedIndex !== null && Number.isInteger(requestedIndex)) {
      servers = servers.filter((_, i) => i === requestedIndex);
    }

    if (!servers.length) {
      return res.status(404).json({
        success: false,
        error: 'No se encontraron servidores de reproducción'
      });
    }

    for (const server of servers) {
      if (!valid(server.embedUrl)) continue;

      try {
        const resolved = await apiGet('/content/resolve', {
          url: server.embedUrl
        });

        const result = resolved.data;
        if (result && result.playUrl) {
          return res.json({
            success: true,
            title: data.title,
            year: data.year || data.releaseYear || null,
            type: data.type,
            provider: data.provider,
            server: server.name || server.server,
            serverIndex: data.servers.indexOf(server),
            playUrl: result.playUrl,
            typeUrl: 'hls'
          });
        }
      } catch (err) {
        console.log(`No se pudo resolver ${server.name || server.server}: ${err.message}`);
      }
    }

    res.status(404).json({
      success: false,
      error: 'No se pudo resolver el servidor seleccionado'
    });
  } catch (err) {
    console.error('RESOLVE:', err.message);
    res.status(502).json({
      success: false,
      error: 'Error consultando la API',
      detail: err.message
    });
  }
});

app.get('/resolve', async (req, res) => {
  const target = req.query.url;
  if (!valid(target)) {
    return res.status(400).json({ success: false, error: 'URL inválida' });
  }

  try {
    const result = await apiGet('/content/resolve', { url: target });
    const data = result.data;

    if (!data || !data.playUrl) {
      return res.status(404).json({
        success: false,
        error: 'La API no devolvió playUrl'
      });
    }

    res.json({
      success: true,
      embedUrl: data.embedUrl,
      playUrl: data.playUrl,
      type: 'hls'
    });
  } catch (err) {
    console.error('RESOLVE DIRECT:', err.message);
    res.status(502).json({
      success: false,
      error: 'No se pudo resolver la fuente',
      detail: err.message
    });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Resolver escuchando en ${PORT}`);
});
